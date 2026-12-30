/* Catnap Community 0.10.43. Observe the video in the official Rumble embed. */
(() => {
  'use strict';

  const host = location.ancestorOrigins[0];
  const trustedHosts = ['https://suno.com', 'https://www.suno.com', chrome.runtime.getURL('').slice(0, -1)];
  if (parent === window || parent !== top || !trustedHosts.includes(host) ||
      location.origin !== 'https://rumble.com' ||
      !/^\/embed\/(?:u[0-9a-z]{1,32}\.)?v[0-9a-z]{1,32}\/?$/i.test(location.pathname)) return;

  const target = 'catnap-community-rumble-frame';
  let expectedDuration = 0;
  let requested = false;
  const notify = (type, details = {}) => parent.postMessage({target, type, ...details}, host);

  function findVideo() {
    if (!expectedDuration) return null;
    const visible = [...document.querySelectorAll('video')].filter(video => {
      const bounds = video.getBoundingClientRect();
      return bounds.width > 0 && bounds.height > 0 && getComputedStyle(video).visibility === 'visible';
    });
    // The iframe may show an ad or an alternate stream. Observe only a sole
    // visible video whose duration matches the provider metadata.
    const video = visible[0];
    if (visible.length !== 1 || !Number.isFinite(video.duration) ||
        Math.abs(video.duration - expectedDuration) > 1.5) return null;
    return video;
  }

  function progress(video) {
    notify('progress', {elapsed: video.currentTime, duration: video.duration});
  }

  for (const [name, type] of [['playing', 'playing'], ['pause', 'paused'], ['ended', 'ended'],
    ['timeupdate', 'progress'], ['loadedmetadata', 'progress']]) {
    window.addEventListener(name, event => {
      const video = event.target;
      if (!event.isTrusted || !(video instanceof HTMLVideoElement) || video !== findVideo()) return;
      if (type === 'progress') progress(video);
      else if (name !== 'pause' || !video.ended) notify(type);
    }, true);
  }

  window.addEventListener('message', async event => {
    if (event.source !== parent || event.origin !== host || event.data?.target !== target) return;
    const {action, value} = event.data;
    if (action === 'configure') {
      expectedDuration = Number.isFinite(value) && value > 0 ? value : 0;
      const video = findVideo();
      if (video) {
        progress(video);
        if (!video.paused && !video.ended) notify('playing');
      }
      return;
    }

    const video = findVideo();
    if (action === 'pause') {
      if (video) video.pause();
      else notify('pause-unavailable');
    } else if (action === 'seek' && video && Number.isFinite(value)) {
      video.currentTime = Math.max(0, Math.min(1, value)) * video.duration;
    } else if (action === 'play' && !requested) {
      if (!video) {
        notify('blocked');
        return;
      }
      requested = true;
      try {
        await video.play();
      } catch {
        notify('blocked');
      } finally {
        requested = false;
      }
    }
  });

  notify('ready');
})();
