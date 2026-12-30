/* Catnap Theatre · artwork palettes v1.0.0
 * Sample the current image once on a private, small canvas. The display,
 * the audio pipeline and the visible artwork never become sampling surfaces.
 * Shared by Host, Community, and the local Community player.
 */
((scope, factory) => {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else scope.CatnapArtPalette = api;
})(globalThis, () => {
  'use strict';
  const SCRIPT_VERSION = '1.0.0', SIZE = 48, FADE_MS = 650;
  const clip = (x, min, max) => Math.max(min, Math.min(max, x));
  const hex = channels => '#' + channels.map(v => Math.round(clip(v, 0, 255)).toString(16).padStart(2, '0')).join('');
  const channels = colour => [1, 3, 5].map(i => parseInt(colour.slice(i, i + 2), 16));
  const distance = (a, b) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));

  // Group by hue instead of averaging complementary colours into grey.
  // A large dark teal area still counts. Isolated text and specular flecks
  // should not overwhelm the art. Keep the left-to-right order of accents.
  function extract(rgba, width = SIZE) {
    const bins = new Map();
    let visible = 0, neutral = 0, grey = 0;
    for (let i = 0; i + 3 < rgba.length; i += 4) {
      const alpha = rgba[i + 3] / 255;
      if (alpha < .45) continue;
      const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2];
      const high = Math.max(r, g, b), low = Math.min(r, g, b), span = high - low;
      visible += alpha;
      if (high < 24 || low > 242) continue;
      if (span < 12 || span / high < .12) {
        neutral += alpha;
        grey += alpha * (high + low) / 2;
        continue;
      }
      const hue = 60 * (high === r ? (g - b) / span : high === g ? 2 + (b - r) / span : 4 + (r - g) / span);
      const sector = Math.round((hue + 360) / 15) % 24;
      const bin = bins.get(sector) || {hue: sector * 15, rgb: [0, 0, 0], x: 0, weight: 0, area: 0};
      const weight = alpha * Math.sqrt(span / 255) * (.45 + .55 * span / high);
      bin.weight += weight;
      bin.area += alpha;
      bin.x += weight * ((i / 4) % width);
      for (let c = 0; c < 3; c++) bin.rgb[c] += rgba[i + c] * weight;
      bins.set(sector, bin);
    }
    if (visible < 4) return [];
    const groups = [];
    for (const bin of [...bins.values()].sort((a, b) => b.weight - a.weight)) {
      const match = groups.find(group => distance(group.hue, bin.hue) <= 30);
      if (!match) { groups.push(bin); continue; }
      match.area += bin.area;
      match.weight += bin.weight;
      match.x += bin.x;
      for (let c = 0; c < 3; c++) match.rgb[c] += bin.rgb[c];
    }
    groups.sort((a, b) => b.weight - a.weight);
    const selected = groups.filter(g => g.area >= visible * .018 && g.weight >= groups[0].weight * .05).slice(0, 3);
    if (!selected.length) {
      if (neutral < visible * .1) return [];
      const tone = clip(grey / neutral, 130, 192);
      return [hex([tone, tone, tone]), '#e8e8e8'];
    }
    const colours = selected.sort((a, b) => a.x / a.weight - b.x / b.weight).map(group => {
      const rgb = group.rgb.map(x => x / group.weight);
      const hi = Math.max(...rgb), lo = Math.min(...rgb);
      // Raise the value of deep colours for the translucent visualizer while
      // retaining their hue, e.g. dark bronze and peacock become copper and teal.
      const peak = clip(hi, 210, 250);
      const floor = clip(lo * peak / hi, 40, peak - 45);
      return hex(rgb.map(x => floor + (peak - floor) * (x - lo) / Math.max(1, hi - lo)));
    });
    if (colours.length === 1) colours.push(hex(channels(colours[0]).map(v => v + (255 - v) * .42)));
    return colours;
  }

  function sample(document, media) {
    const tile = document.createElement('canvas');
    tile.width = tile.height = SIZE;
    const ctx = tile.getContext('2d', {willReadFrequently: true});
    ctx.drawImage(media, 0, 0, SIZE, SIZE);
    return extract(ctx.getImageData(0, 0, SIZE, SIZE).data);
  }
  function mix(a, b, amount) {
    const rgb = channels(b);
    return hex(channels(a).map((v, i) => v + (rgb[i] - v) * amount));
  }
  // Shorter transitions between distinct colours keep opposing hues vivid.
  function ramp(colours) {
    const [a, b, c] = colours;
    return c ? [a, a, b, c, c] : [a, a, mix(a, b, .5), b, b];
  }
  function create(win) {
    let cache = new WeakMap(), pending = null, from = null, to = null, started = 0;
    let state = {paletteSource: 'preset', paletteColors: []};
    function cancel() {
      if (!pending) return;
      const {copy, timer} = pending;
      pending = null;
      win.clearTimeout(timer);
      copy.onload = copy.onerror = null;
      copy.removeAttribute('src');
    }
    function remote(record, url) {
      // A normal cross-origin <img> can display yet taint a canvas. Re-read
      // only an existing public cover anonymously, without changing the live
      // element's CORS mode, URL, referrer, playback or fallback handlers.
      const sources = win.CatnapQueueSources;
      if (!sources?.publicArtwork(url) && !sources?.publicArtwork(url, 'rumble') &&
          !/^https:\/\/catnapradio\.com\/shows\//.test(url)) return;
      const copy = new win.Image();
      copy.crossOrigin = 'anonymous';
      copy.referrerPolicy = 'no-referrer';
      const timer = win.setTimeout(cancel, 5500);
      pending = {copy, timer, record, since: win.performance.now()};
      copy.onerror = () => { if (pending?.record === record) cancel(); };
      copy.onload = () => {
        if (pending?.record !== record) return;
        try { record.colours = sample(win.document, copy); } catch {}
        cancel();
      };
      copy.src = url;
    }
    function palette(media) {
      if (!media) return null;
      const video = media.tagName === 'VIDEO';
      const src = media.getAttribute('src');
      if (!src || (video ? media.readyState < 2 : !media.complete || !media.naturalWidth)) return null;
      const url = media.currentSrc || media.src;
      if (!url || (!media.closest('picture') && media.src !== url)) return null;
      let record = cache.get(media);
      if (record?.url !== url) {
        record = {url, colours: [], tries: 0};
        cache.set(media, record);
      }
      // A loop may start on black. Stop sampling after the first usable
      // frame or three tries. No pixel reads in the animation callback.
      if (!record.colours.length && record.tries < (video ? 3 : 1)) {
        record.tries++;
        try { record.colours = sample(win.document, media); }
        catch (error) {
          if (error.name === 'SecurityError' && !video && !pending) remote(record, url);
        }
      }
      return record.colours.length ? record.colours : null;
    }
    function frame(now) {
      if (!from || !to) return to;
      const t = clip((now - started) / FADE_MS, 0, 1);
      if (t === 1) { from = null; return to; }
      return from.map((value, i) => mix(value, to[i], t * t * (3 - 2 * t)));
    }
    function update(mode, root, canvas, screen) {
      let source = 'preset', colours = [];
      if (mode === 'artwork' || mode === 'scene') {
        const poster = screen || root.querySelector('.ct-community-scene');
        const cover = poster ? (poster.querySelector('iframe[data-ready]') ? null : poster.querySelector('img')) :
          root.querySelector('.ct-art-frame:not(.ct-no-art) img.ct-art');
        const scene = !poster && win.CatnapSongScenes?.paletteMedia?.(root);
        if (pending && (!cover || cache.get(cover) !== pending.record || cover.src !== pending.record.url)) {
          pending.record.tries = 0;
          cancel();
        }
        const order = mode === 'scene' ? [['scene', scene], ['cover', cover]] : [['cover', cover], ['scene', scene]];
        source = 'catnap';
        for (const [kind, media] of order) {
          const match = palette(media);
          if (match) { source = poster ? 'poster' : kind; colours = match; break; }
        }
      } else if (pending) {
        cancel();
        cache = new WeakMap();
      }
      // An anonymous re-read usually finishes within one update. Hold the
      // previous gradient briefly so a song cut does not flash the default
      // colours between two valid images. Never wait for a slow network.
      if (pending && state.paletteSource === 'cover' && source !== 'cover' &&
          win.performance.now() - pending.since < 600) return;
      const value = colours.join(',');
      if (state.paletteSource === source && state.paletteColors.join(',') === value && canvas.dataset.paletteSource) return;
      const now = win.performance.now();
      from = colours.length ? frame(now) : null;
      to = colours.length ? ramp(colours) : null;
      started = now;
      state = {paletteSource: source, paletteColors: colours};
      canvas.dataset.paletteSource = source;
      canvas.dataset.paletteColors = value;
    }
    function dispose() {
      cancel();
      cache = new WeakMap();
      from = to = null;
      state = {paletteSource: 'preset', paletteColors: []};
    }
    return {update, frame, dispose, status: () => state};
  }
  return Object.freeze({SCRIPT_VERSION, create, extract});
});
