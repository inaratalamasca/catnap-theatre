/* Catnap Community 0.10.45. Find a verified song in the bound Suno playlist. */
(() => {
  'use strict';
  const SCRIPT_VERSION = '0.10.45';
  const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

  function create({document: doc, window: win, requestRefresh, findNativePlay, timeoutMs = 4500}) {
    let verified = null;
    let disposed = false;
    const delay = () => new Promise(resolve => win.setTimeout(resolve, 180));
    const songIds = plan => new Set(plan.songIds.filter(id => UUID.test(id)).map(id => id.toLowerCase()));

    function update(playlistId, plan) {
      if (plan?.playlistId !== playlistId || !UUID.test(playlistId || '') ||
          !Number.isFinite(plan?.at) || !Array.isArray(plan?.songIds) || plan.songIds.length > 1000) {
        verified = null;
        return;
      }
      if (verified?.playlistId !== playlistId || verified.at !== plan.at) {
        verified = {playlistId, at: plan.at, songIds: songIds(plan)};
      }
    }

    function canUseSong(id) {
      return !disposed && !!verified && ['https://suno.com', 'https://www.suno.com'].includes(win.location.origin) &&
        win.location.pathname.replace(/\/$/, '') === '/playlist/' + verified.playlistId &&
        doc.getElementById('catnap-theater-root')?.dataset.managedShow === 'true' && verified.songIds.has(id);
    }

    function scrollContainer() {
      const links = [...doc.querySelectorAll('[role="group"] a[href*="/song/"]')].filter(link =>
        !link.closest('#catnap-theater-root') && !link.matches('[aria-label^="Playbar:"]'));
      for (let node = links.at(-1)?.parentElement; node; node = node.parentElement) {
        if (node.clientHeight > 100 && node.scrollHeight > node.clientHeight + 20 &&
            (node === doc.scrollingElement || /auto|scroll/.test(win.getComputedStyle(node).overflowY))) return node;
      }
      return null;
    }

    async function waitForSong(id, isCurrent) {
      if (!canUseSong(id) || !isCurrent()) return null;
      const deadline = Date.now() + timeoutMs;
      const plan = verified;
      const remainsCurrent = () => verified === plan && canUseSong(id) && isCurrent();
      let scroll = null;
      let original = 0;
      let found = false;
      const restore = () => { if (scroll?.isConnected) scroll.scrollTop = original; };
      try {
        const current = findNativePlay(doc, id);
        if (current) return {button: current, restore};
        // Ask for a same-document refresh only on explicit Play and only for
        // a verified, currently bound target whose source row is still absent.
        void requestRefresh({playlistId: plan.playlistId, at: plan.at}).catch(() => {});
        while (Date.now() < deadline && remainsCurrent()) {
          await delay();
          if (!remainsCurrent()) break;
          const button = findNativePlay(doc, id);
          if (button) {
            found = true;
            return {button, restore};
          }
          if (!scroll) {
            scroll = scrollContainer();
            if (scroll) {
              original = scroll.scrollTop;
              scroll.scrollTop = 0;
            }
          } else {
            scroll.scrollTop += Math.max(160, scroll.clientHeight * 0.75);
          }
        }
        return null;
      } finally {
        if (!found) restore();
      }
    }

    return {update, canUseSong, waitForSong, dispose() { disposed = true; }};
  }

  const api = {SCRIPT_VERSION, create};
  if (typeof module === 'object' && module.exports) module.exports = api;
  else globalThis.CatnapManagedPlaylistView = api;
})();
