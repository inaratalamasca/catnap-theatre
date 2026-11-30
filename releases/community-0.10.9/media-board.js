/* Catnap media board, version 0.9.7.
 * Durable local library and one-click muted stages. No music or Radio commands.
 */
(()=>{'use strict';const SCRIPT_VERSION='0.9.7',L=CatnapMediaLibrary,library=L.create(),control=new URLSearchParams(location.search).get('control'),$=id=>document.getElementById(id);
 const STAGES={playlist:'Playlist',artwork:'Artwork',lyrics:'Lyrics'};
 let items=[],group='*',editing=null,busy=false,current=null,refreshing=false,revision=0,destination='artwork';
 const stageName=slot=>slot==='lyrics'&&current?.settings.layout==='art-showcase'?'Side visual':STAGES[slot];
 const status=(text,error=false)=>{$('status').textContent=text;$('status').classList.toggle('error',error);};
 const size=n=>n>=1024*1024?(n/1024/1024).toFixed(1)+' MiB':Math.ceil(n/1024)+' KiB';
 async function send(action,extra={}){const reply=await chrome.runtime.sendMessage({target:'presentation-worker',control,action,...extra});if(!reply||reply.error)throw Error(reply?.error||'Reopen the board from the linked Presentation controls.');return reply;}
 async function action(fn){
   if(busy)return;
   busy=true;revision++;paintControls();
   try{await fn();}
   catch(error){status(error.message||'Visual action failed.',true);}
   finally{busy=false;paintControls();}
 }
 function paintControls(){
   const available=current?.visualStages?.available||[],active=current?.visualStages?.slots||{};
   if(!busy&&current){
     $('layout').value=current.settings.layout;
     $('hideTrackCredits').checked=current.settings.hideTrackCredits===true;
   }
   $('layout').disabled=$('hideTrackCredits').disabled=busy||!current;$('add').disabled=busy;
   for(const slot of Object.keys(STAGES)){
     const enabled=available.includes(slot),visual=active[slot],pick=$('target-'+slot);
     pick.disabled=busy||!enabled;
     pick.textContent=stageName(slot);
     pick.setAttribute('aria-pressed',String(enabled&&slot===destination));
     $(slot+'-state').textContent=visual?visual.name+' · '+visual.state+(visual.error?' · '+visual.error:''):enabled?'Empty':'Stage off';
     const clear=$('clear-'+slot);clear.disabled=busy||!visual;
     clear.setAttribute('aria-label','Clear '+stageName(slot).toLowerCase()+' stage');
   }
   $('clear-all').disabled=busy||!Object.keys(active).length;
   for(const card of $('pads').children){
     const pad=card.querySelector('.pad');
     pad.title='Show '+pad.querySelector('.pad-name').textContent+' on '+stageName(destination);
     pad.disabled=busy||!available.includes(destination);
     card.dataset.active=String(Object.values(active).some(visual=>visual.id===card.dataset.id));
   }
 }
 function showState(state){
   const layout=state.settings.layout,changed=layout!==current?.settings.layout;
   const allowed=state.visualStages?.available||[];
   if(changed&&layout==='playlist-stage')destination='playlist';
   if(changed&&['lyrics-stage','art-showcase'].includes(layout))destination='lyrics';
   if(!allowed.includes(destination))destination=allowed.includes('artwork')?'artwork':allowed[0]||'artwork';
   current=state;
   $('source').textContent='Linked Theatre · '+(state.sourceTitle||'Suno');
   paintControls();
 }
 async function refresh(){if(refreshing||busy)return;refreshing=true;try{const before=revision,state=await send('state');if(before===revision&&!busy)showState(state);}catch(error){status(error.message,true);}finally{refreshing=false;}}
 function render(){
  const old=group,groups=[...new Set(items.map(v=>v.group))].sort((a,b)=>a.localeCompare(b));if(!['*','favorites',...groups.map(v=>'group:'+v)].includes(old))group='*';
  $('groups').replaceChildren();for(const [id,name]of [['*','All visuals'],['favorites','★ Favorites'],...groups.map(v=>['group:'+v,v])]){const b=document.createElement('button');b.type='button';b.textContent=name;b.setAttribute('aria-pressed',String(group===id));b.onclick=()=>{group=id;if(id!=='*'&&id!=='favorites')$('import-group').value=id.slice(6);render();};$('groups').append(b);}
  const search=$('search').value.trim().toLocaleLowerCase(),visible=items.filter(v=>(group==='*'||group==='favorites'&&v.favorite||'group:'+v.group===group)&&(!search||v.name.toLocaleLowerCase().includes(search)||v.group.toLocaleLowerCase().includes(search)));
  $('library-info').textContent=items.length+' saved visuals · '+size(items.reduce((n,v)=>n+v.size,0))+' of 2 GiB · local copies';$('pads').replaceChildren();$('empty').hidden=!!visible.length;
  for(const item of visible){const card=document.createElement('article');card.className='pad-card';card.dataset.id=item.id;const pad=document.createElement('button');pad.type='button';pad.className='pad';const art=document.createElement('span');art.className='pad-art';if(item.thumbnail){const img=document.createElement('img');img.src=item.thumbnail;img.alt='';art.append(img);}else art.textContent=item.type.startsWith('video/')?'▶':item.type==='image/gif'?'GIF':'◇';const label=document.createElement('span');label.className='pad-name';label.textContent=(item.favorite?'★ ':'')+item.name;pad.append(art,label);pad.onclick=()=>{
    const slot=destination;
    return action(async()=>{
      status('Loading '+item.name+' on '+stageName(slot)+'…');
      showState(await send('stage-show',{slot,id:item.id,name:item.name}));
      status(item.name+' loaded on '+stageName(slot)+'.');
    });
  };const meta=document.createElement('div');meta.className='pad-meta';const caption=document.createElement('span');caption.textContent=(item.type.startsWith('video/')?(item.loop?'LOOP':'VIDEO'):item.type==='image/gif'?'GIF':'IMAGE')+' · '+size(item.size);const edit=document.createElement('button');edit.type='button';edit.textContent='Edit';edit.setAttribute('aria-label','Edit '+item.name);edit.onclick=()=>{editing=item.id;$('edit-name').value=item.name;$('edit-group').value=item.group;$('edit-fit').value=item.fit;$('edit-loop').checked=item.loop;$('edit-loop').disabled=!item.type.startsWith('video/');$('edit-favorite').checked=item.favorite;$('edit').showModal();};meta.append(caption,edit);card.append(pad,meta);$('pads').append(card);}
  paintControls();
 }
 async function reload(){items=await library.list();render();}
 async function thumbnail(file){return new Promise(resolve=>{const url=URL.createObjectURL(file),video=file.type.startsWith('video/'),media=document.createElement(video?'video':'img');let done=false;const finish=value=>{if(done)return;done=true;clearTimeout(timer);if(video){media.pause();media.removeAttribute('src');media.load();}URL.revokeObjectURL(url);resolve(value);};const timer=setTimeout(()=>finish(''),6000);const paint=()=>{try{const c=document.createElement('canvas');c.width=192;c.height=120;const ctx=c.getContext('2d'),w=video?media.videoWidth:media.naturalWidth,h=video?media.videoHeight:media.naturalHeight;if(!w||!h){finish('');return;}const ratio=Math.min(c.width/w,c.height/h);ctx.fillStyle='#110e18';ctx.fillRect(0,0,c.width,c.height);ctx.drawImage(media,(c.width-w*ratio)/2,(c.height-h*ratio)/2,w*ratio,h*ratio);finish(c.toDataURL('image/webp',.75));}catch{finish('');}};media.onerror=()=>finish('');if(video){media.muted=true;media.defaultMuted=true;media.volume=0;media.playsInline=true;media.preload='auto';media.onloadeddata=paint;}else media.onload=paint;media.src=url;});}
 $('add').onclick=()=>$('files').click();$('files').onchange=event=>action(async()=>{const files=[...event.target.files];event.target.value='';let added=0;for(const file of files){L.validateFile(file);status('Saving '+file.name+' ('+(added+1)+' of '+files.length+')…');await library.add(file,{name:file.name.replace(/\.[a-z0-9]{1,6}$/i,''),group:$('import-group').value,thumbnail:await thumbnail(file)});added++;await reload();}status(added+' visual'+(added===1?'':'s')+' saved locally. Tap a pad to show it.');});
 $('search').oninput=render;
 function saveSetting(name,value){
   return action(async()=>{
     if(!current)throw Error('Theatre is not connected.');
     showState(await send('set-settings',{settings:{...current.settings,[name]:value}}));
     status('Theatre layout updated.');
   });
 }
 $('layout').onchange=()=>saveSetting('layout',$('layout').value);
 $('hideTrackCredits').onchange=()=>saveSetting('hideTrackCredits',$('hideTrackCredits').checked);
 for(const slot of Object.keys(STAGES)){
   $('target-'+slot).onclick=()=>{destination=slot;paintControls();};
   $('clear-'+slot).onclick=()=>action(async()=>{showState(await send('stage-clear',{slot}));status(stageName(slot)+' cleared.');});
 }
 $('clear-all').onclick=()=>action(async()=>{showState(await send('stage-clear-all'));status('All stages cleared.');});
 $('cancel-edit').onclick=()=>$('edit').close();$('edit-form').onsubmit=event=>{event.preventDefault();void action(async()=>{await library.update(editing,{name:$('edit-name').value,group:$('edit-group').value,fit:$('edit-fit').value,loop:$('edit-loop').checked,favorite:$('edit-favorite').checked});$('edit').close();await reload();status('Visual pad saved. Replay it to apply new fit/loop settings.');});};
 $('delete').onclick=()=>{if(!confirm('Remove this saved copy from the board? Your original file is kept. Any currently showing copy continues until cleared.'))return;void action(async()=>{await library.remove(editing);$('edit').close();await reload();status('Saved copy removed. Your original file was not changed.');});};
 addEventListener('focus',()=>{if(!busy)void reload().catch(e=>status(e.message,true));});
 $('build-label').textContent='CATNAP THEATRE · DEVELOPMENT '+(chrome.runtime.getManifest?.()?.version||SCRIPT_VERSION);
 void reload().catch(e=>status(e.message,true));void refresh();setInterval(refresh,1500);
})();
