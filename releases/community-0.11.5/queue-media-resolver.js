/* Catnap public metadata resolution, version 0.10.43. Resolve Rumble and Suno track credits. */
(function(root, factory) {
  const sources = typeof module === 'object' && module.exports ? require('./queue-sources.js') : root.CatnapQueueSources;
  const api = factory(sources);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CatnapQueueMediaResolver = api;
})(globalThis, function(sources) {
  'use strict';
  const VERSION = '0.10.43';
  const MAX_HTML = 1800000;
  const MAX_OEMBED = 65536;
  const SUNO_SONG_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

  const entity = value => String(value || '').replace(/&(?:amp|quot|lt|gt|apos|#\d+|#x[0-9a-f]+);/gi, term => {
    const names = {'&amp;': '&', '&quot;': '"', '&lt;': '<', '&gt;': '>', '&apos;': "'"};
    if (names[term]) return names[term];
    const hex = term[2]?.toLowerCase() === 'x';
    const code = Number.parseInt(term.slice(hex ? 3 : 2, -1), hex ? 16 : 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
  });

  function properties(html, name) {
    const values = [];
    for (const tag of html.match(/<meta\b[^>]*>/gi) || []) {
      const attr = Object.fromEntries([...tag.matchAll(/([\w:-]+)\s*=\s*(["'])(.*?)\2/gi)]
        .map(match => [match[1].toLowerCase(), match[3]]));
      if ((attr.property || attr.name)?.toLowerCase() === name) values.push(entity(attr.content));
    }
    return values;
  }
  const property = (html, name) => properties(html, name)[0] || '';

  function flowAudio(value, id) {
    const audio = sources.parse(value);
    if (audio?.provider !== 'audio') return null;
    const url = new URL(audio.url);
    const extension = url.pathname.split('.').at(-1);
    return !url.port && url.hostname === 'storage.googleapis.com' &&
      url.pathname === '/producer-app-public/clips/' + id + '.' + extension ? audio.url : null;
  }

  function fromProviders(html, media) {
    const provider = media.provider, raw = new Set();
    const direct = property(html, 'og:audio:secure_url') || property(html, 'og:audio') ||
      property(html, 'twitter:player:stream');
    if (provider === 'flowmusic') return flowAudio(direct, media.id);
    if (direct) raw.add(direct);
    if (provider === 'mureka') {
      const canonical = sources.parse(property(html, 'og:url')) || media;
      const key = new URL(canonical.url).pathname.split('/').filter(Boolean).at(-1);
      for (const match of html.matchAll(/"mp3_url"\s*:\s*"([^"]+)"\s*,\s*"share_key"\s*:\s*"([a-z0-9_-]+)"/gi)) {
        const before = html.slice(Math.max(0, match.index - 1200), match.index);
        const songId = [...before.matchAll(/"song_id"\s*:\s*"?([0-9]+)"?/g)].at(-1)?.[1];
        if (match[2] !== key && songId !== key) continue;
        const path = match[1];
        if (/^\/?cos-prod\/song\/audio\//.test(path)) raw.add(new URL(path, 'https://static-cos.mureka.ai/').href);
        else raw.add(path);
      }
    }
    if (provider === 'mozart' || provider === 'treblo') {
      // Public page data can be JavaScript-shaped. Read the quoted URL only.
      for (const match of html.replace(/\\"/g, '"').matchAll(/(?:\b(?:audioUrl|audio_url|song_path|audio_src|mp3_url)["']?\s*:\s*["'])(https:\/\/[^"'<>\s]+)["']/gi))
        raw.add(entity(match[1].replace(/\\u0026/g, '&').replace(/\\\//g, '/')));
    }

    const allowed = {
      mureka: ['static-cos.mureka.ai', 'static-cos.mureka.cn'],
      treblo: ['scdn.treblo.com', 'cdn.treblo.com', 'scdn.sonauto.ai', 'cdn.sonauto.ai'],
      mozart: ['mozart-assets.b-cdn.net']
    };
    const valid = [...new Set([...raw].map(value => sources.parse(value)).filter(file =>
      file?.provider === 'audio' && allowed[provider]?.includes(new URL(file.url).hostname)).map(file => file.url))];
    return valid.length === 1 ? valid[0] : null;
  }

  function flowCredits(html, id) {
    const encoded = html.match(/<script\b[^>]*\bid=(["'])__NEXT_DATA__\1[^>]*>([\s\S]*?)<\/script>/i)?.[2];
    try {
      const queries = JSON.parse(encoded).props?.sdc?.queryClient?.queries;
      if (!Array.isArray(queries)) return {};
      const clip = queries.find(q => q?.queryKey?.[0] === 'clip' && q.state?.data?.id === id)?.state.data;
      if (!clip) return {};
      const author = queries.find(q => q?.queryKey?.[0] === 'username' &&
        q.state?.data?.user_id === clip.author_id)?.state.data;
      return {title:clip.title, artist:author?.username, privacy:clip.privacy};
    } catch { return {}; }
  }

  function inspect(html, media) {
    let title = property(html, 'og:title').replace(/\s*[|·]\s*(?:Created by )?(?:Mureka|Treblo|Mozart).*$/i, '').trim();
    if(media.provider==='spotify'){
      const credits=properties(html,'music:musician_description').map(name=>name.trim()).filter(Boolean);
      const artworkUrl=sources.publicArtwork(property(html,'og:image'),'spotify');
      return {title:title.slice(0,180),artist:[...new Set(credits)].join(', ').slice(0,160),
        ...(artworkUrl?{artworkUrl}:{})};
    }
    let artworkUrl = ['mureka','flowmusic','treblo'].includes(media.provider) ?
      ['og:image:secure_url','og:image','twitter:image'].map(key=>sources.publicArtwork(property(html,key),media.provider)).find(Boolean) : '';
    if (media.provider === 'flowmusic') {
      const credits = flowCredits(html, media.id);
      if (credits.privacy && credits.privacy !== 'public') return {audioUrl:null};
      const byline = /^(.*) by (.+)$/.exec(title);
      return {title:String(credits.title||byline?.[1]||title).trim().slice(0,180),
        artist:String(credits.artist||byline?.[2]||'').trim().slice(0,160),
        audioUrl:fromProviders(html, media), ...(artworkUrl ? {artworkUrl} : {})};
    }
    if (media.provider === 'mureka') {
      // Some share pages use the account email as a byline.
      title = title.replace(/\s+[–—-]\s+[^\s@]+@[^\s@]+\.[a-z]{2,}$/i, '').trim();
    }
    if (media.provider === 'treblo') {
      const pageTitle = entity(html.match(/<title\b[^>]*>([^<]*)<\/title>/i)?.[1]).trim();
      const byline = /^(.*?)\s+[–—-]\s+Song by\s+(.+?)(?:\s*\|\s*(?:Treblo|Sonauto))?$/i.exec(pageTitle) ||
        /^(.*?)\s+[–—-]\s+Song by\s+(.+)$/i.exec(title);
      if (!artworkUrl) {
        const songId = new URL(media.url).pathname.split('/').filter(Boolean).at(-1);
        // Match the public page's song image, skipping album and profile recommendations.
        for (const match of html.matchAll(/<img\b[^>]*?\bsrc=(["'])(https:\/\/[^"']+)\1/gi)) {
          const cover = sources.publicArtwork(entity(match[2]), 'treblo');
          if (cover && new URL(cover).pathname.includes(songId)) { artworkUrl = cover; break; }
        }
      }
      return {title:(byline?.[1]||title).trim().slice(0,180),
        artist:(byline?.[2]||'').trim().slice(0,160), audioUrl:fromProviders(html,media),
        ...(artworkUrl?{artworkUrl}:{})};
    }
    return {title: title.slice(0, 180), audioUrl: fromProviders(html, media), ...(artworkUrl ? {artworkUrl} : {})};
  }

  async function readHTML(response, limit = MAX_HTML) {
    const reader = response.body?.getReader();
    if (!reader) return '';
    const decoder = new TextDecoder();
    let html = '', count = 0;
    try {
      while (count < limit) {
        const {value, done} = await reader.read();
        if (done) break;
        html += decoder.decode(value.subarray(0, limit - count), {stream: true});
        count += value.length;
      }
      return html + decoder.decode();
    } finally {
      void reader.cancel().catch(() => {});
    }
  }

  async function resolveRumble(media, request) {
    const source = sources.parse(media.url);
    if (source?.provider !== 'rumble') return {};
    const endpoint = new URL('https://rumble.com/api/Media/oembed.json');
    endpoint.searchParams.set('url', source.url);
    const response = await request(endpoint, {
      credentials: 'omit', redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer',
      headers: {Accept: 'application/json'}, signal: AbortSignal.timeout(4500)
    });
    if (!response.ok || !/^application\/json\b/i.test(response.headers.get('content-type') || '')) {
      void response.body?.cancel().catch(() => {});
      return {};
    }
    const data = JSON.parse(await readHTML(response, MAX_OEMBED));
    if (data?.type !== 'video' || data.provider_name !== 'Rumble.com') return {};
    const iframe = typeof data.html === 'string' ? data.html.match(/<iframe\b[^>]*>/i)?.[0] : '';
    const embedUrl = sources.rumbleEmbed(entity(iframe?.match(/\ssrc\s*=\s*(["'])([^"']*)\1/i)?.[2])) || source.embedUrl;
    const credit = (value, max) => typeof value === 'string' ?
      value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '';
    const uploader = credit(data.author_name, 160);
    const artist = credit(data.artist_name, 160) || credit(data.artist, 160) || uploader;
    const numericDuration = typeof data.duration === 'number' ||
      (typeof data.duration === 'string' && /^\d+(?:\.\d+)?$/.test(data.duration));
    const duration = numericDuration ? Number(data.duration) : 0;
    return {
      title: credit(data.title, 180), artist, uploader,
      artworkUrl: sources.publicArtwork(data.thumbnail_url, 'rumble'),
      durationSeconds: Number.isFinite(duration) && duration > 0 && duration <= 86400 ? duration : null,
      ...(embedUrl ? {embedUrl} : {}), url: source.url
    };
  }

  async function resolve(media, {fetch: request = globalThis.fetch, permits = async () => false} = {}) {
    const origins = sources.metadataOrigins(media);
    if (!origins.length || !await permits(origins)) return {};
    try {
      if (media.provider === 'rumble') return await resolveRumble(media, request);
      const response = await request(media.url, {
        credentials: 'omit', redirect: 'follow', cache: 'no-store', referrerPolicy: 'no-referrer',
        signal: AbortSignal.timeout(media.provider === 'flowmusic' ? 10000 : 4500)
      });
      const final = sources.parse(response.url);
      if (!response.ok || final?.provider !== media.provider ||
          (media.id && final.id !== media.id)) {
        void response.body?.cancel().catch(() => {});
        return {};
      }
      if (!final.page || !String(response.headers.get('content-type')).includes('text/html')) {
        void response.body?.cancel().catch(() => {});
        return media.short && final.id ? {url:final.url} : {};
      }
      return {...inspect(await readHTML(response), final), url: final.url};
    } catch { return {}; }
  }

  async function resolveYouTube(id, {fetch: request = globalThis.fetch, permits = async () => false} = {}) {
    if (!/^[A-Za-z0-9_-]{11}$/.test(id) || !await permits([sources.youtubeMetadataOrigin])) return {};
    const endpoint = new URL('https://www.youtube.com/oembed');
    endpoint.searchParams.set('url', 'https://www.youtube.com/watch?v=' + id);
    endpoint.searchParams.set('format', 'json');
    try {
      const response = await request(endpoint, {
        credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
        signal: AbortSignal.timeout(4500)
      });
      if (!response.ok) return {};
      const data = await response.json();
      if (data.type !== 'video' || data.provider_name !== 'YouTube') return {};
      return {
        title: typeof data.title === 'string' ? data.title : '',
        artist: typeof data.author_name === 'string' ? data.author_name : ''
      };
    } catch { return {}; }
  }

  async function resolveSuno(id, {fetch: request = globalThis.fetch, permits = async () => false} = {}) {
    if (typeof id !== 'string' || !SUNO_SONG_ID.test(id) || !await permits(['https://suno.com/*'])) return {};
    try {
      const response = await request('https://suno.com/song/' + id.toLowerCase(), {
        credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
        signal: AbortSignal.timeout(4500)
      });
      if (!response.ok || !/^text\/html\b/i.test(response.headers.get('content-type') || '')) {
        void response.body?.cancel().catch(() => {});
        return {};
      }
      const html = await readHTML(response);
      const title = property(html, 'og:title').trim();
      const artworkUrl = sources.publicArtwork(property(html, 'og:image'), 'suno');
      const description = property(html, 'description').trim();
      const prefix = title + ' by ';
      const byline = title && description.startsWith(prefix) ? description.slice(prefix.length) : '';
      const artist = byline.match(/^(.+?)\s+\(@[\w.-]+\)\.\s+Listen and make your own on Suno\b/i)?.[1]?.trim() || '';
      if (!title || /^Suno(?:\s*[|–-].*)?$/i.test(title) && !artist && !artworkUrl) return {};
      return {title: title.slice(0, 180), artist: artist.slice(0, 160), artworkUrl};
    } catch { return {}; }
  }

  return {VERSION, property, readHTML, inspect, resolve, resolveYouTube, resolveSuno, flowAudio};
});
