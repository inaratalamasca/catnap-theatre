/* Catnap browser playlist transport, version 0.10.27.
 * Use Suno's signed-in site in disposable tabs and verify every saved change.
 * The show worker retains destination ownership and current-track protection.
 */
(() => {
  'use strict';
  const SCRIPT_VERSION = '0.10.27';
  const SESSION = 'catnap-browser-playlist-session';
  const BASE = 'https://suno.com';
  const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
  const origins = new Set([BASE, 'https://www.suno.com']);
  const managementTabs = new Set();
  const permits = new Map();
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const validId = id => typeof id === 'string' && UUID.test(id);
  const playlistPath = id => '/playlist/' + id.toLowerCase();
  let writing = false;

  function sunoPath(value) {
    try {
      const url = new URL(value);
      return origins.has(url.origin) ? url.pathname.replace(/\/$/, '').toLowerCase() : '';
    } catch { return ''; }
  }

  async function status() {
    const connected = (await chrome.storage.session.get(SESSION))[SESSION] === true;
    return { connected, transport: 'browser', version: SCRIPT_VERSION };
  }

  async function requireConnected() {
    if (!(await status()).connected) throw Error('Check your signed-in Suno browser session in step 1.');
  }

  async function withTab(path, operation) {
    const { id } = await chrome.tabs.create({ url: 'about:blank', active: false });
    const job = { id, path, keepOpen: false };
    managementTabs.add(id);
    try {
      await chrome.tabs.update(id, { url: BASE + path });
      return await operation(job);
    } finally {
      const tab = await chrome.tabs.get(id).catch(() => null);
      const onJobPage = tab?.url === 'about:blank' || sunoPath(tab?.url) === job.path;
      if (tab && !tab.active && !tab.audible && !job.keepOpen && onJobPage) {
        await chrome.tabs.remove(id).catch(() => {});
      }
      managementTabs.delete(id);
    }
  }

  async function ready(job, previousDocument) {
    const until = Date.now() + 12000;
    for (;;) {
      const tab = await chrome.tabs.get(job.id).catch(() => null);
      if (!tab) throw Error('The Suno management tab was closed.');
      const path = sunoPath(tab.url || tab.pendingUrl);
      if (path === job.path && tab.status === 'complete') {
        const reply = await chrome.tabs.sendMessage(job.id, {
          target: 'catnap-browser-playlist-page', action: 'ping', path: job.path
        }, { frameId: 0 }).catch(() => null);
        if (reply?.ok === false) throw Error(reply.error);
        if (reply?.result?.documentKey && reply.result.documentKey !== previousDocument) return reply.result.documentKey;
      }
      if (Date.now() >= until) throw Error('The expected Suno page did not open. Check the Suno tab and your sign-in.');
      await sleep(200);
    }
  }

  async function send(job, action, fields = {}) {
    const documentKey = await ready(job);
    const reply = await chrome.tabs.sendMessage(job.id, {
      ...fields, target: 'catnap-browser-playlist-page', action, path: job.path, documentKey
    }, { frameId: 0 }).catch(() => null);
    if (!reply?.ok) throw Error(reply?.error || 'The Suno tab changed before confirming the action. Read back the playlist before trying again.');
    return reply.result;
  }

  async function reload(job) {
    const previousDocument = await ready(job);
    await chrome.tabs.reload(job.id, { bypassCache: true });
    await ready(job, previousDocument);
  }

  async function mutate(job, action, fields, guard = async () => {}) {
    const token = crypto.randomUUID();
    permits.set(token, { id: job.id, path: job.path, guard, remaining: action === 'remove-track' ? 2 : 1 });
    try {
      return await send(job, action, { ...fields, token });
    } finally {
      permits.delete(token);
    }
  }

  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (message?.target !== 'catnap-browser-playlist-commit') return;
    const permit = permits.get(message.token);
    if (!permit || sender.id !== chrome.runtime.id || sender.frameId !== 0 ||
        sender.tab?.id !== permit.id || !sunoPath(sender.url) || permit.remaining < 1) {
      reply({ ok: false, error: 'This tab has no active playlist write.' });
      return;
    }
    permit.remaining--;
    (async () => {
      await requireConnected();
      await permit.guard();
      // The sender's document URL can still be /me after Suno creates a
      // playlist with history.pushState. Check the browser's current tab URL.
      const tab = await chrome.tabs.get(permit.id);
      if (sunoPath(tab.url) !== permit.path || tab.audible) throw Error('The Suno management tab changed before the write.');
      if (permits.get(message.token) !== permit) throw Error('This playlist write ended.');
    })().then(() => reply({ ok: true }), error => reply({ ok: false, error: error.message }));
    return true;
  });

  async function connect() {
    await chrome.storage.session.remove(SESSION);
    await withTab('/me', job => send(job, 'playlist-access'));
    await chrome.storage.session.set({ [SESSION]: true });
    return status();
  }

  async function disconnect() {
    await chrome.storage.session.remove(SESSION);
    return status();
  }

  async function listPlaylists() {
    await requireConnected();
    const playlists = new Map();
    for (const tab of await chrome.tabs.query({})) {
      if (managementTabs.has(tab.id)) continue;
      const path = sunoPath(tab.url);
      const id = path.startsWith('/playlist/') ? path.slice('/playlist/'.length) : '';
      if (validId(id) && !playlists.has(id)) {
        playlists.set(id, { id, name: (tab.title || '').replace(/\s*\|\s*Suno\s*$/i, '').trim() || 'Open Suno playlist' });
      }
    }
    return [...playlists.values()];
  }

  async function createPlaylist(name, visibility) {
    await requireConnected();
    const title = String(name || '').trim();
    if (!title || title.length > 100) throw Error('Enter a Suno playlist name up to 100 characters.');
    return withTab('/me', async job => {
      // A failed create may have reached Suno. Keep the tab for inspection.
      job.keepOpen = true;
      const { id } = await mutate(job, 'create-playlist', {});
      if (!validId(id)) throw Error('Suno did not identify the created playlist.');
      job.path = playlistPath(id);
      const isPublic = visibility === 'public';
      await mutate(job, 'name-playlist', { name: title, isPublic });
      await reload(job);
      const saved = await send(job, 'owned-playlist');
      if (saved.id !== id || saved.name !== title || saved.isPublic !== isPublic)
        throw Error('Readback could not confirm the new playlist’s name and visibility. Check the management tab.');
      job.keepOpen = false;
      return saved;
    });
  }

  async function readPlaylist(id) {
    await requireConnected();
    if (!validId(id)) throw Error('Choose an open Suno playlist.');
    return withTab(playlistPath(id), async job => {
      await send(job, 'owned-playlist');
      const snapshot = await send(job, 'snapshot');
      if (snapshot.id !== id.toLowerCase()) throw Error('Suno returned a different playlist.');
      return snapshot.tracks;
    });
  }

  async function reconcilePlaylist(id, songIds, {isCurrent = async()=>true}={}) {
    await requireConnected();
    if (!validId(id) || writing) throw Error('The Suno playlist is unavailable or already syncing.');
    writing = true;
    try {
      return await withTab(playlistPath(id), async job => {
        await send(job, 'owned-playlist');
        let snapshot = await send(job, 'snapshot');
        const desired = [...new Set(songIds.filter(validId))];
        const present = new Set(snapshot.tracks.map(track=>track.id));
        const missing = desired.filter(songId=>!present.has(songId));
        for (const songId of missing) {
          if (!await isCurrent()) throw Error('The show playlist changed.');
          await withTab('/song/'+songId, song => mutate(song, 'add-track', {
            playlist:{id:snapshot.id,name:snapshot.name,coverUrl:snapshot.coverUrl}
          }, async()=>{if (!await isCurrent()) throw Error('The show playlist changed.');}));
        }
        if (missing.length) {await reload(job); snapshot=await send(job,'snapshot');}
        const current = new Set(snapshot.tracks.map(track=>track.id));
        return {clips:snapshot.tracks,missing:desired.filter(songId=>!current.has(songId))};
      });
    } finally { writing = false; }
  }

  globalThis.CatnapBrowserPlaylist = Object.freeze({
    status, connect, disconnect, listPlaylists, createPlaylist, readPlaylist, reconcilePlaylist,
    isManagementTab: id => managementTabs.has(id)
  });
})();
