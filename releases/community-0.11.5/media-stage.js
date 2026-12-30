/* Catnap visual frame, version 0.10.36. Local images and always-muted videos. */
(async () => {
  'use strict';
  const SCRIPT_VERSION = '0.10.36';
  const params = new URLSearchParams(location.search);
  const id = params.get('asset');
  const slot = params.get('slot');
  const fromLibrary = params.get('source') === 'library';
  const attempt = params.get('attempt');
  const parentOrigin = params.get('parent');
  const trustedParent = ['https://suno.com','https://www.suno.com',chrome.runtime.getURL('').slice(0,-1)].includes(parentOrigin);
  const status = document.getElementById('status');
  const video = document.getElementById('video');
  const image = document.getElementById('image');
  let url = '';
  let port;
  let sequence = 0;

  function notify(state, error = '') {
    if (!trustedParent) return;
    const message = { target: 'catnap-visual-stage-state', version: SCRIPT_VERSION,
      id, slot, attempt, sequence: ++sequence, state, error: String(error).slice(0, 180) };
    // Status takes both paths so a stalled iframe message does not hide a working player.
    try { parent.postMessage(message, parentOrigin); } catch { /* Use the extension message below. */ }
    if (attempt) void chrome.runtime.sendMessage({ ...message, target: 'catnap-visual-stage-report' }).catch(() => {});
  }

  function fail(message) {
    video.pause();
    status.hidden = false;
    status.textContent = message;
    notify('error', message);
  }

  function readViaBridge() {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let metadata;
      let offset = 0;
      let timer;
      let lastProgress = performance.now();
      port = chrome.runtime.connect({ name: 'catnap-visual-library-file' });
      const finish = (error, result) => {
        clearTimeout(timer);
        port?.disconnect();
        port = null;
        if (error) reject(Error(error));
        else resolve(result);
      };
      function waitForData() {
        clearTimeout(timer);
        timer = setTimeout(() => finish('Saved visual did not finish loading. Try the pad again.'), 12000);
      }
      port.onDisconnect.addListener(() => {
        void chrome.runtime.lastError;
        finish('The saved visual library is unavailable. Try the pad again.');
      });
      port.onMessage.addListener(message => {
        try {
          if (message.error) return finish(message.error);
          if (!metadata) {
            if (!CatnapMediaLibrary.TYPES.has(message.file?.type) ||
                !Number.isSafeInteger(message.file.size) || message.file.size <= 0) throw Error();
            metadata = message;
          } else {
            if (typeof message.data !== 'string' || message.data.length > 1398104) throw Error();
            const bytes = typeof Uint8Array.fromBase64 === 'function' ? Uint8Array.fromBase64(message.data) :
              Uint8Array.from(atob(message.data), char => char.charCodeAt(0));
            if (!bytes.length || message.offset !== offset + bytes.length ||
                message.offset > metadata.file.size) throw Error();
            chunks.push(bytes);
            offset = message.offset;
            if (performance.now() - lastProgress >= 1000) {
              notify('loading');
              lastProgress = performance.now();
            }
            if (offset === metadata.file.size) {
              return finish(null, { ...metadata, file: new Blob(chunks, { type: metadata.file.type }) });
            }
          }
          waitForData();
          port.postMessage({ next: offset });
        } catch {
          finish('The visual data could not be loaded. Try the pad again.');
        }
      });
      waitForData();
    });
  }

  async function readVisual() {
    // Keep the existing immediate path when the embedded frame can open the library.
    let timer;
    const readLocal = async () => {
      const asset = await CatnapMediaLibrary.create().get(id);
      return { fit: asset.fit, loop: asset.loop, file: await CatnapMediaLibrary.readFile(asset) };
    };
    try {
      return await Promise.race([readLocal(), new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error('The embedded library did not answer.')), 1800);
      })]);
    } catch {
      return readViaBridge();
    } finally {
      clearTimeout(timer);
    }
  }

  addEventListener('pagehide', () => {
    port?.disconnect();
    video.pause();
    if (url.startsWith('blob:')) URL.revokeObjectURL(url);
  }, { once: true });

  try {
    const validId = fromLibrary ? CatnapStageLayout.reviewId(id) : CatnapMediaLibrary.idOK(id);
    if (!trustedParent || !validId || !(slot === 'show-screen' || CatnapStageLayout.valid(slot))) throw Error('Invalid visual stage.');
    if(slot==='full-stage')document.documentElement.dataset.transparent='true';
    notify('loading');
    const item = fromLibrary ? await chrome.runtime.sendMessage({target:'catnap-review-visual-source'}) : await readVisual();
    if(!item || item.error)throw Error(item?.error || 'The visual source is unavailable.');
    const {file, fit, loop} = item;
    if(fromLibrary){
      const source=new URL(item.url);
      if(source.origin!==CatnapStageLayout.reviewOrigin||source.pathname!=='/api/library/file'||source.searchParams.get('id')!==id)throw Error('Invalid Media Library source.');
      url=source.href;
    }else url=URL.createObjectURL(file);
    document.body.dataset.fit = fit === 'cover' ? 'cover' : 'contain';
    if (fromLibrary ? item.kind === 'video' : file.type.startsWith('video/')) {
      video.muted = true;
      video.defaultMuted = true;
      video.volume = 0;
      video.setAttribute('muted', '');
      video.loop = slot === 'show-screen' || loop !== false;
      video.onvolumechange = () => {
        if (!video.muted) video.muted = true;
        if (video.volume !== 0) video.volume = 0;
      };
      video.onerror = () => fail('This video could not play. Try a browser-compatible MP4 or WebM.');
      video.onplaying = () => { status.hidden = true; notify('playing'); };
      video.onended = () => notify('ended');
      video.src = url;
      video.hidden = false;
      await video.play();
    } else {
      image.onload = () => { status.hidden = true; notify('showing'); };
      image.onerror = () => fail('This image could not load.');
      image.src = url;
      image.hidden = false;
    }
  } catch (error) {
    fail(error.message || 'Visual unavailable.');
  }
})();
