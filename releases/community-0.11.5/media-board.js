/* Catnap media board, version 0.10.36.
 * Local copies, read-only file links, muted visual stages and deck assignments.
 */
(()=>{'use strict';const SCRIPT_VERSION='0.10.36',L=CatnapMediaLibrary,library=L.create(),control=new URLSearchParams(location.search).get('control'),$=id=>document.getElementById(id);
 const STAGES=CatnapStageLayout.names;
 const canLink=typeof L.pathOK==='function';
 const SHORTCUTS=Array.from({length:8},(_,index)=>'catnap-pad-'+(index+1));
 const fold = value => value.normalize('NFKD').toLocaleLowerCase().replace(/\p{M}/gu, '')
   .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
 const measured = new Set();
 let measuring = false;
 let items=[],group='*',editing=null,choosing=null,busy=false,current=null,refreshing=false,revision=0,lastSlot='artwork';
 const toggleMap=CatnapStageMap.mount($('stage-map'),toggleStage,{toggle:true});
 const chooseMap=CatnapStageMap.mount($('choose-map'),takePad);
 for(const [slot,label] of Object.entries(STAGES)) $('edit-shortcut-stage').add(new Option(label,slot));
 const status=(text,error=false)=>{$('status').textContent=text;$('status').classList.toggle('error',error);};
 const size=n=>n>=1024*1024?(n/1024/1024).toFixed(1)+' MiB':Math.ceil(n/1024)+' KiB';
 async function send(action,extra={}){const reply=await chrome.runtime.sendMessage({target:'presentation-worker',control,action,...extra});if(!reply||reply.error)throw Error(reply?.error||'Reopen the board from the linked Presentation controls.');return reply;}
 async function action(fn){
   if(busy)return;
   busy=true;revision++;paintControls();
   try{await fn();}
   catch(error){
     status(error.message||'Visual action failed.',true);
     if($('choose-stage').open){$('choose-error').textContent=error.message||'Visual action failed.';$('choose-error').hidden=false;}
   }
   finally{busy=false;paintControls();}
 }
 function paintControls(){
   const active=current?.visualStages?.slots||{};
   if(!busy&&current){
     $('layout').value=current.settings.layout;
     $('hideTrackCredits').checked=current.settings.hideTrackCredits===true;
   }
   $('layout').disabled=$('hideTrackCredits').disabled=busy||!current;$('add').disabled=busy;
   $('focus-theatre').disabled=busy||!current;
   if($('link'))$('link').disabled = busy || typeof window.showOpenFilePicker !== 'function';
   if($('link-catalog'))$('link-catalog').disabled = busy || typeof window.showDirectoryPicker !== 'function';
   toggleMap.paint(current?.visualStages,busy||!current?.open);
   chooseMap.paint(current?.visualStages,busy||!current?.open);
   $('stage-wipe').disabled=$('stage-reset').disabled=busy||!current?.open;
   $('clear-all').disabled=busy||!Object.keys(active).length;
   const armed=current?.shortcutsArmed===true;
   $('arm-shortcuts').disabled=busy||!current?.open;
   $('arm-shortcuts').textContent=armed?'Disarm shortcuts':'Arm for this Theatre';
   $('arm-shortcuts').setAttribute('aria-pressed',String(armed));
   const enabledText=armed?'Armed for this Theatre.'+(current.shortcutResult?' '+current.shortcutResult:''):'Shortcuts are off for this Theatre.';
   if($('shortcut-state').textContent!==enabledText)$('shortcut-state').textContent=enabledText;
   if($('review-controls')){
     $('review-controls').hidden=!current?.reviewAvailable;
     $('review-arm').disabled=busy||!current?.open;
     const reviewArmed=current?.reviewArmed===true;
     $('review-arm').textContent=reviewArmed?'Disarm Media Library':'Arm Media Library';
     $('review-arm').setAttribute('aria-pressed',String(reviewArmed));
     $('review-state').textContent=reviewArmed?'Media Library is armed for this Theatre.':'Media Library control is off.';
   }
   for(const card of $('pads').children){
     const pad=card.querySelector('.pad');
     pad.title='Choose a stage for '+pad.querySelector('.pad-name').textContent;
     pad.disabled=busy||!current?.open;
     card.dataset.active=String(Object.values(active).some(visual=>visual.id===card.dataset.id&&visual.state!=='off'));
   }
 }
 function showState(state){
   current=state;
   $('source').textContent='Linked Theatre · '+(state.sourceTitle||'Suno')+(state.sourceTabNumber?' · tab '+state.sourceTabNumber:'');
   paintControls();
 }
 function toggleStage(slot){
   return action(async()=>{
     const enabled=!current?.visualStages?.available?.includes(slot);
     showState(await send('stage-enable',{slot,enabled}));
     status(STAGES[slot]+(enabled?' enabled.':' turned off.'));
   });
 }
 function chooseStage(item){
   choosing=item;
   $('choose-pad-name').textContent=item.name;
   $('choose-error').hidden=true;
   chooseMap.paint(current?.visualStages,!current?.open);
   $('choose-stage').showModal();
   chooseMap.focus(lastSlot);
 }
 function takePad(slot){
   const item=choosing;
   if(!item)return;
   return action(async()=>{
     $('choose-error').hidden=true;
     if(item.linked)await L.readFile(await library.get(item.id),true);
     showState(await send('stage-show',{slot,id:item.id,name:item.name,scale:Number($('full-size').value),wipe:$('pad-wipe').checked}));
     lastSlot=slot;
     $('choose-stage').close();
     status('Opening '+item.name+' on '+STAGES[slot]+'…');
   });
 }
 async function refresh(){if(refreshing||busy)return;refreshing=true;try{const before=revision,state=await send('state');if(before===revision&&!busy)showState(state);}catch(error){status(error.message,true);}finally{refreshing=false;}}
 function render(){
  const old=group,groups=[...new Set(items.map(v=>v.group))].sort((a,b)=>a.localeCompare(b));if(!['*','favorites',...groups.map(v=>'group:'+v)].includes(old))group='*';
  const groupScroll = $('groups').scrollLeft;
  $('groups').replaceChildren();for(const [id,name]of [['*','All visuals'],['favorites','★ Favorites'],...groups.map(v=>['group:'+v,v])]){const b=document.createElement('button');b.type='button';b.textContent=name;b.setAttribute('aria-pressed',String(group===id));b.onclick=()=>{group=id;if(id!=='*'&&id!=='favorites')$('import-group').value=id.slice(6);render();};$('groups').append(b);}
  $('groups').scrollLeft = groupScroll;
  const terms = fold($('search').value).split(' ').filter(Boolean);
  const orientation = $('orientation-filter').value;
  const media = $('media-filter').value;
  const visible = items.filter(item => {
    if (group !== '*' && !(group === 'favorites' && item.favorite) && group !== 'group:' + item.group) return false;
    if (orientation !== 'all' && orientation !== L.orientation(item)) return false;
    if (media !== 'all' && media !== L.mediaKind(item)) return false;
    const searchable = fold([item.name, item.group, ...item.tags].join(' '));
    return terms.every(term => searchable.includes(term));
  });
  if($('sort').value==='newest')visible.sort((a,b)=>(Number(b.createdAt)||0)-(Number(a.createdAt)||0)||a.name.localeCompare(b.name));
  const copies = items.filter(item => !item.linked);
  const copiedBytes = copies.reduce((total, item) => total + item.size, 0);
  $('library-info').textContent = items.length + ' saved visuals · ' + size(copiedBytes) +
    (canLink?' of 2 GiB copied · ' + (items.length - copies.length) + ' linked':' of 2 GiB · local copies') +
    (visible.length === items.length ? '' : ' · ' + visible.length + ' shown');
  $('pads').replaceChildren();
  $('empty').hidden = visible.length > 0;
  $('empty').textContent = items.length ? 'No visuals match these filters.' : 'Add images or muted videos to make reusable pads.';
  for(const item of visible){const card=document.createElement('article');card.className='pad-card';card.dataset.id=item.id;const pad=document.createElement('button');pad.type='button';pad.className='pad';const art=document.createElement('span');art.className='pad-art';if(item.thumbnail){const img=document.createElement('img');img.src=item.thumbnail;img.alt='';img.loading='lazy';img.decoding='async';art.append(img);}else art.textContent=item.type.startsWith('video/')?'▶':item.type==='image/gif'?'GIF':'◇';const label=document.createElement('span');label.className='pad-name';label.textContent=(item.favorite?'★ ':'')+item.name;pad.append(art,label);pad.onclick=()=>{
    chooseStage(item);
  };const meta=document.createElement('div');meta.className='pad-meta';const caption=document.createElement('span');caption.textContent=(item.type.startsWith('video/')?(item.loop?'LOOP':'VIDEO'):item.type==='image/gif'?'GIF':'IMAGE')+' · '+size(item.size)+(item.linked?' · Linked':'');const edit=document.createElement('button');edit.type='button';edit.textContent='Edit';edit.setAttribute('aria-label','Edit '+item.name);edit.onclick=()=>action(()=>openPadEditor(item));meta.append(caption,edit);card.append(pad,meta);
    if (item.tags.length) {
      const tags = document.createElement('p');
      tags.className = 'pad-tags';
      tags.textContent = item.tags.join(' · ');
      tags.title = tags.textContent;
      card.append(tags);
    }
    $('pads').append(card);
  }
  paintControls();
 }
 async function reload(){items=await library.list();render();}
 async function openPadEditor(item){
   const assigned=await chrome.storage.local.get(SHORTCUTS);
   const select=$('edit-shortcut');
   select.replaceChildren(new Option('None',''),...SHORTCUTS.map((command,index)=>{
     const taken=assigned[command];
     return new Option('Pad '+(index+1)+(taken&&taken.id!==item.id?' · replace '+taken.name:''),command);
   }));
   select.value=SHORTCUTS.find(command=>assigned[command]?.id===item.id)||'';
   const assignedStage=assigned[select.value]?.stage;
   $('edit-shortcut-stage').value=Object.hasOwn(STAGES,assignedStage)?assignedStage:lastSlot;
   $('edit-shortcut-stage').disabled=!select.value;
   editing=item.id;
   $('edit-name').value=item.name;
   $('edit-group').value=item.group;
   $('edit-tags').value=item.tags.join(', ');
   $('edit-fit').value=item.fit;
   $('edit-loop').checked=item.loop;
   $('edit-loop').disabled=!item.type.startsWith('video/');
   $('edit-favorite').checked=item.favorite;
   $('edit').showModal();
 }
 async function savePadShortcut(id, command='', pad=null){
   const assigned=await chrome.storage.local.get(SHORTCUTS);
   const changes=Object.fromEntries(SHORTCUTS.filter(key=>assigned[key]?.id===id&&key!==command).map(key=>[key,null]));
   if(SHORTCUTS.includes(command))changes[command]=pad;
   if(Object.keys(changes).length)await chrome.storage.local.set(changes);
 }
 async function inspectMedia(file, withThumbnail = true) {
  const video = file.type.startsWith('video/');
  let animated = file.type === 'image/gif';
  if (file.type === 'image/webp') {
   const header = new Uint8Array(await file.slice(0, 21).arrayBuffer());
   animated = String.fromCharCode(...header.slice(12, 16)) === 'VP8X' && (header[20] & 2) !== 0;
  }
  const url = URL.createObjectURL(file);
  const media = document.createElement(video ? 'video' : 'img');
  return new Promise(resolve => {
   let finished = false;
   const finish = (withPreview = false) => {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    const width = video ? media.videoWidth : media.naturalWidth;
    const height = video ? media.videoHeight : media.naturalHeight;
    let thumbnail = '';
    if (withPreview && width && height) {
     try {
      const canvas = document.createElement('canvas');
      canvas.width = 192;
      canvas.height = 120;
      const ctx = canvas.getContext('2d');
      const ratio = Math.min(canvas.width / width, canvas.height / height);
      ctx.fillStyle = '#110e18';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(media, (canvas.width - width * ratio) / 2, (canvas.height - height * ratio) / 2,
        width * ratio, height * ratio);
      thumbnail = canvas.toDataURL('image/webp', .75);
     } catch { /* Keep the dimensions if a preview cannot be rendered. */ }
    }
    if (video) {
     media.pause();
     media.removeAttribute('src');
     media.load();
    }
    URL.revokeObjectURL(url);
    resolve({width, height, thumbnail, animated});
   };
   const timer = setTimeout(() => finish(), 6000);
   media.onerror = () => finish();
   if (video) {
    media.muted = true;
    media.defaultMuted = true;
    media.volume = 0;
    media.playsInline = true;
    media.preload = withThumbnail ? 'auto' : 'metadata';
    if (withThumbnail) media.onloadeddata = () => finish(true);
    else media.onloadedmetadata = () => finish();
   } else {
    media.onload = () => finish(withThumbnail);
   }
   media.src = url;
  });
 }
 async function measurePads() {
  if (measuring || busy) return;
  const byOrientation = $('orientation-filter').value !== 'all';
  const checkWebP = ['still', 'animated'].includes($('media-filter').value);
  const pending = items.filter(item => !measured.has(item.id) && L.orientation(item) === 'unknown' &&
   (byOrientation || (checkWebP && item.type === 'image/webp')));
  if (!pending.length) return;
  measuring = true;
  const progress = $('measurement-status');
  progress.hidden = false;
  try {
   for (const [index, item] of pending.entries()) {
    if (busy) break;
    progress.textContent = 'Measuring visuals ' + (index + 1) + ' of ' + pending.length + '…';
    measured.add(item.id);
    try {
     const file = await L.readFile(await library.get(item.id));
     const {width, height, animated} = await inspectMedia(file, false);
     if (!width || !height) continue;
     await library.update(item.id, {width, height, animated});
     const visibleItem = items.find(candidate => candidate.id === item.id);
     if (visibleItem) Object.assign(visibleItem, {width, height, animated});
    } catch { /* A linked file may need its read permission renewed first. */ }
   }
  } finally {
   progress.hidden = true;
   measuring = false;
   if (!busy) render();
  }
 }
 $('add').onclick=()=>$('files').click();$('files').onchange=event=>action(async()=>{const files=[...event.target.files];event.target.value='';let added=0;for(const file of files){L.validateFile(file);status('Saving '+file.name+' ('+(added+1)+' of '+files.length+')…');await library.add(file,{name:file.name.replace(/\.[a-z0-9]{1,6}$/i,''),group:$('import-group').value,...await inspectMedia(file)});added++;await reload();}status(added+' visual'+(added===1?'':'s')+' saved locally. Tap a pad to show it.');});
 $('search').oninput=render;
 $('sort').onchange=render;
 for (const id of ['orientation-filter', 'media-filter']) {
   $(id).onchange = () => {
     render();
     void measurePads();
   };
 }
 function saveSetting(name,value){
   return action(async()=>{
     if(!current)throw Error('Theatre is not connected.');
     showState(await send('set-settings',{settings:{...current.settings,[name]:value}}));
     status('Theatre layout updated.');
   });
 }
 $('layout').onchange=()=>saveSetting('layout',$('layout').value);
 $('hideTrackCredits').onchange=()=>saveSetting('hideTrackCredits',$('hideTrackCredits').checked);
 $('cancel-stage').onclick=()=>$('choose-stage').close();
 $('choose-stage').addEventListener('close',()=>{choosing=null;});
 $('stage-wipe').onclick=()=>action(async()=>{showState(await send('stage-wipe'));status('Wipe triggered.');});
 $('stage-reset').onclick=()=>action(async()=>{showState(await send('stage-reset',{wipe:true}));status('Visual stages reset.');});
 $('focus-theatre').onclick=()=>action(()=>send('focus-theatre'));
 $('clear-all').onclick=()=>action(async()=>{showState(await send('stage-clear-all'));status('All stages cleared.');});
 $('arm-shortcuts').onclick=()=>action(async()=>{
   const result=await send('shortcut-arm',{enabled:!current.shortcutsArmed});
   showState({...current,shortcutsArmed:result.armed,shortcutResult:''});
 });
 if($('review-arm'))$('review-arm').onclick=()=>action(async()=>{
   const result=await send('review-arm',{enabled:!current.reviewArmed});
   showState({...current,reviewArmed:result.armed});
   status(result.armed?'Media Library armed for this Theatre.':'Media Library disarmed.');
 });
 $('browser-shortcuts').onclick=()=>action(()=>chrome.tabs.create({url:'chrome://extensions/shortcuts'}));
 $('edit-shortcut').onchange=()=>{$('edit-shortcut-stage').disabled=!$('edit-shortcut').value;};
 $('cancel-edit').onclick=()=>$('edit').close();
 $('edit-form').onsubmit=event=>{
   event.preventDefault();
   void action(async()=>{
     const pad=await library.update(editing,{name:$('edit-name').value,group:$('edit-group').value,tags:$('edit-tags').value,fit:$('edit-fit').value,loop:$('edit-loop').checked,favorite:$('edit-favorite').checked});
     if(!pad)throw Error('This pad was removed from the board.');
     await savePadShortcut(editing,$('edit-shortcut').value,{id:editing,name:pad.name,stage:$('edit-shortcut-stage').value});
     $('edit').close();
     await reload();
     status('Visual pad saved. Replay it to apply new fit/loop settings.');
   });
 };
 $('delete').onclick=()=>{if(!confirm('Remove this pad from the board? Your original file stays on its drive.'))return;void action(async()=>{await library.remove(editing);await savePadShortcut(editing);$('edit').close();await reload();status('Pad removed from the board.');});};
 addEventListener('focus',()=>{if(!busy)void reload().catch(e=>status(e.message,true));});
 const manifest=chrome.runtime.getManifest?.();
 $('build-label').textContent='CATNAP THEATRE · '+(canLink?'HOST ':'COMMUNITY ')+(manifest?.version||SCRIPT_VERSION);
 void reload().catch(e=>status(e.message,true));void refresh();setInterval(refresh,1500);
})();
