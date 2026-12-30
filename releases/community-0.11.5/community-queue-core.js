/* Catnap Theatre Community 0.11.5. Rebuild a local replay from public tracks.
 * Preserve duplicate requests and holds. Never copy playback or publishing state. */
(function (root, factory) {
  const sources = typeof module === 'object' && module.exports ? require('./queue-sources.js') : root.CatnapQueueSources;
  const api = factory(sources);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CatnapCommunityQueue = api;
})(globalThis, function (sources) {
  'use strict';
  const VERSION = '0.11.5';
  const MAX_ROWS = 1000;
  const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
  const SUNO_HOSTS = ['suno.com', 'www.suno.com'];
  const QUEUE_KEY = 'catnap-community-show-v1';
  const HOST_DRAFT_KEY = 'catnap-community-host-name-draft';
  const plain = (value, length = 160) => typeof value === 'string' ?
    value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, length) : '';
  const credit = (value, length) => plain(value, length).replace(/\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/gi, '').trim();
  const finiteDuration = value => Number.isFinite(value) && value > 0 && value <= 86400 ? value : null;
  const date = time => new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(time || Date.now());

  function url(value) {
    try {
      const target = new URL(value);
      return target.protocol === 'https:' && !target.port && !target.username && !target.password ? target : null;
    } catch { return null; }
  }

  function sunoIdentity(value, type) {
    const target = url(value);
    if (!target || !SUNO_HOSTS.includes(target.hostname)) return '';
    const match = new RegExp('^/' + type + '/([^/]+)/?$').exec(target.pathname);
    return UUID.test(match?.[1] || '') ? match[1].toLowerCase() : '';
  }

  function fromURL(raw) {
    const target = url(String(raw || '').trim());
    if (!target) return null;
    const sunoId = sunoIdentity(target.href, 'song');
    if (sunoId) return {provider: 'suno', id: sunoId, url: 'https://suno.com/song/' + sunoId};
    const share = SUNO_HOSTS.includes(target.hostname) && /^\/s\/([A-Za-z0-9_-]{4,80})\/?$/.exec(target.pathname);
    if (share) return {provider: 'suno', short: true, url: 'https://suno.com/s/' + share[1]};
    let videoId = '';
    if (target.hostname === 'youtu.be') videoId = target.pathname.split('/')[1];
    if (['www.youtube.com', 'youtube.com', 'm.youtube.com', 'www.youtube-nocookie.com'].includes(target.hostname)) {
      videoId = target.pathname === '/watch' ? target.searchParams.get('v') : /^\/(?:shorts|embed|live)\/([^/]+)\/?$/.exec(target.pathname)?.[1];
    }
    if (/^[A-Za-z0-9_-]{11}$/.test(videoId || '')) return {
      provider: 'youtube', id: videoId, url: 'https://www.youtube.com/watch?v=' + videoId,
    };
    return sources.parse(target.href);
  }

  function createEntry(media, details = {}, requestor = '', origin = 'url') {
    const provider = media.provider;
    return {
      id: crypto.randomUUID(), manual: true, origin, state: 'queued',
      title: plain(details.title) || sources.title(media), artist: plain(details.artist, 120),
      artworkUrl: media.provider === 'youtube' ?
        'https://i.ytimg.com/vi/' + media.id + '/mqdefault.jpg' : sources.publicArtwork(details.artworkUrl, provider),
      durationSeconds: finiteDuration(details.durationSeconds),
      requestor: plain(requestor, 80), preferredSource: provider, sourceUrl: media.url,
      ...(provider === 'suno' ? {sunoId: media.id, sunoUrl: media.url} : {}),
      ...(provider === 'youtube' ? {youtubeId: media.id, youtubeUrl: media.url} : {}),
    };
  }

  function create({title, host, playlistId = '', playlistName = '', sync = 'read', writable = false}, now = Date.now()) {
    const name = credit(title, 120), brand = credit(host, 50);
    if (!name || !brand) throw Error('Enter a show name and a Theatre host name.');
    if (playlistId && !UUID.test(playlistId)) throw Error('Choose a full Suno playlist link.');
    return {
      id: crypto.randomUUID(), date: date(now), title: name, host: brand, startedAt: now,
      playlistId, playlistName: plain(playlistName, 120), writable, sync, fairplay: true,
      autoplay: false, entries: [], artRevision: 0, coverAuto: true, playback: null, endedAt: 0,
      revision: 1, archive: {url: '', revision: 0, status: 'pending'}, sunoStatus: '',
    };
  }

  function replay(source, archiveURL) {
    if (!archiveURL || !Array.isArray(source?.tracks) || !source.tracks.length)
      throw Error('Choose a Catnap playlist with playable tracks.');
    if (source.tracks.length > MAX_ROWS) throw Error('This playlist exceeds the 1,000 track limit.');
    const streamName = credit(source.streamName, 50);
    const hosts = credit(source.hosts, 200);
    const show = create({title:source.title, host:hosts || streamName || 'Catnap Radio'});
    show.mode = source.mode === 'ap' ? 'ap' : 'lp';
    const publishedDate = /^\d{4}-\d{2}-\d{2}$/.test(source.date || '') ? source.date : '';
    if (publishedDate) show.date = publishedDate;
    const artwork = (value,name) => {
      const link = url(value);
      return link && link.origin+link.pathname === archiveURL+name+'.webp' &&
        (!link.search || /^\?v=[a-z0-9_-]{1,64}$/i.test(link.search)) ? link.href : '';
    };
    show.replay = {hosts, streamName:streamName || show.host, date:publishedDate,
      coverUrl:artwork(source.coverUrl,'cover'), bannerUrl:artwork(source.bannerUrl,'banner'),
      skipped:Number.isSafeInteger(source.skipped) && source.skipped > 0 ? source.skipped : 0};
    show.archive = {url:archiveURL, revision:0, status:'replay'};
    show.coverAuto = false;
    show.fairplay = false;
    for (const track of source.tracks) {
      const media = fromURL(track?.url);
      if (!media || media.provider !== track.source || media.short ||
          ['declined','removed'].includes(track.state)) {
        ++show.replay.skipped;
        continue;
      }
      const entry = createEntry(media, track, '', 'catnap');
      if (track.state === 'held') entry.hostHeld = true;
      if (media.provider === 'rumble') {
        entry.rumbleEmbedUrl = sources.rumbleEmbed(track.rumbleEmbedUrl) || media.embedUrl || '';
      }
      show.entries.push(entry);
    }
    if (!show.entries.length) throw Error('This Catnap playlist has no supported tracks.');
    // A recorded playlist link alone never proves membership. The linked
    // Theatre will verify matching rows before it can use native controls.
    if (typeof source.playlistId === 'string' && UUID.test(source.playlistId)) {
      show.replay.playlistId = source.playlistId.toLowerCase();
      if (show.entries.some(row => row.sunoId)) show.playlistId = show.replay.playlistId;
    }
    return applyFairplay(show);
  }

  async function prepareURLs(input, request = globalThis.fetch) {
    const text = String(input || '').trim();
    if (!text || text.length > 80000) throw Error('Paste one or more song URLs.');
    const links = text.split(/\s+/).map(part => fromURL(part.replace(/^<(.+)>$/, '$1')));
    const isSunoShare = media => media?.provider === 'suno' && media.short;
    const shares = [...new Set(links.filter(isSunoShare).map(media => media.url))];
    if (!shares.length) return {links, unresolved: []};

    // Resolve share links from headers before importing any rows. Give a mixed
    // batch one deadline and preserve its pasted order when requests finish.
    const resolved = new Map();
    const signal = AbortSignal.timeout(6000);
    let cursor = 0;
    await Promise.all(Array.from({length: Math.min(6, shares.length)}, async () => {
      while (cursor < shares.length && !signal.aborted) {
        const share = shares[cursor++];
        try {
          const response = await request(share, {
            method: 'HEAD', redirect: 'follow', credentials: 'omit',
            referrerPolicy: 'no-referrer', cache: 'no-store', signal,
          });
          const song = response.ok && fromURL(response.url);
          if (song?.provider === 'suno' && song.id) resolved.set(share, song);
        } catch { /* The user can retry or paste the full song link. */ }
      }
    }));
    const unresolved = [];
    const tracks = links.map((media, index) => {
      if (!isSunoShare(media)) return media;
      const song = resolved.get(media.url);
      if (!song) unresolved.push(index + 1);
      return song || null;
    });
    return {links: tracks, unresolved};
  }

  const missingSunoTitle = value => !plain(value) || plain(value).toLowerCase() === 'suno track';

  function needsSunoCredits(row) {
    return UUID.test(row?.sunoId || '') && !removed(row) &&
      (missingSunoTitle(row.title) || !row.artist || !row.artworkUrl);
  }

  function applySunoCredits(row, item, {refreshTitle = false} = {}) {
    const updates = {
      title: !missingSunoTitle(item.title) && (refreshTitle || missingSunoTitle(row.title)) ? plain(item.title) : row.title,
      artist: row.artist || plain(item.artist, 120),
      artworkUrl: row.artworkUrl || sources.publicArtwork(item.artworkUrl, 'suno'),
      durationSeconds: row.durationSeconds || finiteDuration(item.durationSeconds)
    };
    const changed = Object.keys(updates).some(key => row[key] !== updates[key]);
    if (changed) Object.assign(row, updates);
    return changed;
  }

  function addURLs(show, links, requestor = '', rumbleArtist = '') {
    const errors = [], added = [];
    for (const [index, media] of links.entries()) {
      if (!media || show.entries.length + added.length >= MAX_ROWS) {
        errors.push(index + 1);
        continue;
      }
      if (media.provider !== 'rumble') {
        const entry = createEntry(media, {}, requestor);
        if (media.provider === 'suno') {
          const known = show.entries.find(row => row.sunoId === media.id && !missingSunoTitle(row.title));
          if (known) applySunoCredits(entry, known);
        }
        added.push(entry);
        continue;
      }
      const details = media.details || {};
      const channel = plain(details.uploader, 120);
      const artist = (links.length === 1 ? plain(rumbleArtist, 120) : '') ||
        (details.artist !== channel ? plain(details.artist, 120) : '');
      const entry = createEntry(media, {...details, artist}, requestor);
      entry.rumbleChannel = channel;
      entry.rumbleEmbedUrl = sources.rumbleEmbed(details.embedUrl || media.embedUrl);
      added.push(entry);
    }
    show.entries.push(...added);
    return {added, errors};
  }

  const playlistTrackId = item => typeof item?.id === 'string' && UUID.test(item.id) ?
    item.id.toLowerCase() : sunoIdentity(item?.url, 'song');

  function playlistView(show) {
    const observed = show.playlistView;
    return show.playlistId && observed?.playlistId === show.playlistId && Number.isFinite(observed.at) &&
      Array.isArray(observed.songIds) ? observed : null;
  }

  function observePlaylist(show, rows, {complete = false, refresh = false, now = Date.now()} = {}) {
    if (!show.playlistId || !Array.isArray(rows)) return false;
    const previous = playlistView(show);
    const queued = new Set(show.entries.map(row => row.sunoId).filter(Boolean));
    const observed = [...new Set(rows.map(playlistTrackId).filter(id => queued.has(id)))];
    // A partially rendered Suno page proves only the rows it actually showed.
    const songIds = complete ? observed : [...new Set([...(previous?.songIds || []).filter(id => queued.has(id)), ...observed])];
    if (!complete && !observed.length) return false;
    if (!refresh && previous && previous.songIds.length === songIds.length &&
        songIds.every((id, index) => id === previous.songIds[index])) return false;
    show.playlistView = {playlistId: show.playlistId, at: Math.max(now, (previous?.at || 0) + 1), songIds};
    return true;
  }

  function importPlaylist(show, rows) {
    const existing = new Map();
    for (const row of show.entries) {
      if (!row.sunoId) continue;
      if (!existing.has(row.sunoId)) existing.set(row.sunoId, []);
      existing.get(row.sunoId).push(row);
    }
    let added = 0;
    for (const item of Array.isArray(rows) ? rows : []) {
      const id = playlistTrackId(item);
      if (!id) continue;
      const matches = existing.get(id);
      if (matches) {
        for (const row of matches) {
          if (!removed(row)) applySunoCredits(row, item, {refreshTitle: row.origin === 'playlist'});
        }
        continue;
      }
      if (show.entries.length >= MAX_ROWS) continue;
      const next = createEntry({provider: 'suno', id, url: 'https://suno.com/song/' + id}, item, '', 'playlist');
      show.entries.push(next);
      existing.set(id, [next]);
      ++added;
    }
    return added;
  }

  const played = entry => Number.isFinite(entry?.playedAt);
  const removed = entry => entry?.state === 'declined';
  const requesterKey = row => plain(row.requestor, 80).normalize('NFKC').toLowerCase().replace(/^@+/, '').replace(/\s+/g, ' ');
  const inUse = show => ['loading','ready','starting','playing','paused','ending'].includes(show.playback?.phase) ? show.playback?.current?.id : null;

  function applyFairplay(show, {rotate = false} = {}) {
    const current = inUse(show);
    const first = new Map();
    const protectedRow = show.entries.find(row => row.id === current && !played(row) && !removed(row));
    if (protectedRow && requesterKey(protectedRow)) first.set(requesterKey(protectedRow), protectedRow.id);
    const released = new Set();
    for (const row of show.entries) {
      const wasRepeat = row.effectiveHeld === true && !!row.repeatPredecessorId;
      const name = requesterKey(row);
      const ready = !played(row) && !removed(row);
      const previous = ready && show.fairplay && name && row.id !== current && !row.repeatHoldOverride ? first.get(name) : '';
      row.repeatPredecessorId = previous || '';
      row.effectiveHeld = !!(removed(row) || row.hostHeld || previous);
      row.effectiveHoldReason = removed(row) ? 'Removed' : row.hostHeld ? 'Held by host' : previous ? 'Waiting for this requestor’s previous track' : '';
      if (wasRepeat && !row.effectiveHeld && ready && row.id !== current && rotate) released.add(row.id);
      if (ready && name && !first.has(name)) first.set(name, row.id);
    }
    if (released.size) {
      show.entries = [...show.entries.filter(row => !released.has(row.id)), ...show.entries.filter(row => released.has(row.id))];
    }
    return show;
  }

  function edit(show, action, id, direction = 0) {
    const index = show.entries.findIndex(row => row.id === id), entry = show.entries[index];
    if (!entry || removed(entry) || played(entry) || inUse(show) === id) throw Error('Choose an upcoming track.');
    if (action === 'remove') entry.state = 'declined';
    else if (action === 'hold') { entry.hostHeld = true; entry.repeatHoldOverride = false; }
    else if (action === 'release') {
      entry.hostHeld = false; entry.repeatHoldOverride = true;
      show.entries.splice(index, 1); show.entries.push(entry);
    } else if (action === 'move') {
      const step = direction === -1 ? -1 : 1;
      let next = index + step;
      while (show.entries[next] && (played(show.entries[next]) || removed(show.entries[next]) || show.entries[next].id === inUse(show))) next += step;
      if (show.entries[next]) {
        show.entries.splice(index, 1); show.entries.splice(next, 0, entry);
      }
    } else throw Error('Unknown queue action.');
    return applyFairplay(show, {rotate: action === 'remove'});
  }

  function complete(show, ids, now = Date.now()) {
    const entries = new Map(show.entries.map(row => [row.id, row]));
    let order = Math.max(0, ...show.entries.map(row => row.playedOrder || 0));
    for (const id of ids) {
      const row = entries.get(id);
      if (row && !played(row) && !removed(row)) { row.playedAt = now; row.playedOrder = ++order; }
    }
    return applyFairplay(show, {rotate: true});
  }

  function archiveRow(entry, playback, ended) {
    const provider = entry.preferredSource;
    const parsed = fromURL(entry.sourceUrl || entry.sunoUrl || entry.youtubeUrl);
    // Preserve signed/private links for local playback only.
    const target = parsed && url(parsed.url);
    const file = provider === 'audio' || provider === 'video';
    const isPrivate = !target || (file && !!target.search) || /^\/(?:[^/]+\/){2}s-[a-z0-9]+$/i.test(target?.pathname || '') ||
      (target && [...target.searchParams.keys()].some(key => /key|token|signature|secret|session|auth|x-amz|x-goog/i.test(key)));
    return {
      id: entry.id, title: credit(entry.title, 180),
      artist: credit(entry.artist || (entry.rumbleChannel ? 'Rumble channel · ' + entry.rumbleChannel : ''), 120),
      source: provider,
      url: isPrivate ? '' : target.href, artworkUrl: isPrivate ? '' : entry.artworkUrl,
      ...(provider==='rumble' && !isPrivate ? {rumbleEmbedUrl:sources.rumbleEmbed(entry.rumbleEmbedUrl)} : {}),
      durationSeconds: finiteDuration(entry.durationSeconds), playedOrder: entry.playedOrder || 0,
      current: !ended && playback?.phase === 'playing' && playback.current?.id === entry.id,
      held: !played(entry) && entry.effectiveHeld === true,
    };
  }

  function archive(show) {
    return {
      event: {kind: 'show', title: show.title, date: show.date, hosts: [show.host], streamName: show.host, playlistId: show.playlistId},
      tracks: show.entries.filter(row => !removed(row) || played(row)).map(row => archiveRow(row, show.playback, !!show.endedAt)),
      end: !!show.endedAt,
    };
  }

  return {VERSION, MAX_ROWS, QUEUE_KEY, HOST_DRAFT_KEY, UUID, plain, finiteDuration, sunoIdentity, fromURL, create, replay,
    prepareURLs, addURLs, importPlaylist, playlistView, observePlaylist, needsSunoCredits, applySunoCredits, applyFairplay,
    edit, complete, played, removed, inUse, archive};
});
