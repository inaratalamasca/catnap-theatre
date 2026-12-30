/* Catnap manual queue sources, version 0.10.43. Validate Rumble links and player URLs. */
(function(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CatnapQueueSources = api;
})(globalThis, function() {
  'use strict';
  const VERSION = '0.10.43';
  const labels = Object.freeze({
    suno: 'Suno', youtube: 'YouTube', mureka: 'Mureka', treblo: 'Treblo',
    mozart: 'Mozart', flowmusic: 'Google Flow Music', spotify: 'Spotify', soundcloud: 'SoundCloud',
    rumble: 'Rumble', audio: 'Direct audio', video: 'MP4 video'
  });
  const pageHosts = {
    mureka: ['mureka.ai', 'www.mureka.ai', 'mureka.cn', 'www.mureka.cn'],
    treblo: ['treblo.com', 'www.treblo.com', 'sonauto.ai', 'www.sonauto.ai'],
    mozart: ['mozartai.com', 'www.mozartai.com']
  };
  const formats = /\.(mp3|wav|m4a|flac|ogg|opus|aac)$/i;
  const videoFormat = /\.mp4$/i;
  const isFile = media => media?.provider === 'audio' || media?.provider === 'video';
  const flowPath = /^\/(?:song|embed)\/([a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})$/i;
  const flowHost = 'https://www.flowmusic.app';
  const rumbleOrigin = 'https://rumble.com';
  const rumbleHosts = ['rumble.com', 'www.rumble.com'];
  const rumbleArtworkDomains = ['cdn.rumble.cloud', 'rmbl.ws', '1a-1791.com'];
  const sunoImageHosts = ['cdn1.suno.ai','cdn2.suno.ai','cdn.suno.ai','i.ytimg.com'];
  const murekaImageHosts = ['static-cos.mureka.ai','static-cos.mureka.cn'];
  const trebloImageHosts = ['scdn.treblo.com','cdn.treblo.com','scdn.sonauto.ai','cdn.sonauto.ai'];
  const widgetHosts = {spotify: 'https://open.spotify.com', soundcloud: 'https://w.soundcloud.com'};
  const cloudPaths = new Set(['sets', 'you', 'discover', 'search', 'stations', 'upload', 'stream', 'charts']);

  function https(value) {
    if (typeof value !== 'string' || value.length > 4096) return null;
    try {
      const url = new URL(value.trim());
      return url.protocol === 'https:' && !url.username && !url.password ? url : null;
    } catch { return null; }
  }

  function rumbleEmbed(value) {
    const url = https(value);
    if (!url || url.port || !rumbleHosts.includes(url.hostname) ||
        !/^\/embed\/(?:u[0-9a-z]{1,32}\.)?v[0-9a-z]{1,32}\/?$/i.test(url.pathname)) return '';
    const canonical = new URL(url.pathname.toLowerCase().replace(/\/?$/, '/'), rumbleOrigin);
    const publisher = url.searchParams.get('pub');
    if (/^[0-9a-z]{1,32}$/i.test(publisher || '')) canonical.searchParams.set('pub', publisher);
    return canonical.href;
  }

  function parse(value) {
    const url = https(value);
    if (!url) return null;
    url.hash = '';
    const host = url.hostname, path = url.pathname.replace(/\/$/, '');
    const audio = formats.exec(path);
    if (audio) return {provider: 'audio', url: url.href, format: audio[1].toUpperCase()};
    if (videoFormat.test(path)) return {provider: 'video', url: url.href, format: 'MP4'};
    if (url.port) return null;
    if (rumbleHosts.includes(host)) {
      const embedUrl = rumbleEmbed(url.href);
      if (embedUrl) return {provider: 'rumble', url: embedUrl, embedUrl, page: true};
      const id = /^\/(v[0-9a-z]{1,32})(?:-(?:[a-z0-9._~-]|%[a-f0-9]{2}){1,480}\.html)?$/i.exec(path)?.[1];
      return id ? {provider: 'rumble', id, url: rumbleOrigin + path, page: true} : null;
    }
    if (['www.flowmusic.app','flowmusic.app'].includes(host)) {
      const id = flowPath.exec(path)?.[1].toLowerCase();
      return id ? {provider:'flowmusic', id, url:flowHost+'/song/'+id, page:true} : null;
    }
    for (const [provider, domains] of Object.entries(pageHosts)) {
      if (!domains.includes(host)) continue;
      const pattern = provider === 'mureka' ? /^\/(?:song-detail|song)\/[a-z0-9_-]{4,100}$/i :
        provider === 'treblo' ? /^\/song\/[a-z0-9_-]{4,100}$/i :
        /^\/(?:song|s)\/[a-z0-9_-]{4,100}$/i;
      if (!pattern.test(path)) return null;
      if (provider === 'treblo') url.hostname = 'treblo.com';
      return {provider, url: url.href, page: true};
    }
    if (host === 'open.spotify.com') {
      const id = /^(?:\/intl-[a-z-]+)?(?:\/embed)?\/track\/([a-z0-9]{22})$/i.exec(path)?.[1];
      if (id) return {provider: 'spotify', id, url: widgetHosts.spotify + '/track/' + id, page: true};
    }
    if (['spotify.link', 'spoti.fi'].includes(host) && /^\/[a-z0-9_-]{3,100}$/i.test(path))
      return {provider: 'spotify', url: url.href, short: true};
    if (['soundcloud.com', 'www.soundcloud.com', 'm.soundcloud.com'].includes(host)) {
      const [, artist, track, secret] = path.split('/');
      if (artist && track && path.split('/').length <= 4 && !cloudPaths.has(artist) && !cloudPaths.has(track) &&
          /^[a-z0-9_-]{1,120}$/i.test(artist) && /^[a-z0-9_-]{1,160}$/i.test(track) && (!secret || /^s-[a-z0-9]+$/i.test(secret)))
        return {provider: 'soundcloud', url: 'https://soundcloud.com' + path};
    }
    if (host === 'on.soundcloud.com' && /^\/(?:[a-z]+\/)?[a-z0-9_-]{3,100}$/i.test(path))
      return {provider: 'soundcloud', url: url.href};
    return null;
  }

  function publicArtwork(value, provider) {
    const url = https(value);
    if (!url || url.port) return '';
    const spotify = url.hostname === 'i.scdn.co' && /^\/image\/[a-f0-9]{40}$/i.test(url.pathname);
    if ((!spotify && !/\.(?:png|jpe?g|webp|gif|avif)$/i.test(url.pathname)) ||
        (provider === 'spotify' && !spotify)) return '';
    const mureka = murekaImageHosts.includes(url.hostname) && url.pathname.startsWith('/cos-prod/');
    const treblo = trebloImageHosts.includes(url.hostname) && url.pathname.startsWith('/images/');
    const flow = url.hostname === 'storage.googleapis.com' &&
      /^\/producer-app-public\/assets\/[a-f0-9-]{36}\.(?:png|jpe?g|webp)$/i.test(url.pathname);
    const rumble = /^\/[a-z0-9_./-]+$/i.test(url.pathname) &&
      (['rmbl.ws', '1a-1791.com'].includes(url.hostname) || rumbleArtworkDomains.some(domain => url.hostname.endsWith('.' + domain)));
    const allowed = provider === 'rumble' ? rumble : provider === 'mureka' ? mureka : provider === 'flowmusic' ? flow :
      provider === 'treblo' ? treblo : mureka || flow || treblo || spotify || sunoImageHosts.includes(url.hostname);
    if (!allowed) return '';
    url.search = '';
    url.hash = '';
    return url.href;
  }

  function source(entry, provider = entry?.playbackSource || entry?.preferredSource) {
    if (provider === 'suno' || provider === 'youtube') {
      const url = https(provider === 'suno' ? entry.sunoUrl : entry.youtubeUrl);
      const hosts = provider === 'suno' ? ['suno.com', 'www.suno.com'] :
        ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be', 'www.youtube-nocookie.com'];
      return url && hosts.includes(url.hostname) ? {provider, url: url.href} : null;
    }
    if (entry?.manual !== true) return null;
    const parsed = parse(entry.sourceUrl);
    if (parsed?.provider !== provider) return null;
    if (provider === 'rumble') {
      const embedUrl = rumbleEmbed(entry.rumbleEmbedUrl) || parsed.embedUrl;
      if (embedUrl) return {...parsed, embedUrl};
    }
    return parsed;
  }

  function shareURL(entry, provider) {
    const media = source(entry, provider);
    if (!media) return null;
    const url = new URL(media.url);
    // Preserve unlisted share URLs. Signed file URL parameters stay in playback.
    if (isFile(media)) url.search = '';
    return url.href;
  }

  function title(media) {
    const path = new URL(media.url).pathname.replace(/\/$/, '');
    if (isFile(media) || (media.provider === 'soundcloud' && new URL(media.url).hostname === 'soundcloud.com')) {
      let name = path.split('/').at(media.provider === 'soundcloud' && /\/s-[a-z0-9]+$/i.test(path) ? -2 : -1);
      try { name = decodeURIComponent(name); } catch {}
      return name.replace(media.provider === 'video' ? videoFormat : formats, '').replace(/[-_]+/g, ' ').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 160) || labels[media.provider];
    }
    return labels[media.provider] + ' track';
  }

  function metadataOrigins(media) {
    if (!media) return [];
    const origin = new URL(media.url).origin + '/*';
    if (media.short && media.provider === 'spotify') return [origin, widgetHosts.spotify + '/*'];
    if (media.page) return [origin];
    return [];
  }

  const youtubeMetadataOrigin = 'https://www.youtube.com/*';
  function needsYouTubeCredits(entry) {
    return entry.manual === true && entry.preferredSource === 'youtube' && entry.state !== 'declined' &&
      (!entry.title || entry.title === labels.youtube + ' track' || !entry.artist);
  }

  function widget(media) {
    if (media.provider === 'rumble') return rumbleEmbed(media.embedUrl);
    if (media.provider === 'spotify' && media.id) return widgetHosts.spotify + '/embed/track/' + media.id + '?utm_source=generator';
    if (media.provider === 'soundcloud') {
      const url = new URL(widgetHosts.soundcloud + '/player/');
      url.searchParams.set('url', media.url);
      url.searchParams.set('auto_play', 'false');
      url.searchParams.set('show_artwork', 'true');
      url.searchParams.set('show_comments', 'false');
      return url.href;
    }
    return null;
  }

  function badge(document, entry) {
    const provider = entry?.playbackSource || entry?.preferredSource;
    const label = Object.hasOwn(labels, provider) ? labels[provider] : null;
    if (!label) return null;
    const media = isFile({provider}) ? parse(entry.sourceUrl) : null;
    const mark = document.createElement('span');
    mark.className = 'catnap-source-tag';
    mark.dataset.source = provider;
    mark.setAttribute('role', 'img');
    mark.setAttribute('aria-label', media?.format ? media.format + ' audio' : label);
    mark.title = mark.getAttribute('aria-label');
    mark.textContent = {suno: '♪', youtube: '', mureka: 'M', treblo: '♬', mozart: '𝄞', flowmusic:'F',
      spotify: '≋', soundcloud: '☁', rumble: 'R', audio: media?.format || '♪', video: 'MP4'}[provider];
    return mark;
  }

  return {VERSION, labels, pageHosts, https, parse, isFile, source, shareURL, title, publicArtwork, metadataOrigins, youtubeMetadataOrigin, needsYouTubeCredits, rumbleEmbed, widget, badge};
});
