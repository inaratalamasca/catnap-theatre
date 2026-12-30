/* Catnap Suno browser playlist controls, version 0.10.27.
 * Adapts the playlist controls from Host Controller's Suno adapter.
 * Runs only on requests to an extension-created, idle management tab.
 */
(() => {
  'use strict';
  const SCRIPT_VERSION = '0.10.27';
  const WORKER = chrome.runtime.getURL(chrome.runtime.getManifest().background.service_worker);
  const UUID = '[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}';
  const playlistPath = new RegExp('^/playlist/(' + UUID + ')/?$', 'i');
  const songPath = new RegExp('^/song/(' + UUID + ')/?$', 'i');
  const origins = new Set(['https://suno.com', 'https://www.suno.com']);
  const documentKey = crypto.randomUUID();
  const main = () => document.querySelector('main');
  const all = (selector, root = document) => Array.from(root.querySelectorAll(selector));
  const clean = value => String(value || '').replace(/\s+/g, ' ').trim();
  const text = node => clean(node?.textContent);
  const visible = node => Boolean(node?.getClientRects().length && !node.closest('#catnap-theater-root'));
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const pathname = () => location.pathname.replace(/\/$/, '').toLowerCase();
  const imageUrl = image => image?.getAttribute('data-src') || image?.currentSrc || image?.src || '';

  function pageId(value, pattern) {
    try {
      const url = new URL(value, location.href);
      if (origins.has(url.origin)) return pattern.exec(url.pathname)?.[1].toLowerCase() || '';
    } catch { /* Ignore links outside the expected Suno route. */ }
    return '';
  }

  function assertTarget(path) {
    if (!origins.has(location.origin) || pathname() !== path) throw Error('The Suno management tab changed pages.');
    if (document.getElementById('catnap-theater-root') ||
        all('audio,video').some(media => !media.paused && !media.ended)) {
      throw Error('This Suno tab is playing or showing Theatre. Use an idle management tab.');
    }
  }

  async function waitFor(find, message, timeout = 7000) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      const result = find();
      if (result) return result;
      await sleep(160);
    }
    throw Error(message);
  }

  function button(label, root = document) {
    return all('button,[role="button"],[role="menuitem"],[role="tab"]', root).find(node =>
      visible(node) && !node.disabled && node.getAttribute('aria-disabled') !== 'true' &&
      [node.getAttribute('aria-label'), node.getAttribute('title'), text(node)].some(value =>
        value?.toLowerCase() === label.toLowerCase()));
  }

  async function findButton(label, root) {
    return waitFor(() => button(label, root), 'Suno’s “' + label + '” control did not appear.');
  }

  function dialog(name) {
    return all('[role="dialog"]').find(node => visible(node) && text(node).toLowerCase().includes(name.toLowerCase()));
  }

  async function profile() {
    await waitFor(() => button('Profile menu button'), 'Sign in to Suno in this browser, then check the session again.');
    return true;
  }

  async function playlistAccess() {
    await profile();
    (await findButton('Playlists')).click();
    await findButton('New playlist');
    return {canCreate:true};
  }

  async function permit(message) {
    assertTarget(message.path);
    const response = await chrome.runtime.sendMessage({
      target: 'catnap-browser-playlist-commit', token: message.token
    });
    if (!response?.ok) throw Error(response?.error || 'The browser playlist write is no longer active.');
    assertTarget(message.path);
  }

  function setInput(input, value) {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function details() {
    const id = playlistPath.exec(pathname())?.[1];
    const name = text(main()?.querySelector('h1'));
    if (!id || !name) return null;
    const cover = all('img', main()).find(image => [name, name + ' 1'].includes(clean(image.alt)));
    return { id, name, coverUrl: imageUrl(cover) };
  }

  async function editor() {
    const open = dialog('Edit playlist details');
    if (open) return open;
    (await findButton('More actions')).click();
    (await findButton('Edit playlist details')).click();
    return waitFor(() => dialog('Edit playlist details'), 'Suno did not open the editor. Select a playlist you own.');
  }

  function visibilityControl(form) {
    const toggles = all('[role="switch"]', form).filter(toggle =>
      /\bMake (public|private)\b/i.test((toggle.getAttribute('aria-label') || '') + ' ' + text(toggle.parentElement)));
    if (toggles.length !== 1) return null;
    const toggle = toggles[0];
    const checked = toggle.getAttribute('aria-checked');
    if (!['true', 'false'].includes(checked)) return null;
    return { toggle, isPublic: checked === 'true' };
  }

  async function ownedPlaylist() {
    await profile();
    const selected = await waitFor(details, 'The exact Suno playlist title did not load.');
    const form = await editor();
    const visibility = visibilityControl(form);
    (await findButton('Cancel', form)).click();
    await waitFor(() => !visible(form), 'Close Suno’s playlist editor before syncing.');
    return { ...selected, isPublic: visibility?.isPublic ?? null };
  }

  async function createPlaylist(message) {
    await profile();
    (await findButton('Playlists')).click();
    const create = await findButton('New playlist');
    await permit(message);
    if (!visible(create)) throw Error('The New playlist control closed before the click.');
    create.click();
    return waitFor(() => {
      const id = playlistPath.exec(pathname())?.[1];
      return id && dialog('Edit playlist details') && { id };
    }, 'Suno did not confirm creation. Check the management tab before trying again.');
  }

  async function namePlaylist(message) {
    const form = await editor();
    const input = form.querySelector('input[placeholder="Untitled playlist"]');
    const visibility = visibilityControl(form);
    if (!visible(input) || !visibility) throw Error('Check the name and visibility of the new playlist in Suno.');
    setInput(input, message.name);
    if (visibility.isPublic !== message.isPublic) visibility.toggle.click();
    const save = await findButton('Save', form);
    await permit(message);
    if (input.value !== message.name || visibilityControl(form)?.isPublic !== message.isPublic || !visible(save)) {
      throw Error('The playlist editor changed before Save.');
    }
    save.click();
    return waitFor(() => !visible(form) && details()?.name === message.name,
      'Suno did not confirm the saved playlist name. Check the management tab.');
  }

  function countTracks(root) {
    const totals = all('span,p,div', root)
      .filter(node => !node.childElementCount && visible(node))
      .map(node => /^([\d,]+) songs?$/i.exec(text(node)))
      .filter(Boolean)
      .map(match => Number(match[1].replace(/,/g, '')));
    if (totals.length) return Math.max(...totals);
    return all('h2,h3,p,span', root).some(node =>
      visible(node) && /^(?:No songs(?: in this playlist(?: yet)?)?|This playlist is empty)\.?$/i.test(text(node))) ? 0 : null;
  }

  function trackAnchors(root) {
    return all('a[href*="/song/"]', root).filter(anchor =>
      visible(anchor) && text(anchor) && pageId(anchor.href, songPath) && !anchor.closest('[role="dialog"]'));
  }

  function scrollers(root) {
    const candidates = [root, ...all('div,section', root)];
    for (let parent = root.parentElement; parent; parent = parent.parentElement) candidates.push(parent);
    return candidates.filter(node => node.clientHeight > 100 && node.scrollHeight > node.clientHeight + 20 &&
      /auto|scroll/.test(getComputedStyle(node).overflowY));
  }

  async function snapshot(message) {
    await waitFor(details, 'The Suno playlist did not load.');
    const root = main();
    if (all('[role="dialog"]').some(visible)) throw Error('Close the open Suno dialog before syncing.');
    if (root.querySelector('input[placeholder="Search for a song or style"]')?.value) throw Error('Clear the Suno playlist search before syncing.');
    const sort = root.querySelector('[role="combobox"][aria-label^="Sort by "]');
    if (sort && !/Default/i.test(sort.getAttribute('aria-label'))) throw Error('Set the Suno playlist sort to Default before syncing.');
    const declared = await waitFor(() => {
      const count = countTracks(root);
      return count === null ? null : { count };
    }, 'Suno did not show a playlist song count. Open the playlist and check its rows.');
    const expected = declared.count;
    if (expected > 2000) throw Error('The playlist exceeds the browser reader’s 2,000-song limit.');
    const tracks = new Map();
    let stable = 0, stagnant = 0;
    for (const scroller of scrollers(root)) scroller.scrollTop = 0;
    for (let pass = 0; pass < 100; pass++) {
      assertTarget(message.path);
      const previous = tracks.size;
      for (const anchor of trackAnchors(root)) {
        const id = pageId(anchor.href, songPath);
        if (tracks.has(id)) continue;
        const row = anchor.closest('[role="group"]') || anchor.closest('[aria-roledescription="sortable"]');
        const clocks = row ? all('span', row).map(text).filter(value => /^\d{1,2}:\d{2}$/.test(value)) : [];
        const [minutes, seconds] = (clocks.at(-1) || '').split(':').map(Number);
        const duration = seconds < 60 ? 60 * minutes + seconds : 0;
        tracks.set(id, { id, title: text(anchor), durationSeconds: duration || null, artworkUrl: imageUrl(row?.querySelector('img')) });
      }
      if (countTracks(root) !== expected || tracks.size > expected) throw Error('The playlist rows changed during readback. Review the current playlist and sync again.');
      const scroll = scrollers(root);
      const atBottom = scroll.every(node => node.scrollTop + node.clientHeight >= node.scrollHeight - 8);
      stable = tracks.size === expected && atBottom ? stable + 1 : 0;
      if (stable >= 3) return { ...details(), tracks: [...tracks.values()] };
      stagnant = tracks.size === previous ? stagnant + 1 : 0;
      if (atBottom && stagnant > 12) break;
      for (const scroller of scroll) scroller.scrollTop += Math.max(scroller.clientHeight * 0.8, 300);
      await sleep(200);
    }
    throw Error('Suno showed ' + tracks.size + ' of ' + expected + ' playlist songs. A complete list is required to sync.');
  }

  function imageKey(value) {
    try {
      const url = new URL(value, location.href);
      return url.protocol === 'https:' && /(^|\.)suno\.(ai|com)$/i.test(url.hostname) ? url.origin + url.pathname : '';
    } catch { return ''; }
  }

  function pickerRow(form, playlist) {
    const rows = all('a[href*="/playlist/"],button,[role="option"],div.cursor-pointer', form)
      .filter(node => visible(node) && text(node) === playlist.name);
    const linked = rows.filter(node => pageId(node.href || node.querySelector('a[href]')?.href, playlistPath) === playlist.id);
    if (linked.length) return linked[0];
    const cover = imageKey(playlist.coverUrl);
    const exact = rows.filter(node => {
      const href = node.href || node.querySelector('a[href]')?.href;
      return !href && cover && imageKey(imageUrl(node.querySelector('img'))) === cover;
    }).filter(node => !rows.some(other => other !== node && node.contains(other) &&
      other.querySelector('img') && imageKey(imageUrl(other.querySelector('img'))) === cover));
    if (exact.length > 1) throw Error('Several playlists have this name and cover. Give the test playlist a unique name in Suno.');
    return exact[0];
  }

  async function addTrack(message) {
    await profile();
    const control = await findButton('Add to Playlist');
    control.click();
    const form = await waitFor(() => dialog('Add to Playlist'), 'Suno did not open the playlist picker.');
    const row = await waitFor(() => {
      const found = pickerRow(form, message.playlist);
      if (!found) for (const scroller of scrollers(form)) scroller.scrollTop = scroller.scrollHeight;
      return found;
    }, 'Suno’s picker did not show the exact playlist. Check its name and cover.');
    await permit(message);
    if (!visible(form) || pickerRow(form, message.playlist) !== row) throw Error('The playlist picker changed before the add.');
    row.click();
    await waitFor(() => !visible(form), 'Suno left the playlist picker open. The add needs readback.');
    return true;
  }

  const operations = {
    ping: () => ({ documentKey, version: SCRIPT_VERSION }),
    profile,
    'playlist-access':playlistAccess,
    'owned-playlist': ownedPlaylist,
    snapshot,
    'create-playlist': createPlaylist,
    'name-playlist': namePlaylist,
    'add-track': addTrack
  };

  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (message?.target !== 'catnap-browser-playlist-page' || sender.id !== chrome.runtime.id ||
        sender.url !== WORKER || sender.tab || !Object.hasOwn(operations, message.action)) return;
    Promise.resolve().then(() => {
      assertTarget(message.path);
      if (message.action !== 'ping' && message.documentKey !== documentKey) throw Error('The Suno document reloaded before the action.');
      return operations[message.action](message);
    }).then(result => reply({ ok: true, result }), error => reply({ ok: false, error: error.message }));
    return true;
  });
})();
