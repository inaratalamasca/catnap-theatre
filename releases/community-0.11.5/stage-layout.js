/* Catnap Theatre visual destinations, version 0.10.36. */
((scope) => {
  'use strict';

  // Keep the original keys for saved pad positions and Stream Deck shortcuts.
  const names = Object.freeze({
    'playlist-top': 'Left top',
    playlist: 'Left bottom',
    artwork: 'Artwork',
    'lyrics-top': 'Right top',
    lyrics: 'Right bottom',
    'lyrics-full': 'Right whole',
    'full-stage': 'Full stage'
  });
  const ids = Object.freeze(Object.keys(names));
  const sides = Object.freeze(['playlist-top', 'playlist', 'lyrics-top', 'lyrics', 'lyrics-full']);
  const rightSplit = ['lyrics-top', 'lyrics'];
  const legacy = {
    'playlist-stage': ['playlist'],
    'lyrics-stage': ['lyrics'],
    'dual-stage': ['playlist', 'lyrics'],
    'art-showcase': ['lyrics']
  };
  const reviewOrigin = 'http://127.0.0.1:8766';
  const valid = slot => Object.hasOwn(names, slot);
  const fit = value => value === 'cover' ? 'cover' : 'contain';
  const scale = value => Number(value) === 80 ? 80 : 100;
  const reviewId = value => typeof value === 'string' && /^[a-f0-9]{32}$/.test(value);

  function normalize(value) {
    if (!Array.isArray(value)) return null;
    return ids.filter(slot => value.includes(slot) &&
      !(rightSplit.includes(slot) && value.includes('lyrics-full')));
  }

  function fromPreset(layout) {
    return ['artwork', ...(Object.hasOwn(legacy, layout) ? legacy[layout] : [])];
  }

  function setEnabled(enabled, slot, on) {
    if (!valid(slot) || typeof on !== 'boolean') throw Error('Choose a Theatre stage.');
    const next = new Set(normalize(enabled) ?? []);
    if (!on) next.delete(slot);
    else {
      if (slot === 'lyrics-full') for (const other of rightSplit) next.delete(other);
      if (rightSplit.includes(slot)) next.delete('lyrics-full');
      next.add(slot);
    }
    return normalize([...next]);
  }

  function geometry(layout, enabled) {
    const [leftTop, leftBottom, rightTop, rightBottom, rightWhole] = sides.map(slot => enabled.includes(slot));
    const legacyLayout = Object.hasOwn(legacy, layout);
    const left = leftTop || leftBottom || legacyLayout || layout === 'lineup';
    const right = rightTop || rightBottom || rightWhole || !['art', 'art-showcase'].includes(layout);
    const sideShowcase = layout === 'art-showcase' && rightBottom && !rightTop;
    return {
      grid: legacyLayout || sides.some(slot => enabled.includes(slot)),
      left,
      right,
      playlist: !left || leftTop && leftBottom ? 'off' : leftTop ? 'bottom' : leftBottom ? 'top' : 'whole',
      lyrics: !right || rightWhole || sideShowcase || rightTop && rightBottom ? 'off' : rightTop ? 'bottom' : rightBottom ? 'top' : 'whole',
      rightBottom: sideShowcase ? 'whole' : 'bottom'
    };
  }

  function placement(value, layout) {
    if (valid(value)) return value;
    if (value === 'stage') return 'full-stage';
    if (value === 'corner') return layout === 'playlist-stage' ? 'playlist' : 'lyrics';
    return 'artwork';
  }

  const api = Object.freeze({names, ids, valid, fit, scale, normalize, fromPreset, setEnabled, geometry, placement, reviewOrigin, reviewId});
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else scope.CatnapStageLayout = api;
})(globalThis);
