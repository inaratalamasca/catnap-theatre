/* Catnap 0.11.5. Read public show details and mixed running orders for Theatre replay. */
(function (root) {
  'use strict';
  const VERSION = '0.11.5';
  const SITE = 'https://catnapradio.com';
  const INDEX = SITE + '/shows/';
  const MAX_BYTES = 6 * 1024 * 1024;
  const MAX_TRACKS = 1000;
  const MAX_SHOWS = 5000;
  const INVALID_LINK = 'Use a public https://catnapradio.com/shows/…/ playlist link.';
  const TOO_BIG = 'This Catnap page is too large to import.';
  const clean = (value, max = 160) => (value || '').replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/\s+/g, ' ').trim().slice(0, max);
  const text = (node, selector, max) => clean(node.querySelector(selector)?.textContent, max);
  const attr = (node, selector, name) => node.querySelector(selector)?.getAttribute(name) || '';

  // Validate the literal route before URL parsing can collapse dot segments or backslashes.
  function normalizeURL(value) {
    if (typeof value !== 'string' || value.length > 240) return '';
    const match = /^https:\/\/catnapradio\.com\/shows\/([a-z0-9][a-z0-9-]{1,111})\/?$/.exec(value.trim());
    return match && !['api', 'manage'].includes(match[1]) ? INDEX + match[1] + '/' : '';
  }

  async function fetchHTML(url) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(url, {
        credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
        cache: 'no-store', signal: controller.signal, headers: {Accept: 'text/html'}
      });
      if (!response.ok || response.redirected || (response.url && response.url !== url))
        throw Error('Catnap could not open this public playlist. Check the link or try again.');
      if (!/^text\/html\b/i.test(response.headers.get('content-type') || '') || !response.body)
        throw Error('Catnap did not return an archive page.');
      if (Number(response.headers.get('content-length')) > MAX_BYTES) throw Error(TOO_BIG);
      // Enforce the same limit for compressed and chunked responses.
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let bytes = 0, html = '';
      while (true) {
        const {done, value} = await reader.read();
        if (done) return html + decoder.decode();
        bytes += value.byteLength;
        if (bytes > MAX_BYTES) throw Error(TOO_BIG);
        html += decoder.decode(value, {stream: true});
      }
    } catch (error) {
      if (controller.signal.aborted) throw Error('Catnap timed out. Try the playlist again.');
      controller.abort();
      if (error instanceof TypeError) throw Error('Could not reach the Catnap archive. Check your connection and try again.');
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  }

  function fragment(html) {
    if (typeof html !== 'string' || !html) throw Error('This Catnap page is empty.');
    if (html.length > MAX_BYTES) throw Error(TOO_BIG);
    // A template's inert content never joins the controls DOM or requests page resources.
    // Read only text and literal attributes. Ignore the page's base URL, scripts and players.
    const template = document.createElement('template');
    template.innerHTML = html;
    return template.content;
  }

  function showDate(node) {
    const value = attr(node, '.eyebrow time, time[datetime]', 'datetime');
    if (!/^20\d\d-\d\d-\d\d$/.test(value)) return '';
    const parsed = new Date(value);
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().startsWith(value) ? value : '';
  }

  function parseList(html) {
    const items = [], seen = new Set(), labels = new Set();
    for (const card of fragment(html).querySelectorAll('a.show-card[href]')) {
      const raw = card.getAttribute('href');
      const url = normalizeURL(raw.startsWith('/shows/') ? SITE + raw : raw);
      const title = text(card, 'h4', 120);
      if (!url || seen.has(url) || !title) continue;
      if (items.length >= MAX_SHOWS) throw Error(TOO_BIG);
      seen.add(url);
      const date = showDate(card);
      const status = text(card, '.card-action', 40).replace(/\s*→$/, '');
      let label = [date, title, status].filter(Boolean).join(' · ');
      if (labels.has(label)) label += ' · ' + url.slice(-9, -1);
      labels.add(label);
      items.push({url, title, label});
    }
    if (!items.length) throw Error('No public shows were found in the Catnap archive.');
    return items;
  }

  function showImage(raw, url, name) {
    const address = raw.startsWith('/shows/') ? SITE + raw : raw;
    const expected = url + name + '.webp';
    return address === expected || (address.startsWith(expected) && /^\?v=[a-z0-9_-]{1,64}$/i.test(address.slice(expected.length)))
      ? address : '';
  }

  function trackURL(source, raw) {
    const sources = root.CatnapQueueSources;
    const url = sources.https(raw);
    if (!url || url.port || /[\s\\]/.test(raw)) return '';
    // Archive files are public, query-free links. Do not import LAN, signed or private links.
    if (url.search && source !== 'youtube' && source !== 'rumble') return '';
    if (source === 'audio' || source === 'video') {
      if (!/^(?:[a-z0-9-]+\.)+[a-z]{2,63}$/i.test(url.hostname) ||
          /\.(?:local|internal|localhost|test|invalid|onion)$/i.test(url.hostname)) return '';
    }
    if (source === 'soundcloud' && url.pathname.split('/').filter(Boolean).length !== 2) return '';
    const inbox = root.CatnapInboxCore;
    if (inbox && source === 'suno') {
      const song = inbox.parseSunoURL(raw);
      return song?.id ? song.url : '';
    }
    if (inbox && source === 'youtube') return inbox.parseYouTubeURL(raw)?.url || '';
    const media = root.CatnapCommunityQueue ? root.CatnapCommunityQueue.fromURL(raw) : sources.parse(raw);
    return media?.provider === source && !media.short ? media.url : '';
  }

  function parseTrack(row) {
    const state = text(row, '.state', 32).toLowerCase();
    if (state === 'removed' || state === 'declined') return null;
    const source = attr(row, '.source[data-source]', 'data-source').toLowerCase();
    const url = trackURL(source, attr(row, 'a.track-link', 'href'));
    if (!url) return null;
    const sources = root.CatnapQueueSources;
    const duration = Number(/^PT(\d{1,5})S$/.exec(attr(row, '.track-duration', 'datetime'))?.[1]);
    return {
      source, url, title: text(row, '.track-credit strong'), artist: text(row, '.artist', 120),
      artworkUrl: sources.publicArtwork(attr(row, '.track-art img', 'src'), source),
      durationSeconds: duration > 0 && duration <= 86400 ? duration : null, state,
      ...(source === 'rumble' ? {rumbleEmbedUrl: sources.rumbleEmbed(attr(row, '.track-play', 'data-player'))} : {})
    };
  }

  function parse(html, address) {
    const url = normalizeURL(address);
    if (!url) throw Error(INVALID_LINK);
    const page = fragment(html);
    const canonical = attr(page, 'link[rel="canonical"]', 'href');
    const summary = page.querySelector('.show-feature');
    const title = summary && text(summary, 'h1', 120);
    if (!title || (canonical && normalizeURL(canonical) !== url))
      throw Error('This page does not match the selected Catnap show.');
    const rows = page.querySelectorAll('#running-order .tracks > li.track');
    if (rows.length > MAX_TRACKS) throw Error('Catnap playlists can contain up to 1,000 tracks.');
    // Keep page order, repeats, held tracks, played tracks and queue-only media.
    // The Suno link identifies a playback surface, never a replacement running order.
    const tracks = Array.from(rows, parseTrack).filter(Boolean);
    if (!tracks.length) throw Error('This show has no playable public tracks to import.');
    const [, kind, ...stream] = text(summary, '.eyebrow').split(/\s*·\s*/);
    const playlist = attr(summary, 'a.suno-link', 'href');
    const id = /^https:\/\/(?:www\.)?suno\.com\/playlist\/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\/?$/i.exec(playlist);
    return {
      url, title, hosts: text(summary, '.hosts', 256).replace(/^Hosted by\s+/i, '').replace(/ & /g, ', ').slice(0, 240),
      streamName: clean(stream.join(' · '), 50), date: showDate(summary),
      mode: /^after party$/i.test(kind) ? 'ap' : 'lp', playlistId: id ? id[1].toLowerCase() : '',
      coverUrl: showImage(attr(summary, '.poster-link', 'href'), url, 'cover'),
      bannerUrl: showImage(attr(summary, 'img.banner', 'src'), url, 'banner'),
      tracks, skipped: rows.length - tracks.length
    };
  }

  async function list() { return parseList(await fetchHTML(INDEX)); }
  async function read(address) {
    const url = normalizeURL(address);
    if (!url) throw Error(INVALID_LINK);
    return parse(await fetchHTML(url), url);
  }

  // Only a deliberate extension toolbar click suggests a show. A public
  // page cannot trigger a replay, change a queue, or send a playlist payload.
  const suggestionKey = 'catnap-replay-suggestion-v1';
  async function suggest(tab) {
    const url = normalizeURL(tab?.url);
    if (!url) return false;
    await chrome.storage.session.set({[suggestionKey]:{url, at:Date.now()}});
    return true;
  }
  root.CatnapPlaylist = Object.freeze({VERSION, normalizeURL, parseList, parse, list, read, suggestionKey, suggest});
})(globalThis);
