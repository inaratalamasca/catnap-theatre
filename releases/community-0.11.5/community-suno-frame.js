/* Catnap Community 0.10.38. Observe and control the official Suno embed. */
(() => {
  'use strict';
  const host = location.ancestorOrigins[0];
  const trusted = ['https://suno.com','https://www.suno.com',chrome.runtime.getURL('').slice(0,-1)];
  if (parent === window || !trusted.includes(host)) return;
  const target = 'catnap-community-suno-frame';
  const watched = new WeakSet();
  let media = null, requested = false;
  const notify = (type, details = {}) => parent.postMessage({target,type,...details}, host);
  const progress = () => {if (media) notify('progress',{elapsed:media.currentTime,duration:media.duration});};
  const find = () => {
    const candidates = [...document.querySelectorAll('audio,video')].filter(item=>item.id !== 'silent-audio');
    if (candidates.length !== 1) return;
    media = candidates[0];
    if (watched.has(media)) return;
    watched.add(media);
    media.addEventListener('playing', () => notify('playing'));
    media.addEventListener('pause', () => {if (!media.ended) notify('paused');});
    media.addEventListener('ended', () => notify('ended'));
    media.addEventListener('timeupdate', progress);
    media.addEventListener('loadedmetadata', progress);
    media.addEventListener('error', () => notify('failed'));
    if (!media.paused && !media.ended) notify('playing');
  };
  const observation = new MutationObserver(find);
  observation.observe(document.body,{subtree:true,childList:true});
  find();
  window.addEventListener('pagehide',()=>observation.disconnect(),{once:true});
  window.addEventListener('message', async event => {
    if (event.source !== parent || event.origin !== host || event.data?.target !== target) return;
    const {action,value} = event.data;
    find();
    if (action === 'pause') {requested=false; media?.pause(); return;}
    if (action === 'seek' && media && Number.isFinite(value) && Number.isFinite(media.duration)) {
      media.currentTime=Math.max(0,Math.min(1,value))*media.duration;
      return;
    }
    if (action !== 'play' || requested) return;
    requested=true;
    try {
      const buttons = [...document.querySelectorAll('button[aria-label],button[title]')].filter(button=>
        !button.disabled && /^(?:play|play song|play track)$/i.test(button.getAttribute('aria-label')||button.title));
      if ((!media || !media.currentSrc) && buttons.length === 1) buttons[0].click();
      else if (media) await media.play();
      else notify('blocked');
    } catch (error) { notify(error.name === 'NotAllowedError' ? 'blocked' : 'failed'); }
    finally { requested=false; }
  });
  notify('ready');
})();
