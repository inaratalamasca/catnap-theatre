/* Catnap independent visual stages, version 0.10.24.
 * Presentation-only sibling grid cells. Never reparents lyrics/queue children,
 * touches native audio, or binds its media lifetime to the control window.
 * Quick corner visuals share the active lower stage's grid cell. The Media
 * Board frame stays concealed until it confirms an image or video loaded.
 * Artwork is a separate stage that keeps the underlying song art mounted.
 */
(()=>{'use strict';const SCRIPT_VERSION='0.10.24',ROOT='catnap-theater-root',active=new Map(),slots=new Map();let mounted=null;
 const FRAME_TIMEOUT_MS=20000;
 const LAYOUTS={'lyrics-stage':['lyrics'],'playlist-stage':['playlist'],'dual-stage':['lyrics','playlist'],'art-showcase':['lyrics']};
 const SLOT_NAMES={playlist:'Playlist',artwork:'Artwork',lyrics:'Lyrics'};
 const validId=v=>typeof v==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(v);
 const origin=chrome.runtime.getURL('').replace(/\/$/,'');
 function clear(slot){
   const box=slots.get(slot),record=active.get(slot);
   if(record)clearTimeout(record.timeout);
   active.delete(slot);
   if(box){
     box.querySelector('iframe')?.remove();box.removeAttribute('data-media-state');
     const label=box.querySelector('.ct-stage-placeholder');label.textContent='';label.hidden=true;
   }
 }
 function report(slot,record,state,error=''){
   if(active.get(slot)!==record)return;
   clearTimeout(record.timeout);record.state=state;record.error=error;
   const box=slots.get(slot),label=box.querySelector('.ct-stage-placeholder');
   if(state==='error')box.querySelector('iframe')?.remove();
   label.textContent=error;label.hidden=!error;box.dataset.mediaState=state;
 }
 function waitForFrame(slot,record) {
   clearTimeout(record.timeout);
   record.timeout=setTimeout(()=>report(slot,record,'error','Visual could not open. Select the pad to retry.'),FRAME_TIMEOUT_MS);
 }
 function mountSlot(slot,parent){
   if(!parent)return;
   const box=document.createElement('section');
   box.className='ct-visual-stage';box.dataset.slot=slot;
   box.setAttribute('aria-label',SLOT_NAMES[slot]+' visual stage');
   const label=document.createElement('div');label.className='ct-stage-placeholder';label.hidden=true;label.setAttribute('role','status');
   box.append(label);parent.append(box);slots.set(slot,box);
 }
 function destinations(){
   const enabled=new Set(['artwork',...(LAYOUTS[mounted?.dataset.layout]||[])]);
   return [...slots.keys()].filter(slot=>enabled.has(slot));
 }
 function mount(root){mounted=root;slots.clear();active.clear();const style=document.createElement('style');style.textContent=`
#${ROOT} .ct-visual-stage{min-width:0;min-height:0;overflow:hidden;position:relative;border:1px solid #68537a77;border-radius:12px;background:#15121b66;display:grid;place-items:center}
#${ROOT} .ct-visual-stage[hidden]{display:none!important}
#${ROOT} .ct-visual-stage[data-slot="artwork"]{position:absolute;inset:0;z-index:2;border:0;border-radius:inherit}
#${ROOT} .ct-visual-stage iframe{position:absolute;inset:0;width:100%;height:100%;border:0;background:#15121b;color-scheme:dark;pointer-events:none}
#${ROOT} .ct-visual-stage[data-media-state="loading"] iframe{opacity:0}
#${ROOT} .ct-stage-placeholder{padding:18px;color:#a99ab8;font:12px/1.5 system-ui;text-align:center;letter-spacing:.04em}
#${ROOT} .ct-visual-stage[data-slot="artwork"]:is([data-media-state="loading"],[data-media-state="error"]){background:transparent;place-items:end center;pointer-events:none}
#${ROOT} .ct-visual-stage[data-slot="artwork"] .ct-stage-placeholder{background:#15121b;border-radius:8px;margin:8px;padding:6px 10px}
#${ROOT}:is([data-layout="lyrics-stage"],[data-layout="playlist-stage"],[data-layout="dual-stage"]) .ct-main{position:relative;display:grid;grid-template-columns:minmax(150px,.38fr) minmax(0,1.15fr) minmax(250px,.85fr);grid-template-rows:minmax(0,1fr) minmax(0,1fr);gap:clamp(12px,1.5vw,24px)}
#${ROOT}:is([data-layout="lyrics-stage"],[data-layout="playlist-stage"],[data-layout="dual-stage"]) .ct-lineup{display:block;grid-column:1;grid-row:1/span 2;min-height:0}
#${ROOT}:is([data-layout="lyrics-stage"],[data-layout="playlist-stage"],[data-layout="dual-stage"]) .ct-showcase{grid-column:2;grid-row:1/span 2;min-height:0}
#${ROOT}:is([data-layout="lyrics-stage"],[data-layout="playlist-stage"],[data-layout="dual-stage"]) .ct-lyrics-panel{grid-column:3;grid-row:1/span 2;min-height:0}
#${ROOT}:is([data-layout="lyrics-stage"],[data-layout="dual-stage"]) .ct-lyrics-panel{grid-row:1}
#${ROOT}:is([data-layout="playlist-stage"],[data-layout="dual-stage"]) .ct-lineup{grid-row:1}
#${ROOT}:is([data-layout="lyrics-stage"],[data-layout="playlist-stage"],[data-layout="dual-stage"],[data-layout="art-showcase"]) .ct-main > .ct-visual-layer[data-placement="corner"] {
  inset:1px;width:auto;height:auto;border-radius:11px;background:#15121b;
}
#${ROOT} .ct-visual-stage[data-slot="lyrics"],
#${ROOT}:is([data-layout="lyrics-stage"],[data-layout="dual-stage"]) .ct-main > .ct-visual-layer[data-placement="corner"]{grid-area:2 / 3 / 3 / 4}
#${ROOT} .ct-visual-stage[data-slot="playlist"],
#${ROOT}[data-layout="playlist-stage"] .ct-main > .ct-visual-layer[data-placement="corner"]{grid-area:2 / 1 / 3 / 2}
#${ROOT}[data-layout="art-showcase"] .ct-main {
  position:relative;display:grid;gap:clamp(12px,1.5vw,24px);
  grid-template-columns:minmax(130px,1fr) minmax(0,min(60%,calc(100dvh - 132px))) minmax(150px,1fr);
  grid-template-rows:minmax(0,1fr);
}
#${ROOT}[data-layout="art-showcase"] .ct-lineup{display:block;grid-area:1 / 1;min-height:0}
#${ROOT}[data-layout="art-showcase"] .ct-showcase{grid-area:1 / 2;min-height:0}
#${ROOT}[data-layout="art-showcase"] .ct-lyrics-panel{display:none}
#${ROOT}[data-layout="art-showcase"] .ct-visual-stage[data-slot="lyrics"],
#${ROOT}[data-layout="art-showcase"] .ct-main > .ct-visual-layer[data-placement="corner"]{grid-area:1 / 3 / 2 / 4}
@media(max-width:800px){
  #${ROOT}:is([data-layout="lyrics-stage"],[data-layout="playlist-stage"],[data-layout="dual-stage"]) .ct-main{grid-template-columns:minmax(105px,.36fr) minmax(0,1fr);grid-template-rows:repeat(4,minmax(100px,1fr));overflow-y:auto}
  #${ROOT}:is([data-layout="lyrics-stage"],[data-layout="playlist-stage"],[data-layout="dual-stage"]) .ct-showcase{grid-column:2;grid-row:1/span 2}
  #${ROOT}:is([data-layout="lyrics-stage"],[data-layout="playlist-stage"],[data-layout="dual-stage"]) .ct-lyrics-panel{grid-column:2;grid-row:3/span 2}
  #${ROOT}:is([data-layout="lyrics-stage"],[data-layout="dual-stage"]) .ct-lyrics-panel{grid-row:3}
  #${ROOT}:is([data-layout="lyrics-stage"],[data-layout="playlist-stage"],[data-layout="dual-stage"]) .ct-lineup{grid-row:1/span 4}
  #${ROOT}:is([data-layout="playlist-stage"],[data-layout="dual-stage"]) .ct-lineup{grid-row:1/span 2}
  #${ROOT} .ct-visual-stage[data-slot="lyrics"],
  #${ROOT}:is([data-layout="lyrics-stage"],[data-layout="dual-stage"]) .ct-main > .ct-visual-layer[data-placement="corner"]{grid-area:4 / 2 / 5 / 3}
  #${ROOT} .ct-visual-stage[data-slot="playlist"],
  #${ROOT}[data-layout="playlist-stage"] .ct-main > .ct-visual-layer[data-placement="corner"]{grid-area:3 / 1 / 5 / 2}
  #${ROOT}[data-layout="art-showcase"] .ct-main {
    grid-template-columns:minmax(100px,.35fr) minmax(0,1fr);
    grid-template-rows:minmax(160px,1.6fr) minmax(110px,1fr);overflow-y:auto;
  }
  #${ROOT}[data-layout="art-showcase"] .ct-lineup{grid-area:1 / 1 / 3 / 2}
  #${ROOT}[data-layout="art-showcase"] .ct-visual-stage[data-slot="lyrics"],
  #${ROOT}[data-layout="art-showcase"] .ct-main > .ct-visual-layer[data-placement="corner"]{grid-area:2 / 2 / 3 / 3}
}
`;root.append(style);
   const main=root.querySelector('.ct-main');
   mountSlot('playlist',main);mountSlot('artwork',root.querySelector('.ct-art-frame'));mountSlot('lyrics',main);
 }
 function tick(){
   const root=document.getElementById(ROOT);
   if(root!==mounted){
     if(mounted)for(const slot of slots.keys())clear(slot);
     mounted=null;slots.clear();if(root)mount(root);
   }
   const enabled=destinations();
   for(const [slot,box]of slots){
     if(!enabled.includes(slot)&&active.has(slot))clear(slot);
     box.hidden=!enabled.includes(slot)||(slot==='artwork'&&!active.has(slot));
   }
 }
 function show({slot,id,name}){
   if(!Object.hasOwn(SLOT_NAMES,slot)||!validId(id))throw Error('Choose a saved visual and stage.');
   tick();
   if(!mounted||!slots.has(slot))throw Error('Open Theatre before loading a visual.');
   if(!destinations().includes(slot))throw Error('Choose a layout that shows the '+SLOT_NAMES[slot].toLowerCase()+' stage.');
   clear(slot);
   const box=slots.get(slot),frame=document.createElement('iframe'),url=new URL(chrome.runtime.getURL('media-stage.html'));
   url.searchParams.set('asset',id);url.searchParams.set('slot',slot);url.searchParams.set('parent',location.origin);
   frame.src=url.href;frame.allow='autoplay';frame.setAttribute('title','Muted host visual');
   const label=box.querySelector('.ct-stage-placeholder');label.textContent='Loading visual…';label.hidden=false;
   box.dataset.mediaState='loading';
   const record={id,name:String(name||'Visual').replace(/[\u0000-\u001f]/g,' ').slice(0,80),state:'loading'};
   active.set(slot,record);
   waitForFrame(slot,record);
   frame.addEventListener('error',()=>report(slot,record,'error','Visual could not open. Select the pad to retry.'),{once:true});
   box.append(frame);
   return status();
 }
 function status(){tick();return {version:SCRIPT_VERSION,available:destinations(),slots:Object.fromEntries([...active].map(([slot,{id,name,state,error}])=>[slot,{id,name,state,error}]))};}
 chrome.runtime.onMessage.addListener((request,sender,reply)=>{
   if(request?.target!=='catnap-visual-stage-read'||sender.id!==chrome.runtime.id||
      sender.url!==chrome.runtime.getURL('community-worker.js')||sender.tab)return;
   const record=active.get(request.slot);
   reply(request.origin===location.origin&&record?.id===request.id&&record?.state==='loading');
 });
 addEventListener('message',event=>{
   if(event.origin!==origin||event.data?.target!=='catnap-visual-stage-state')return;
   const {slot,id,state,error}=event.data,box=slots.get(slot),record=active.get(slot);
   if(!record||record.id!==id||box?.querySelector('iframe')?.contentWindow!==event.source)return;
   if(state==='loading'&&record.state==='loading'){waitForFrame(slot,record);return;}
   if(!['playing','showing','ended','error'].includes(state))return;
   const message=typeof error==='string' ? error.slice(0,180) : '';
   report(slot,record,state,state==='error' ? message||'Visual unavailable.' : '');
 });
 globalThis.CatnapVisualStages={SCRIPT_VERSION,show,clear,clearAll:()=>{for(const slot of slots.keys())clear(slot);},status};
 new MutationObserver(tick).observe(document.documentElement,{subtree:true,childList:true,attributes:true,attributeFilter:['data-layout']});tick();
})();
