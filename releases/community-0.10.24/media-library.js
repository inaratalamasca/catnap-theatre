/* Catnap visual library, version 0.10.24.
 * Pad settings, metadata and file copies stay in this extension profile.
 */
((scope,factory)=>{const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else scope.CatnapMediaLibrary=api;})(globalThis,()=>{
 'use strict';const SCRIPT_VERSION='0.10.24',DB='catnap-visual-library-v1',STORE='assets',MAX_FILE=512*1024*1024,MAX_TOTAL=2*1024*1024*1024,MAX_ITEMS=240;
 const TYPES=new Set(['image/png','image/jpeg','image/webp','image/gif','video/mp4','video/webm']);
 const idOK=v=>typeof v==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(v);
 const text=(v,max=80)=>String(v||'').replace(/[\u0000-\u001f\u007f]/g,' ').replace(/\s+/g,' ').trim().slice(0,max);
 const dimension = value => Number.isSafeInteger(value) && value > 0 ? value : 0;
 function tags(value) {
  const words = Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : [];
  const unique = new Map();
  for (const word of words) {
   if (typeof word !== 'string') continue;
   const keyword = text(word, 60);
   if (keyword && !unique.has(keyword.toLocaleLowerCase())) unique.set(keyword.toLocaleLowerCase(), keyword);
  }
  return [...unique.values()];
 }
 function metadata(value) {
  return {
   id: value.id,
   name: text(value.name) || 'Untitled visual',
   group: text(value.group, 50) || 'My visuals',
   tags: tags(value.tags),
   type: value.type,
   size: value.size,
   width: dimension(value.width),
   height: dimension(value.height),
   animated: value.animated === true,
   thumbnail: /^data:image\/(?:png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(value.thumbnail || '') &&
    value.thumbnail.length < 256000 ? value.thumbnail : '',
   loop: value.loop !== false,
   fit: value.fit === 'cover' ? 'cover' : 'contain',
   favorite: value.favorite === true,
   createdAt: value.createdAt,
   updatedAt: value.updatedAt
  };
 }
 function orientation(item) {
  if (!item.width || !item.height) return 'unknown';
  if (item.width === item.height) return 'square';
  return item.width > item.height ? 'landscape' : 'portrait';
 }
 function mediaKind(item) {
  if (item.type.startsWith('video/')) return 'video';
  return item.type === 'image/gif' || item.animated ? 'animated' : 'still';
 }
 function validateFile(file) {
  if (!file || !TYPES.has(file.type) || !Number.isSafeInteger(file.size) || file.size <= 0 || file.size > MAX_FILE) {
   throw Error('Choose a nonempty PNG, JPEG, WebP, GIF, MP4 or WebM, up to 512 MiB per file.');
  }
  return file;
 }
 function readFile(asset) {
  if (!asset) throw Error('Saved visual not found. Add it to the board again.');
  return validateFile(asset.blob);
 }
 function open(indexedDB){return new Promise((resolve,reject)=>{if(!indexedDB){reject(Error('Local media storage is unavailable in this browser.'));return;}const r=indexedDB.open(DB,1);r.onupgradeneeded=()=>{if(!r.result.objectStoreNames.contains(STORE))r.result.createObjectStore(STORE,{keyPath:'id'});};r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(Error('Cannot open the saved visual library.'));r.onblocked=()=>reject(Error('Close other visual library windows, then try again.'));});}
 function create(indexedDB=globalThis.indexedDB){
  async function tx(mode,work){const db=await open(indexedDB);return new Promise((resolve,reject)=>{const transaction=db.transaction(STORE,mode),store=transaction.objectStore(STORE);let result;transaction.oncomplete=()=>{db.close();resolve(result);};transaction.onabort=()=>{db.close();reject(Error(transaction.error?.name==='QuotaExceededError'?'Browser storage is full. Keep the original files and remove unused saved copies.':'Visual library operation failed; the original files were not changed.'));};transaction.onerror=()=>{};try{work(store,value=>{result=value;});}catch(error){transaction.abort();db.close();reject(error);}});}
  const list=()=>tx('readonly',(store,done)=>{const r=store.getAll();r.onsuccess=()=>done(r.result.map(metadata).sort((a,b)=>a.group.localeCompare(b.group)||a.name.localeCompare(b.name)));});
  const get=id=>{if(!idOK(id))return Promise.reject(Error('Invalid visual pad.'));return tx('readonly',(store,done)=>{const r=store.get(id);r.onsuccess=()=>done(r.result||null);});};
  async function add(file, options = {}) {
   validateFile(file);
   const now = Date.now();
   const record = {
    ...metadata({
     ...options, id: crypto.randomUUID(), type: file.type, size: file.size,
     name: options.name || file.name, createdAt: now, updatedAt: now
    }),
    blob: file
   };
   const saved = await tx('readwrite', (store, done) => {
    const request = store.getAll();
    request.onsuccess = () => {
     const copies = request.result;
     const bytes = copies.reduce((total, item) => total + item.size, 0);
     if (copies.length >= MAX_ITEMS || bytes + file.size > MAX_TOTAL) {
      done({error: 'Copy library limit reached. Remove unused copies to stay within 240 files and 2 GiB.'});
      return;
     }
     store.put(record);
     done(metadata(record));
    };
   });
   if (saved.error) throw Error(saved.error);
   return saved;
  }
  function update(id, patch) {
   if (!idOK(id)) return Promise.reject(Error('Invalid visual pad.'));
   return tx('readwrite', (store, done) => {
    const request = store.get(id);
    request.onsuccess = () => {
     const old = request.result;
     if (!old) {
      done(null);
      return;
     }
     const next = {...old, ...metadata({
      ...old,
      name: patch.name ?? old.name,
      group: patch.group ?? old.group,
      tags: patch.tags ?? old.tags,
      width: patch.width ?? old.width,
      height: patch.height ?? old.height,
      animated: patch.animated ?? old.animated,
      fit: patch.fit ?? old.fit,
      loop: patch.loop ?? old.loop,
      favorite: patch.favorite ?? old.favorite,
      updatedAt: Date.now()
     })};
     store.put(next);
     done(metadata(next));
    };
   });
  }
  const remove=id=>{if(!idOK(id))return Promise.reject(Error('Invalid visual pad.'));return tx('readwrite',(store,done)=>{store.delete(id);done(true);});};
  return {list,get,add,update,remove};
 }
 return {SCRIPT_VERSION,MAX_FILE,MAX_TOTAL,MAX_ITEMS,TYPES,idOK,text,metadata,orientation,mediaKind,validateFile,readFile,create};
});
