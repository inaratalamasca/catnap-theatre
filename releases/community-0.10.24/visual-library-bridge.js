/* Catnap visual library bridge, version 0.10.24.
 * Read a selected local file in the extension's top-level storage partition.
 * Only an embedded Catnap player receives the file, over a private runtime port.
 */
(() => {
  'use strict';
  const CHANNEL = 'catnap-visual-library-file';
  const STAGE = chrome.runtime.getURL('media-stage.html');
  const SLOTS = new Set(['playlist', 'artwork', 'lyrics']);
  const CHUNK_SIZE = 1024 * 1024;
  const SUNO_ORIGINS = new Set(['https://suno.com', 'https://www.suno.com']);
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

  chrome.runtime.onConnect.addListener(port => {
    if (port.name !== CHANNEL) return;
    const sender = port.sender;
    if (sender?.id !== chrome.runtime.id || !Number.isInteger(sender.tab?.id) ||
        !(sender.frameId > 0) ||
        !sender.url?.startsWith(STAGE + '?')) return;
    const params = new URL(sender.url).searchParams;
    const id = params.get('asset');
    const slot = params.get('slot');
    const origin = params.get('parent');
    if (!CatnapMediaLibrary.idOK(id) || !SLOTS.has(slot) || !SUNO_ORIGINS.has(origin)) return;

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
        // Community has no tabs permission. Ask its Suno content script to confirm the active pad.
        const allowed = await chrome.tabs.sendMessage(sender.tab.id, {
          target: 'catnap-visual-stage-read', id, slot, origin
        }, { frameId: 0 });
        if (allowed !== true) throw Error('Select the saved pad from the Media Board first.');
        if (closed) return;
        const asset = await library.get(id);
        file = CatnapMediaLibrary.readFile(asset);
        if (!closed) port.postMessage({ file: { type: file.type, size: file.size },
          fit: asset.fit, loop: asset.loop });
      } catch (error) {
        if (!closed) port.postMessage({ error: error.message || 'The saved visual could not be read.' });
      }
    })();
  });
})();
