/* Catnap Host 0.10.22. Encode archive artwork and import the public Suno playlist cover. */
(() => {
  'use strict';
  const MAX_INPUT_BYTES = 25 * 1024 * 1024;
  const MAX_UPLOAD_BYTES = 600_000;
  const IMAGE_TYPE = /^image\/(png|jpe?g|webp|gif)$/i;
  const PLAYLIST_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
  const SUNO_ORIGIN = 'https://suno.com';
  const SUNO_IMAGE = /^https:\/\/cdn[12]?\.suno\.ai\//;

  async function encode(file) {
    if (file.size > MAX_INPUT_BYTES || !IMAGE_TYPE.test(file.type))
      throw Error('Choose a JPG, PNG, WebP or GIF under 25 MB.');
    const bitmap = await createImageBitmap(file);
    const canvas = new OffscreenCanvas(1, 1);
    try {
      const ctx = canvas.getContext('2d');
      for (const limit of [1600, 1050, 720]) {
        const scale = Math.min(1, limit / Math.max(bitmap.width, bitmap.height));
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        const webp = await canvas.convertToBlob({type: 'image/webp', quality: .83});
        if (webp.type === 'image/webp' && webp.size <= MAX_UPLOAD_BYTES) {
          const bytes = new Uint8Array(await webp.arrayBuffer());
          let binary = '';
          for (let offset = 0; offset < bytes.length; offset += 0x8000)
            binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
          return btoa(binary);
        }
      }
    } finally {
      bitmap.close();
    }
    throw Error('This image could not be resized for the archive.');
  }

  function fetchPublic(url) {
    return fetch(url, {credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(4500)});
  }

  async function fromSuno(playlistId) {
    try {
      if (!PLAYLIST_ID.test(playlistId) || !await chrome.permissions.contains({origins: [SUNO_ORIGIN+'/*']}))
        return undefined;
      const page = await fetchPublic(SUNO_ORIGIN+'/playlist/'+playlistId);
      if (!page.ok || !page.headers.get('Content-Type')?.includes('text/html')) return undefined;
      const html = await CatnapQueueMediaResolver.readHTML(page);
      const cover = CatnapQueueSources.publicArtwork(CatnapQueueMediaResolver.property(html, 'og:image'), 'suno');
      if (!SUNO_IMAGE.test(cover)) return undefined;
      const image = await fetchPublic(cover);
      if (!image.ok || !IMAGE_TYPE.test(image.headers.get('Content-Type') || '') ||
          Number(image.headers.get('Content-Length')) > MAX_INPUT_BYTES) return undefined;
      return await encode(await image.blob());
    } catch {
      // Artwork retrieval is optional. A failed lookup must still publish the show.
      return undefined;
    }
  }

  globalThis.CatnapArchiveArtwork = {encode, fromSuno};
})();
