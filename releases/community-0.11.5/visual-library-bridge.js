/* Catnap visual library bridge, version 0.10.36.
 * Read a selected local file in the extension's top-level storage partition.
 * Only an embedded Catnap player receives the file, over a private runtime port.
 * Forward player status to the matching Theatre frame through extension messaging.
 */
(() => {
  'use strict';
  const CHANNEL = 'catnap-visual-library-file';
  const STAGE = chrome.runtime.getURL('media-stage.html');
  const SLOTS = new Set([...CatnapStageLayout.ids, 'show-screen']);
  const STATES = new Set(['loading', 'playing', 'showing', 'ended', 'error']);
  const CHUNK_SIZE = 1024 * 1024;
  const SUNO = /^https:\/\/(?:www\.)?suno\.com\//;
  const SUNO_ORIGINS = new Set(['https://suno.com','https://www.suno.com',chrome.runtime.getURL('').slice(0,-1)]);
  const library = CatnapMediaLibrary.create();

  function encode(buffer) {
    const bytes = new Uint8Array(buffer);
    if (typeof bytes.toBase64 === 'function') return bytes.toBase64();
    let binary = '';
    for (let start = 0; start < bytes.length; start += 16384) {
      binary += String.fromCharCode(...bytes.subarray(start, start + 16384));
    }
    return btoa(binary);
  }

  function stageContext(sender) {
    if (sender?.id !== chrome.runtime.id || !Number.isInteger(sender.tab?.id) ||
        !(sender.frameId > 0) || !sender.url?.startsWith(STAGE + '?')) return null;
    const params = new URL(sender.url).searchParams;
    const id = params.get('asset');
    const slot = params.get('slot');
    const origin = params.get('parent');
    const attempt = params.get('attempt');
    const source = params.get('source') === 'library' ? 'library' : 'pad';
    const validId = source === 'library' ? !!globalThis.CatnapReviewVisuals && CatnapStageLayout.reviewId(id) : CatnapMediaLibrary.idOK(id);
    if (!validId || !SLOTS.has(slot) || !SUNO_ORIGINS.has(origin) || source === 'library' && slot === 'show-screen' ||
        (slot !== 'show-screen' && !CatnapMediaLibrary.idOK(attempt))) return null;
    return { id, slot, origin, attempt, source };
  }

  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if(message?.target==='catnap-review-visual-source'){
      const context=stageContext(sender);
      if(context?.source!=='library')return;
      (async()=>{
        const tab=await chrome.tabs.get(sender.tab.id);
        if(!await CatnapReviewVisuals.armed(tab))throw Error('Arm Media Library control for this Theatre first.');
        const media=await chrome.tabs.sendMessage(tab.id,{...context,target:'catnap-visual-stage-read'},{frameId:0});
        if(!media || !['image','video'].includes(media.kind))throw Error('Choose the item again from the Media Library.');
        const url=new URL('/api/library/file',CatnapStageLayout.reviewOrigin);
        url.searchParams.set('id',context.id);
        return {url:url.href,kind:media.kind,fit:media.fit};
      })().then(reply,error=>reply({error:error.message}));
      return true;
    }
    if (message?.target !== 'catnap-visual-stage-report' || !STATES.has(message.state) ||
        !Number.isSafeInteger(message.sequence) || message.sequence < 1) return;
    const context = stageContext(sender);
    if (!context || context.slot === 'show-screen') return;
    void CatnapCommunityStage.ask(sender.tab.id, {
      ...context, target: 'catnap-visual-stage-state', state: message.state, sequence: message.sequence,
      error: typeof message.error === 'string' ? message.error.slice(0, 180) : ''
    }, { frameId: 0 }).catch(() => {});
  });

  chrome.runtime.onConnect.addListener(port => {
    if (port.name !== CHANNEL) return;
    const sender = port.sender;
    const context = stageContext(sender);
    if (!context || context.source !== 'pad') return port.disconnect();
    const { id, slot, origin } = context;

    let file;
    let offset = 0;
    let reading = false;
    let closed = false;
    port.onDisconnect.addListener(() => { closed = true; });

    async function readNext(message) {
      if (closed || reading || !file || message?.next !== offset || offset >= file.size) return;
      reading = true;
      try {
        const bytes = await file.slice(offset, offset + CHUNK_SIZE).arrayBuffer();
        if (!closed) {
          offset += bytes.byteLength;
          port.postMessage({ offset, data: encode(bytes) });
        }
      } catch {
        if (!closed) port.postMessage({ error: 'The selected visual became unreadable. Try the pad again.' });
      } finally {
        reading = false;
      }
    }
    port.onMessage.addListener(readNext);

    void (async () => {
      try {
        const allowed = slot==='show-screen'
          ? SUNO.test(sender.tab.url||'')&&new URL(sender.tab.url).origin===origin
          : await CatnapCommunityStage.ask(sender.tab.id,
            { ...context, target: 'catnap-visual-stage-read' }, { frameId: 0 });
        if(allowed!==true)throw Error('Open the visual from the Media Board linked to this Theatre.');
        if(closed)return;
        const asset = await library.get(id);
        file = await CatnapMediaLibrary.readFile(asset);
        if (!closed) port.postMessage({ file: { type: file.type, size: file.size },
          fit: asset.fit, loop: asset.loop });
      } catch (error) {
        if (!closed) port.postMessage({ error: error.message || 'The saved visual could not be read.' });
      }
    })();
  });
})();
