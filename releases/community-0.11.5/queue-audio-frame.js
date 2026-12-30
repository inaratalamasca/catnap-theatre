/* Catnap same-tab file player, version 0.10.19. Play only the file authorized for this load. */
(async () => {
  'use strict';
  const VERSION = '0.10.19';
  const target = 'catnap-queue-audio-frame';
  const ticket = new URLSearchParams(location.search).get('ticket');
  const origin = location.ancestorOrigins[0];
  const allowedParents = ['https://suno.com', 'https://www.suno.com', chrome.runtime.getURL('').slice(0,-1)];
  if (parent === window || !allowedParents.includes(origin) || !/^[a-f0-9-]{36}$/i.test(ticket || '')) return;

  let media;
  const notify = (type, fields) => parent.postMessage({target, type, ...fields}, origin);
  const progress = () => notify('progress', {elapsed: media.currentTime, duration: media.duration});
  let closed = false, attempt = 0;

  async function play() {
    const current = ++attempt;
    try {
      await media.play();
      if (closed || current !== attempt) return;
      notify('playing');
      progress();
    } catch (error) {
      if (closed || current !== attempt) return;
      notify(error?.name === 'NotAllowedError' ? 'blocked' : 'failed');
    }
  }
  try {
    const result = await chrome.runtime.sendMessage({target, ticket, version: VERSION});
    const video = typeof result?.videoUrl === 'string';
    const url = video ? result.videoUrl : result?.audioUrl;
    if (!result?.ok || !url) throw Error('The selected file is no longer available.');
    media = document.getElementById(video ? 'video' : 'audio');
    document.body.classList.toggle('catnap-video-frame', video);
    media.hidden = false;
    media.addEventListener('playing', () => notify('playing'));
    media.addEventListener('pause', () => { if (!media.ended) notify('paused'); });
    media.addEventListener('ended', () => notify('ended'));
    media.addEventListener('timeupdate', progress);
    media.addEventListener('loadedmetadata', progress);
    media.addEventListener('error', () => notify('failed'));
    window.addEventListener('message', event => {
      const command = event.data;
      if (closed || event.source !== parent || event.origin !== origin || command?.target !== target) return;
      if (command.action === 'play') void play();
      if (command.action === 'pause') { ++attempt; media.pause(); }
      if (command.action === 'seek' && Number.isFinite(command.value) && Number.isFinite(media.duration))
        media.currentTime = Math.max(0, Math.min(1, command.value)) * media.duration;
    });
    window.addEventListener('pagehide', () => {
      closed = true;
      ++attempt;
      media.pause();
      media.removeAttribute('src');
    }, {once: true});
    media.src = url;
    notify('ready');
  } catch {
    notify('failed');
  }
})();
