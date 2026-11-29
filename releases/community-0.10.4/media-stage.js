/* Catnap visual frame 0.9.7. Reads one local saved asset, always muted.
 * No parent commands, capture, credentials, queue or music playback access.
 */
(async()=>{'use strict';const SCRIPT_VERSION='0.9.7',params=new URLSearchParams(location.search),id=params.get('asset'),slot=params.get('slot'),parentOrigin=params.get('parent');
 const status=document.getElementById('status'),video=document.getElementById('video'),image=document.getElementById('image');let url='';
 const notify=(state,error='')=>{if(['https://suno.com','https://www.suno.com'].includes(parentOrigin))parent.postMessage({target:'catnap-visual-stage-state',version:SCRIPT_VERSION,id,slot,state,error:String(error).slice(0,180)},parentOrigin);};
 function fail(message){video.pause();status.hidden=false;status.textContent=message;notify('error',message);}
 try{
  if(!CatnapMediaLibrary.idOK(id)||!['playlist','artwork','lyrics'].includes(slot)||!['https://suno.com','https://www.suno.com'].includes(parentOrigin))throw Error('Invalid visual stage.');
  const asset=await CatnapMediaLibrary.create().get(id);if(!asset?.blob)throw Error('Saved visual not found. Add it to the board again.');CatnapMediaLibrary.validateFile(asset.blob);
  document.body.dataset.fit=asset.fit==='cover'?'cover':'contain';url=URL.createObjectURL(asset.blob);
  if(asset.type.startsWith('video/')){
   video.muted=true;video.defaultMuted=true;video.volume=0;video.setAttribute('muted','');video.loop=asset.loop!==false;
   video.onvolumechange=()=>{if(!video.muted)video.muted=true;if(video.volume!==0)video.volume=0;};
   video.onerror=()=>fail('This video could not play. Try a browser-compatible MP4 or WebM.');video.onplaying=()=>{status.hidden=true;notify('playing');};video.onended=()=>notify('ended');
   video.src=url;video.hidden=false;await video.play();
  }else{image.onload=()=>{status.hidden=true;notify('showing');};image.onerror=()=>fail('This image could not load.');image.src=url;image.hidden=false;}
 }catch(error){fail(error.message||'Visual unavailable.');}
 addEventListener('pagehide',()=>{video.pause();if(url)URL.revokeObjectURL(url);},{once:true});
})();
