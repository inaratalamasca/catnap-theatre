/* Catnap Song details, version 0.10.4.
 * Read only the current track's public page for details and its optional video.
 * Keep the short display fields in this tab. Never execute page scripts.
 */
((scope, factory) => {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else scope.CatnapSongDetails = api.create(scope);
})(globalThis, () => {
  'use strict';
  const SCRIPT_VERSION = '0.10.4';
  const SONG_ID = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;
  const MAX_BYTES = 2 * 1024 * 1024;
  const CACHE_ITEMS = 20;
  const dateFormat = new Intl.DateTimeFormat(undefined, {dateStyle: 'medium', timeZone: 'UTC'});
  const countFormat = new Intl.NumberFormat();

  function text(value, limit) {
    return typeof value === 'string' ? value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, limit) : '';
  }
  function count(value) {
    return Number.isSafeInteger(value) && value >= 0 ? value : null;
  }
  function linkedVideoId(description) {
    for (const value of String(description || '').match(/https?:\/\/[^\s<>"']+/gi) || []) {
      try {
        const url = new URL(value.replace(/[).,;!?\]}]+$/, ''));
        if (url.port || url.username || url.password) continue;
        let id = '';
        if (url.hostname === 'youtu.be') id = url.pathname.slice(1);
        else if (['youtube.com','www.youtube.com','m.youtube.com','music.youtube.com','www.youtube-nocookie.com'].includes(url.hostname)) {
          id = url.pathname === '/watch' ? url.searchParams.get('v') : /^\/(?:shorts|embed|live)\/([^/]+)\/?$/.exec(url.pathname)?.[1];
        }
        if (typeof id === 'string' && /^[a-z\d_-]{11}$/i.test(id)) return id;
      } catch { /* Skip invalid URLs and continue to the next link. */ }
    }
    return '';
  }
  function fields(song) {
    const date = Date.parse(song.created_at);
    const styleList = Array.isArray(song.display_tags) ? song.display_tags.filter(tag => typeof tag === 'string').join(', ') : song.display_tags;
    return {
      styles: text(song.metadata?.tags, 1200) || text(styleList, 1200),
      description: text(song.metadata?.caption, 2400) || text(song.caption, 2400) ||
        text(song.metadata?.description, 2400) || text(song.description, 2400),
      date: Number.isFinite(date) ? new Date(date).toISOString() : '',
      plays: count(song.play_count),
      likes: count(song.upvote_count),
    };
  }
  function parseSongPage(html, id) {
    if (!SONG_ID.test(id) || typeof html !== 'string' || html.length > MAX_BYTES) return null;
    // The public song page includes prefetched data as JSON strings inside
    // its data scripts. Parse just that envelope and its exact clip query.
    const records = [];
    for (const [, source] of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi)) {
      const envelope = /^\s*self\.__next_f\.push\((\[1,[\s\S]*\])\)\s*;?\s*$/.exec(source);
      if (!envelope) continue;
      try {
        const [, fragment] = JSON.parse(envelope[1]);
        if (typeof fragment === 'string') records.push(fragment);
      } catch { /* Other page script shapes are not used. */ }
    }
    for (const row of records.join('').split('\n')) {
      const record = /^[a-f\d]+:(.+)$/i.exec(row);
      if (!record || !record[1].includes('dehydratedState')) continue;
      try {
        const value = JSON.parse(record[1]);
        const node = Array.isArray(value) ? value[3] : value;
        const queries = node?.prefetched?.dehydratedState?.queries || node?.dehydratedState?.queries;
        if (!Array.isArray(queries)) continue;
        const song = queries.map(query => query?.state?.data).find(data => data?.id === id);
        if (song) return fields(song);
      } catch { /* Ignore unsupported or malformed data records. */ }
    }
    return null;
  }

  async function readHTML(response) {
    if (!response.ok || !response.headers.get('content-type')?.startsWith('text/html') || !response.body) return '';
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let size = 0;
    let html = '';
    try {
      for (;;) {
        const {value, done} = await reader.read();
        if (done) return html + decoder.decode();
        size += value.byteLength;
        if (size > MAX_BYTES) {
          await reader.cancel();
          return '';
        }
        html += decoder.decode(value, {stream: true});
      }
    } finally { reader.releaseLock(); }
  }
  function setFields(panel, detail, notice) {
    const status = panel.querySelector('.ct-details-note');
    status.textContent = notice;
    status.hidden = !notice;
    const values = detail ? {
      styles: detail.styles,
      description: detail.description,
      date: detail.date && dateFormat.format(new Date(detail.date)),
      plays: detail.plays === null ? '' : countFormat.format(detail.plays),
      likes: detail.likes === null ? '' : countFormat.format(detail.likes),
    } : {};
    for (const item of panel.querySelectorAll('[data-detail-field]')) {
      const value = values[item.dataset.detailField] || '';
      item.querySelector('dd').textContent = value;
      item.hidden = !value;
    }
  }

  function create(window) {
    const cache = new Map();
    let current = null;
    function closeVideo() {
      const target = current;
      if (!target?.overlay) return false;
      target.overlay.remove();
      target.overlay = null;
      for (const node of target.behind) node.inert = false;
      target.button?.focus();
      return true;
    }
    function clear() {
      closeVideo();
      current?.button?.remove();
      current?.controller?.abort();
      if (current?.panel) setFields(current.panel, null, '');
      current = null;
    }
    function addVideoButton(target) {
      const video = linkedVideoId(target.detail?.description);
      const scaffold = target.root.querySelector('.ct-showcase');
      if (!video || !scaffold || target.button) return;
      const document = window.document;
      const button = target.button = document.createElement('button');
      button.type = 'button';
      button.className = 'ct-linked-video';
      button.textContent = 'Play linked YouTube video';
      button.addEventListener('click', async () => {
        if(current !== target || target.overlay) return;
        button.disabled = true;
        button.textContent = 'Play linked YouTube video';
        try {
          const paused = await window.CatnapTheatreView?.pauseForVideo(target.id);
          if (current !== target || !target.root.isConnected) return;
          if (!paused) throw Error('The Suno song changed.');
          const overlay = target.overlay = document.createElement('section');
          overlay.className = 'ct-linked-video-panel';
          overlay.setAttribute('role','dialog');
          overlay.setAttribute('aria-label','YouTube video linked by the song');
          overlay.setAttribute('aria-modal','true');
          const close = document.createElement('button');
          close.type = 'button';
          close.textContent = 'Back to artwork';
          close.onclick = closeVideo;
          const frame = document.createElement('iframe');
          frame.title = 'Linked YouTube video';
          frame.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
          frame.referrerPolicy = 'strict-origin-when-cross-origin';
          frame.src = 'https://www.youtube-nocookie.com/embed/' + video + '?autoplay=1&playsinline=1&rel=0';
          overlay.append(close,frame);
          target.paused = false;
          target.behind = Array.from(target.root.children).filter(node => node.matches('.ct-header,.ct-main,.ct-bottom') && !node.inert);
          for (const node of target.behind) node.inert = true;
          target.root.append(overlay);
          close.focus();
        } catch {
          button.textContent = 'Could not open video · retry';
        } finally {
          button.disabled = false;
        }
      });
      scaffold.append(button);
    }
    function draw(target, showDetails) {
      target.showDetails = showDetails;
      if (!showDetails) { setFields(target.panel, null, ''); return; }
      const detail = target.detail;
      const available = detail && Object.values(detail).some(value => value !== null && value !== '');
      setFields(target.panel, detail, target.resolved ? (available ? '' : 'Suno has no public details for this track.') : 'Loading song details…');
    }
    function update(root, songId, playing=false) {
      const panel = root?.querySelector('.ct-song-details');
      if (!panel) { clear(); return; }
      const showDetails = root.dataset.layout === 'details';
      const id = typeof songId === 'string' && SONG_ID.test(songId) ? songId.toLowerCase() : '';
      if (current?.panel !== panel || current?.id !== id) {
        clear();
        current = {root,panel,id};
        panel.scrollTop = 0;
      }
      const target = current;
      if (!id) {
        if (target.showDetails !== showDetails) {
          setFields(panel, null, showDetails ? 'Song details are available for Suno tracks.' : '');
          target.showDetails = showDetails;
        }
        return;
      }
      if (target.overlay && !playing) target.paused = true;
      if (target.overlay && playing && target.paused) closeVideo();
      if (target.showDetails !== showDetails) draw(target, showDetails);
      if (target.requested || !(showDetails || playing)) return;
      target.requested = true;
      function display(detail) {
        if (current !== target || !panel.isConnected) return;
        target.detail = detail;
        target.resolved = true;
        draw(target, root.dataset.layout === 'details');
        addVideoButton(target);
      }
      const saved = cache.get(id);
      if (saved && saved.until > Date.now()) { display(saved.detail); return; }
      const controller = target.controller = new AbortController();
      const wait = window.setTimeout(() => controller.abort(), 6000);
      void (async () => {
        let detail = null;
        try {
          const response = await window.fetch('/song/' + id, {
            credentials: 'omit', mode: 'same-origin', redirect: 'error',
            headers: {Accept: 'text/html'}, signal: controller.signal,
          });
          detail = parseSongPage(await readHTML(response), id);
        } catch { /* Closed layouts and inaccessible pages stay quiet. */ }
        finally { window.clearTimeout(wait); }
        if (current !== target) return;
        cache.delete(id);
        cache.set(id, {detail, until: Date.now() + (detail ? 300000 : 30000)});
        if (cache.size > CACHE_ITEMS) cache.delete(cache.keys().next().value);
        display(detail);
      })();
    }
    return {SCRIPT_VERSION, update, clear, closeVideo};
  }
  return {SCRIPT_VERSION, parseSongPage, create, linkedVideoId};
});
