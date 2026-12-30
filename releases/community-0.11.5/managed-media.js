/* Catnap managed browser-media adapter, version 0.10.45.
 * Change summary: identify Suno's active audio separately from its silent
 * helper, with ambiguity held. Explicit Play may prepare native audio muted,
 * then grant exact-source playback; Pause also cancels same-generation starts.
 * Source keys never leave the bound extension transport. Selected media is
 * checked atomically before play, and quiet Load never prepares native audio.
 * A newly synced Suno song can wait for its exact Play control to render.
 * same-tab YouTube embeds are staged paused and controlled by postMessage.
 * YouTube uses one root-mounted iframe; view changes resize it without moving
 * or recreating it. No browser/display fullscreen API is used.
 * This file never fetches/duplicates audio, navigates tabs or owns credentials.
 */
(function(root,factory){const api=factory(typeof module==='object'&&module.exports?require('./managed-player.js'):root.CatnapManagedPlayer);if(typeof module==='object'&&module.exports)module.exports=api;else root.CatnapManagedMedia=api;})(typeof globalThis!=='undefined'?globalThis:this,function(core){
  'use strict';
  const SCRIPT_VERSION='0.10.45',NATIVE_CHANNEL='catnap-managed-native-v1';
  const UUID=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
  function sunoId(value){try{const u=new URL(value);const match=/^\/song\/([^/]+)\/?$/.exec(u.pathname);return ['suno.com','www.suno.com'].includes(u.hostname)&&match&&UUID.test(match[1])?match[1].toLowerCase():null;}catch{return null;}}
  function youtubeId(value){try{const u=new URL(value);let id='';if(u.hostname==='youtu.be')id=u.pathname.split('/')[1];else if(['youtube.com','www.youtube.com','m.youtube.com','www.youtube-nocookie.com'].includes(u.hostname))id=u.pathname==='/watch'?u.searchParams.get('v'):u.pathname.split('/').filter(Boolean).find((x,i,a)=>i>0&&['embed','shorts','live'].includes(a[i-1]));return /^[A-Za-z0-9_-]{11}$/.test(id||'')?id:null;}catch{return null;}}
  // A narrow positive identity check, not a generic URL/content classifier.
  // Only a canonical UUID audio filename counts; query text is never proof.
  function nativeAudioSongId(key){try{return /^([a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})\.(?:mp3|m4a|aac|wav|ogg|opus|flac|webm)$/i.exec(new URL(key).pathname.split('/').pop())?.[1]?.toLowerCase()||null;}catch{return null;}}
  function findNativeAudio(doc){
    const audio=Array.from(doc.querySelectorAll('audio')).filter(el=>!el.closest('#catnap-theater-root'));
    const active=audio.filter(el=>el.id==='active-audio-play');
    // Observed Suno DOM has a blob-backed music element plus a source-bearing
    // silent helper. Multiple active IDs, or an unprepared known active player,
    // must not redirect playback to an unrelated source.
    if(active.length)return active.length===1&&(active[0].currentSrc||active[0].src)?active[0]:null;
    const candidates=audio.filter(el=>el.id!=='silent-audio'&&(el.currentSrc||el.src));
    return candidates.length===1?candidates[0]:null;
  }
  function findNativePlay(doc,id){
    if(!UUID.test(id||''))return null;id=id.toLowerCase();const candidates=new Set(),root=doc.querySelector('#catnap-theater-root');
    function eligible(scope){
      if(!scope||['BODY','HTML','MAIN'].includes(scope.tagName)||scope.contains(root))return [];
      const ids=new Set(Array.from(scope.querySelectorAll('a[href*="/song/"]')).map(anchor=>sunoId(anchor.href)).filter(Boolean));if(ids.size!==1||!ids.has(id))return [];
      return Array.from(scope.querySelectorAll('button,[role="button"]')).filter(button=>{
        const label=(button.getAttribute('aria-label')||button.title||'').trim();
        return !button.disabled&&!button.hasAttribute('disabled')&&button.getAttribute('aria-disabled')!=='true'&&!button.closest('[hidden],[inert],[aria-hidden="true"]')&&/^play(?:\s|$)/i.test(label)&&!/\bplaylist\b/i.test(label);
      });
    }
    for(const anchor of doc.querySelectorAll('a[href*="/song/"]')){
      if(anchor.closest('#catnap-theater-root')||anchor.matches('[aria-label^="Playbar:"]')||sunoId(anchor.href)!==id)continue;
      // Suno currently exposes its exact clip row as role=group, and its Play
      // control is a DIV role=button. The title link sits six levels below the
      // row; shallow HTML-button-only scans never reach that control.
      const group=anchor.closest('[role="group"]');let found=eligible(group);
      if(!found.length){let parent=anchor.parentElement;for(let depth=0;parent&&depth<12;parent=parent.parentElement,depth++){
        if(['BODY','HTML','MAIN'].includes(parent.tagName)||parent.contains(root))break;
        const ids=new Set(Array.from(parent.querySelectorAll('a[href*="/song/"]')).map(a=>sunoId(a.href)).filter(Boolean));if(ids.size>1)break;
        found=eligible(parent);if(found.length)break;
      }}
      // Duplicate title/cover links within one row resolve to the same node.
      // Two eligible controls or duplicate rendered rows remain ambiguous.
      for(const button of found)candidates.add(button);
    }
    return candidates.size===1?[...candidates][0]:null;
  }
  function create({document:doc=globalThis.document,window:win=globalThis.window,guard,canUseNativeSong=()=>false,waitForNativeSong,resolveAudio,getContainer=()=>doc.querySelector('#catnap-theater-root .ct-art-frame'),onEnded=()=>{},onError=()=>{},onProgress=()=>{},onPlaying=()=>{},onPaused=()=>{},onAutoplayBlocked=()=>{},onViewChange=()=>{}}={}){
    if(typeof guard!=='function')throw Error('A MAIN-world native media guard is required.');
    let generation=0,current=null,sunoEmbed=false,frame=null,frameOrigin='',ready=false,wasPlaying=false,pendingPlay=null,handshake=null,readyWaiters=[],destroyed=false,startedGeneration=-1,nativeAttempt=0,nativeTransition=null,mediaStage=null,mediaRoot=null,artContainer=null,windowView=false,playRequested=false;
    const externalFactory=typeof module==='object'&&module.exports?require('./queue-media-player.js'):globalThis.CatnapQueueMediaPlayer;
    const external=externalFactory?.create({document:doc,window:win,getContainer,resolveAudio,onPlaying,onPaused,onEnded,onProgress,onError,onViewChange});
    const usesRumble=()=>(current?.playbackSource||current?.preferredSource||current?.source)==='rumble';
    const videoView=()=>usesRumble()?external?.videoView?.() || {available:false,expanded:false}:
      {available:frame?.isConnected===true,expanded:windowView};
    const delay=ms=>new Promise(resolve=>win.setTimeout(resolve,ms));
    function nativeCurrentId(){return sunoId(doc.querySelector('a[aria-label^="Playbar: Title for "]')?.href);}
    const nativeButton=id=>findNativePlay(doc,id);
    function post(command,args=[]){if(frame?.contentWindow)frame.contentWindow.postMessage(JSON.stringify({event:'command',func:command,args,id:'catnap-managed-youtube'}),frameOrigin);}
    function listen(){if(frame?.contentWindow)frame.contentWindow.postMessage(JSON.stringify({event:'listening',id:'catnap-managed-youtube'}),frameOrigin);}
    function cancelPending(message){if(pendingPlay){win.clearTimeout(pendingPlay.timer);pendingPlay.reject(Error(message));pendingPlay=null;}for(const waiter of readyWaiters){win.clearTimeout(waiter.timer);waiter.reject(Error(message));}readyWaiters=[];}
    function refreshVideoView(){
      if(usesRumble())return external?.refreshVideoView?.();
      if(!mediaStage||!mediaRoot||!artContainer)return;
      // The iframe stays mounted once. Reparenting a live iframe reloads its
      // document in Chromium, which would interrupt both video and captured audio.
      if(windowView){Object.assign(mediaStage.style,{position:'fixed',inset:'0',width:'100%',height:'100%',zIndex:'24',borderRadius:'0'});return;}
      const art=artContainer.getBoundingClientRect(),root=mediaRoot.getBoundingClientRect();
      Object.assign(mediaStage.style,{position:'absolute',inset:'auto',left:(art.left-root.left)+'px',top:(art.top-root.top)+'px',width:art.width+'px',height:art.height+'px',zIndex:'10',borderRadius:'12px'});
    }
    function setWindowView(value){
      if(usesRumble())return external?.setWindowView?.(value) ?? false;
      const next=value===true&&frame?.isConnected===true&&mediaStage?.isConnected===true;
      mediaRoot?.classList.toggle('ct-managed-window-video',next);
      if(windowView!==next){windowView=next;onViewChange(next);}
      refreshVideoView();return windowView;
    }
    function removeFrame(){cancelPending('The selected song changed before playback started.');if(handshake!==null)win.clearInterval(handshake);handshake=null;setWindowView(false);mediaStage?.remove();if(!mediaStage)frame?.remove();frame=null;mediaStage=null;mediaRoot=null;artContainer=null;ready=false;wasPlaying=false;playRequested=false;frameOrigin='';}

    function notifyError(message){const token=generation;playRequested=false;setWindowView(false);cancelPending(message);post('pauseVideo');onError(token,message);}
    function notifyBlocked(message){
      if(wasPlaying)return;playRequested=false;setWindowView(false);
      if(pendingPlay){const pending=pendingPlay;pendingPlay=null;win.clearTimeout(pending.timer);const error=Error(message);error.code='AUTOPLAY_BLOCKED';pending.reject(error);}
      onAutoplayBlocked(generation,message);
    }
    function stateChange(state){
      // A manual restore during pending Play wins over its later confirmation.
      if(state===1){if(!wasPlaying&&!playRequested)setWindowView(true);playRequested=false;wasPlaying=true;onPlaying(generation);if(pendingPlay){win.clearTimeout(pendingPlay.timer);pendingPlay.resolve();pendingPlay=null;}}
      if(state===2&&wasPlaying){wasPlaying=false;onPaused(generation);}
      if(state===0&&wasPlaying){wasPlaying=false;setWindowView(false);post('pauseVideo');onEnded(generation);}
    }
    function onMessage(event){
      if(event.source===win&&event.origin===win.location.origin&&event.data?.channel===NATIVE_CHANNEL){
        if(!current||sunoEmbed||core.playback(current).provider!=='suno'||event.data.generation!==generation)return;
        if(event.data.type==='ended'){const token=event.data.generation;void guard({action:'status',generation:token}).then(status=>{if(status.enabled&&!status.permitted&&generation===token)onEnded(token);}).catch(error=>{if(generation===token)onError(token,error.message);});}
        if(event.data.type==='blocked'){const token=event.data.generation;void guard({action:'status',generation:token}).then(status=>{if(generation===token&&nativeTransition?.generation!==token&&!status.permitted)onError(token,event.data.reason||'Native playback was held because its source changed.');}).catch(error=>{if(generation===token&&nativeTransition?.generation!==token)onError(token,error.message);});}
        return;
      }
      if(!frame?.isConnected||event.source!==frame.contentWindow||event.origin!==frameOrigin)return;
      let data=event.data;if(typeof data==='string'){if(data.length>16000)return;try{data=JSON.parse(data);}catch{return;}}if(!data||typeof data!=='object')return;
      if(data.event==='onReady'){ready=true;if(handshake!==null)win.clearInterval(handshake);handshake=null;post('addEventListener',['onStateChange']);post('addEventListener',['onError']);post('addEventListener',['onAutoplayBlocked']);for(const waiter of readyWaiters){win.clearTimeout(waiter.timer);waiter.resolve();}readyWaiters=[];}
      if(data.event==='onStateChange')stateChange(Number(data.info));
      if(data.event==='onAutoplayBlocked')notifyBlocked('YouTube blocked autoplay. Press Play inside the video to continue.');
      if(data.event==='onError')notifyError('YouTube could not play this video (code '+Number(data.info)+'). It may be unavailable or disallow embedding.');
      if(data.event==='infoDelivery'&&data.info&&typeof data.info==='object'){
        if(Number.isInteger(data.info.playerState))stateChange(data.info.playerState);
        const elapsed=Number(data.info.currentTime),duration=Number(data.info.duration);if(Number.isFinite(elapsed)&&Number.isFinite(duration))onProgress({elapsed,duration,generation});
      }
    }
    win.addEventListener('message',onMessage);
    function readyForYoutube(){if(ready)return Promise.resolve();return new Promise((resolve,reject)=>{const waiter={resolve,reject,timer:win.setTimeout(()=>{readyWaiters=readyWaiters.filter(x=>x!==waiter);reject(Error('The YouTube player did not become ready. Check embed restrictions or your connection.'));},10000)};readyWaiters.push(waiter);listen();});}
    async function stopAll(context={}){
      ++nativeAttempt;generation=context.generation??generation;external?.stop();post('pauseVideo');removeFrame();current=null;sunoEmbed=false;
      const status=await guard({action:'block',generation});if(!status?.ready||!status.enabled||status.permitted)throw Error('Native audio could not be held safely. Managed playback is unavailable.');
    }
    async function stage(entry,context={}){
      if(destroyed)throw Error('The media adapter has closed.');external?.stop();removeFrame();++nativeAttempt;generation=context.generation??generation;const token=generation;current=entry;const source=core.playback(entry);
      const status=await guard({action:'block',generation});if(token!==generation)throw Error('The selected show entry changed.');if(!status?.ready||!status.enabled||status.permitted)throw Error('Native audio could not be held safely.');
      sunoEmbed=false;
      if(source.provider==='suno'){
        if(!sunoId(source.url))throw Error('Use a full Suno song URL.');
        return;
      }
      if(source.provider!=='youtube'){
        if(!external)throw Error('Open Theatre again to load this source.');
        return external.stage(entry,source,generation);
      }
      const id=youtubeId(source.url);if(!id)throw Error('This YouTube link does not identify one supported video.');
      const container=getContainer();if(!container)throw Error('Open Theatre before staging a YouTube video.');
      const url=new URL('https://www.youtube-nocookie.com/embed/'+id);url.searchParams.set('enablejsapi','1');url.searchParams.set('origin',win.location.origin);url.searchParams.set('autoplay','0');url.searchParams.set('playsinline','1');url.searchParams.set('rel','0');url.searchParams.set('fs','0');
      // A local extension page has no HTTPS referrer. Embed via Catnap's actual
      // web origin so the provider can identify its IFrame API client.
      const local=win.location.protocol==='chrome-extension:';
      const player=local?new URL('https://catnapradio.com/shows/theatre-player.html'):url;
      if(local)player.searchParams.set('video',id);
      frameOrigin=player.origin;
      frame=doc.createElement('iframe');frame.className='ct-managed-youtube';frame.title='YouTube show source';frame.allow='autoplay; encrypted-media; picture-in-picture';frame.referrerPolicy='strict-origin-when-cross-origin';frame.src=player.href;
      Object.assign(frame.style,{position:'absolute',inset:'0',width:'100%',height:'100%',minWidth:'0',minHeight:'0',border:'0',background:'#100e18'});
      artContainer=container;mediaRoot=container.closest('#catnap-theater-root');
      if(mediaRoot){
        mediaStage=doc.createElement('div');mediaStage.className='ct-managed-media-stage';
        Object.assign(mediaStage.style,{position:'absolute',zIndex:'10',overflow:'hidden',borderRadius:'12px',background:'#100e18'});
        mediaStage.append(frame);mediaRoot.append(mediaStage);refreshVideoView();
      }else container.appendChild(frame);
      frame.addEventListener('load',listen);handshake=win.setInterval(listen,500);listen();
    }
    function playSunoEmbed(entry,source){
      if(!external)throw Error('Open Theatre again to load the Suno player.');
      external.stage(entry,source,generation);
      sunoEmbed=true;
      return external.play();
    }
    async function play(entry,context={}){
      const token=context.generation??generation;if(token!==generation||current?.id!==entry.id)throw Error('The selected show entry changed.');
      const source=core.playback(entry);
      if(source.provider==='youtube'){
        playRequested=true;setWindowView(true);await readyForYoutube();if(token!==generation||!frame)throw Error('The selected show entry changed.');
        return new Promise((resolve,reject)=>{pendingPlay={resolve,reject,timer:win.setTimeout(()=>notifyBlocked('YouTube did not start. Press Play inside the video to continue, or check its embed permissions.'),8000)};post('playVideo');});
      }
      if(source.provider!=='suno'||sunoEmbed)return external.play();
      const id=sunoId(source.url);if(!id)throw Error('This Suno song needs a canonical song link.');
      if(!canUseNativeSong(id))return playSunoEmbed(entry,source);
      const attempt=++nativeAttempt;nativeTransition={generation:token,attempt};
      const stillCurrent=()=>token===generation&&attempt===nativeAttempt&&current?.id===entry.id&&!destroyed;
      const ensureCurrent=()=>{if(!stillCurrent())throw Error('The selected show entry changed or playback was paused.');};
      let facts={targetMatch:false,mediaPresent:false,readyState:null,sourceChanged:false};
      let restoreView;
      try{
      const held=await guard({action:'block',generation});
      ensureCurrent();if(!held?.ready||!held.enabled||held.permitted)throw Error('Native audio could not be held safely.');
      const nativeAudio=()=>findNativeAudio(doc);
      const observed=health=>{const audio=nativeAudio();return Object.hasOwn(health,'nativeAudio')?health.nativeAudio:audio?{sourceKey:audio.currentSrc||audio.src,readyState:audio.readyState}:null;};
      const initial=observed(held),changingSong=nativeCurrentId()!==id,previousSource=initial?.sourceKey||'',needsPreparation=changingSong||!initial||initial.readyState<2;
      if(needsPreparation){
        let button=nativeButton(id);
        if(!button&&waitForNativeSong){
          const target=await waitForNativeSong(id,stillCurrent);
          restoreView=target?.restore;
          ensureCurrent();
          button=target?.button;
        }
        if(!button||!canUseNativeSong(id))return playSunoEmbed(entry,source);
        // Some native players fetch/identify the selected source only after
        // play() resolves. Permit that short preparation only behind the MAIN
        // guard's forced mute; never license audible playback from this step.
        const preparing=await guard({action:'prepare',songId:id,generation});ensureCurrent();
        if(!preparing?.ready||!preparing.enabled||preparing.permitted||!preparing.preparing||preparing.prepareSongId!==id)throw Error('Suno audio could not be prepared while held safely.');
        if(!canUseNativeSong(id)||nativeButton(id)!==button){
          const stopped=await guard({action:'block',generation});ensureCurrent();
          if(!stopped?.ready||!stopped.enabled||stopped.permitted)throw Error('Native audio could not be held safely.');
          return playSunoEmbed(entry,source);
        }
        button.click();
      }
      const deadline=Date.now()+7000;
      while(stillCurrent()&&Date.now()<deadline){
        const health=await guard({action:'status',generation}),prepared=observed(health),key=prepared?.sourceKey||'',knownSourceId=nativeAudioSongId(key);ensureCurrent();
        facts={targetMatch:nativeCurrentId()===id,mediaPresent:!!prepared,readyState:Number.isInteger(prepared?.readyState)?prepared.readyState:null,sourceChanged:key!==previousSource};
        // DOM title alone does not prove an unchanged old/preloaded source is
        // the requested song. Preparation correlation cannot relax this hold.
        if(facts.targetMatch&&prepared?.readyState>=2&&(!knownSourceId||knownSourceId===id)&&(!changingSong||facts.sourceChanged||knownSourceId===id)){
          if(!canUseNativeSong(id))break;
          const status=await guard({action:'play',songId:id,sourceKey:key,restart:startedGeneration!==token,generation});ensureCurrent();
          if(!status?.permitted)throw Error('Suno playback was not authorized by the native guard.');startedGeneration=token;return;
        }
        await delay(80);
      }
      ensureCurrent();
      const error=Error('Suno did not load the selected song. It remains held. (Target: '+(facts.targetMatch?'matched':'not matched')+'; audio: '+(facts.mediaPresent?'found':'not found')+'; ready: '+(facts.readyState??'unknown')+'; source changed: '+(facts.sourceChanged?'yes':'no')+'.)');
      error.code='SUNO_PREPARATION_HELD';error.details=facts;throw error;
      }catch(error){
        // A canceled old attempt must not block a newer start. Its Pause/Load
        // has already closed preparation; current failures close it here too.
        if(stillCurrent()){
          const stopped=await guard({action:'block',generation});ensureCurrent();
          if(error.code==='SUNO_PREPARATION_HELD'&&stopped?.ready&&stopped.enabled&&!stopped.permitted)return playSunoEmbed(entry,source);
        }
        throw error;
      }finally{
        restoreView?.();
        if(nativeTransition?.attempt===attempt)nativeTransition=null;
      }
    }
    async function pause(entry,context={}){if(context.generation!==undefined&&context.generation!==generation)return;++nativeAttempt;playRequested=false;cancelPending('Playback was paused before it started.');if(entry&&core.playback(entry).provider==='youtube')post('pauseVideo');external?.pause();await guard({action:'pause',generation});}
    async function dispose(){if(destroyed)return;await stopAll({generation:generation+1});destroyed=true;external?.dispose();win.removeEventListener('message',onMessage);win.removeEventListener('resize',refreshVideoView);await guard({action:'disable',generation});}
    win.addEventListener('resize',refreshVideoView);
    return {stopAll,stage,play,pause,dispose,sunoEmbedded:()=>sunoEmbed,setWindowView,refreshVideoView,videoView,seekExternal:ratio=>external?.seek(ratio),getCurrent:()=>current,getGeneration:()=>generation};
  }
  return {SCRIPT_VERSION,create,sunoId,youtubeId,findNativePlay,findNativeAudio};
});
