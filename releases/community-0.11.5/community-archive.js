/* Catnap Community 0.10.38. Save one opaque edit receipt per public show. */
(() => {
  'use strict';
  const SITE = 'https://catnapradio.com';
  const BASE = SITE + '/shows/manage/community/';
  const PAGE = /^https:\/\/catnapradio\.com\/shows\/community-[a-z0-9-]+\/$/;
  const store = globalThis.CatnapArchiveStore;
  const core = globalThis.CatnapCommunityQueue;
  const storageKey = id => 'community:' + id;

  const createKey = () => 'cnq_' + btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

  async function settings(id) {
    return await store.get(storageKey(id)) || {key:createKey(), revision:0, art:{}, artRevision:0, savedArt:0, lastWrite:0};
  }

  let activities=Promise.resolve();
  function serial(operation) {
    const task=activities.then(operation);
    activities=task.catch(()=>{});
    return task;
  }

  async function saveArt(id, art) {
    const state = await settings(id);
    state.art = {...state.art, ...art};
    if (Object.hasOwn(art,'cover')) state.customCover=true;
    ++state.artRevision;
    await store.set(storageKey(id), state);
  }

  async function publish(show) {
    const state = await settings(show.id);
    if (state.ended) return {url:state.url, revision:state.revision, status:'archived'};
    if (show.coverAuto && show.playlistId && !state.customCover && Date.now()-(state.coverChecked||0)>600000) {
      state.coverChecked = Date.now();
      const cover = await globalThis.CatnapArchiveArtwork.fromSuno(show.playlistId);
      if (cover && cover!==state.art.cover) {state.art.cover = cover; ++state.artRevision;}
    }
    const snapshot = core.archive(show);
    const signature = JSON.stringify(snapshot);
    if (!state.pending && signature === state.signature && state.savedArt === state.artRevision && Date.now() - state.lastWrite < 55000) {
      return {url:state.url || '',revision:state.revision,status:state.ended?'archived':'live'};
    }
    if (!state.pending) state.pending = {
      body:{...snapshot, revision:state.revision, writeId:crypto.randomUUID(),
        ...(state.artRevision !== state.savedArt ? {artwork:state.art} : {})},
      signature, artRevision:state.artRevision
    };
    await store.set(storageKey(show.id), state);
    const response = await fetch(BASE + show.id, {
      method:'PUT', headers:{Authorization:'Bearer ' + state.key,'Content-Type':'application/json'},
      body:JSON.stringify(state.pending.body), credentials:'omit', redirect:'error', cache:'no-store',
      signal:AbortSignal.timeout(10000),
    });
    if (!response.ok) throw Error('Show page update will retry (HTTP ' + response.status + ').');
    const receipt = await response.json();
    if (!PAGE.test(receipt.url) || receipt.revision !== state.revision + 1) throw Error('The show page receipt could not be verified.');
    state.url = receipt.url;
    state.revision = receipt.revision;
    state.ended = receipt.ended === true;
    state.signature = state.pending.signature;
    state.savedArt = state.pending.artRevision;
    state.lastWrite = Date.now();
    state.pending = null;
    await store.set(storageKey(show.id), state);
    return {url:state.url,revision:state.revision,status:state.ended?'archived':'live',
      needsUpdate:signature !== state.signature || state.artRevision !== state.savedArt};
  }

  globalThis.CatnapCommunityArchive = {publish:show=>serial(()=>publish(show)),saveArt:(id,art)=>serial(()=>saveArt(id,art))};
})();
