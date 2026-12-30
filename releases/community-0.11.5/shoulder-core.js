/* Catnap song announcements core, version 0.10.35.
 * Read-only playback context; no queue, capture, inbox or playback commands. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.CatnapShoulderCore=api;})(globalThis,()=>{
 'use strict';const SCRIPT_VERSION='0.10.35';
 const sunoIdPattern=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
 const label=v=>String(v||'').replace(/[\r\n\u0000-\u001f\u007f]/g,' ').replace(/@/g,'＠').replace(/([*_`~\\])/g,'\\$1').replace(/\s+/g,' ').trim().slice(0,200);
 function destination(url){const u=new URL(url);if(u.origin!=='https://discord.com'||u.search||u.hash)throw Error('Choose a Discord server text channel.');const m=/^\/channels\/(\d{17,20}|@favorites)\/(\d{17,20})\/?$/.exec(u.pathname);if(!m)throw Error('Choose an open Discord server text channel.');return {url:u.origin+u.pathname,channelId:m[2]};}
 function announcement(state,health,trigger='play'){
  if(!state?.id||!Number.isInteger(state.playerTabId)||!health?.enabled||health.showId!==state.id||health.bindingId!==state.playerLease||!health.guard?.ready||!health.guard.enabled||!health.guard.integrity)throw Error('Theatre playback is not linked and healthy.');
  const p=health.playback;if(!p)return null;const onLoad=trigger==='load';if(onLoad?!['ready','playing'].includes(p.phase):p.phase!=='playing'||!p.occurrenceId)return null;
  const entry=state.entries?.find(e=>e.id===p.current?.id);if(!entry)throw Error('Playing entry is not in this show.');
  const source=p.source||p.current?.playbackSource||entry.preferredSource;
  const sources=globalThis.CatnapQueueSources;
  const raw=entry.manual&&sources?sources.shareURL(entry,source):source==='youtube'?entry.youtubeUrl:source==='suno'?entry.sunoUrl:null;
  if(!raw)throw Error('The playing source has no announcement link.');const u=new URL(raw);
  if(u.protocol!=='https:'||u.username||u.password||!(entry.manual?sources?.source(entry,source):source==='suno'?/^(?:www\.)?suno\.com$/.test(u.hostname):['youtu.be','youtube.com','www.youtube.com'].includes(u.hostname)))throw Error('Unsupported source link.');
  const id=String(entry.uploaderId||''),mentionIds=/^[1-9]\d{16,19}$/.test(id)?[id]:[];
  const uploader=mentionIds.length?'<@'+id+'>':entry.uploaderName?'@'+label(entry.uploaderName).replace(/^＠+/,''):'Uploader unavailable';
  const text=(p.phase==='playing'?'Now playing: ':'Up next: ')+label(entry.title)+(entry.artist?' — '+label(entry.artist):'')+(entry.manual&&!entry.uploaderName?'':'\nSubmitted by: '+uploader)+'\n'+u.href+(entry.disclaimer==='yes'?'\nContent warning: uploader disclaimer requested.':'');
  if(text.length>1500)throw Error('Announcement is too long.');
  return {id:state.id+'|'+(onLoad?'load:'+entry.id:p.occurrenceId),showId:state.id,entryId:entry.id,occurrenceId:p.occurrenceId,text,mentionIds,url:u.href,title:entry.title};
 }
 function connection(state,health,run){if(!run)return {ready:true};if(state?.id!==run.showId||state.playerTabId&&state.playerTabId!==run.sourceTabId)return {stop:true,message:'The show or playing tab changed. Announcements stopped.'};if(!state.playerTabId||!health?.enabled||health.showId!==state.id||health.bindingId!==state.playerLease||!health.guard?.ready||!health.guard.enabled||!health.guard.integrity)return {waiting:true,message:'Waiting for the same Theatre to reconnect. Announcements will resume; nothing is being posted.'};return {ready:true};}
 function previousDelivery(records,item){return Object.entries(records).filter(([id,r])=>id===item.id||id.startsWith(item.id+':')||r.showId===item.showId&&r.entryId===item.entryId&&r.trigger==='load').sort((a,b)=>b[1].at-a[1].at)[0]||null;}

 function playlistId(value){
  try{
   const url=new URL(value);
   if(!['https://suno.com','https://www.suno.com'].includes(url.origin)||url.username||url.password)return '';
   const id=/^\/playlist\/([^/]+)\/?$/.exec(url.pathname)?.[1];
   return sunoIdPattern.test(id)?id.toLowerCase():'';
  }catch{return '';}
 }
 const playlistShowId=id=>'suno-playlist:'+id;
 async function readPlaylist(tabId){
  const tab=await globalThis.chrome.tabs.get(tabId).catch(()=>null);
  const id=playlistId(tab?.url);
  if(!id)throw Error('The selected Suno playlist tab changed. Reopen Announcements from Theatre.');
  const state=await globalThis.chrome.tabs.sendMessage(tab.id,{target:'catnap-playlist-announcements'},{frameId:0}).catch(()=>null);
  return state?.playlistId===id?state:{playlistId:id,open:false};
 }
 function playlistAnnouncement(state){
  const song=state?.song;
  if(!state?.open||state.managed||song?.playing!==true||!sunoIdPattern.test(state.playlistId)||
      !sunoIdPattern.test(song.id)||!sunoIdPattern.test(song.occurrenceId))return null;
  const title=label(song.title),artist=label(song.artist);
  if(!title)return null;
  const showId=playlistShowId(state.playlistId),url='https://suno.com/song/'+song.id;
  return {id:showId+'|'+song.occurrenceId,showId,entryId:song.id,occurrenceId:song.occurrenceId,
    text:'Now playing: '+title+(artist?' — '+artist:'')+'\n'+url,mentionIds:[],url,title:song.title};
 }
 return {SCRIPT_VERSION,label,destination,announcement,connection,previousDelivery,
  playlistId,playlistShowId,readPlaylist,playlistAnnouncement};
});
