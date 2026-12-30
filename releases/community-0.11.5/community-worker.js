/* Catnap Community 0.11.5. Open Catnap playlists as isolated local replays.
 * Existing publishing, connection and Suno sync paths are for new shows only. */
'use strict';
importScripts('stage-layout.js','community-stage-port.js','control-tabs-worker.js','presentation-control-worker.js','media-library.js',
  'visual-library-bridge.js','queue-sources.js','queue-media-resolver.js','community-queue-core.js','catnap-playlist.js',
  'show-archive-store.js','show-archive-artwork.js','community-archive.js','suno-browser-playlists.js',
  'shoulder-core.js','shoulder-discord.js','announcements-keyboard.js','announcements-worker.js');

const SCRIPT_VERSION = '0.11.5';
const Core = CatnapCommunityQueue;
const STORE = Core.QUEUE_KEY;
const HOST_DRAFT = Core.HOST_DRAFT_KEY;
const PENDING = 'catnap-community-ending-v1';
const SETTINGS = 'catnap-theatre-settings-v1';
const CHOICE = 'catnap-community-source-tab';
const CONNECTOR = 'catnap-community-connected';
const QUEUE_PAGE = chrome.runtime.getURL('queue.html');
const STAGE_PAGE = chrome.runtime.getURL('theatre.html');
const AUDIO_PAGE = chrome.runtime.getURL('queue-audio-frame.html');
const TIMER = 'catnap-community-show-sync';
const SUNO = /^https:\/\/(?:www\.)?suno\.com\//;
const PLAYBACK = new Set(['idle','loading','ready','starting','playing','paused','ending','ended','error','stopping']);
const PLAYER_ACTIONS = new Set(['play','pause','toggle','stop','next','previous','load','reload-lyrics']);
const activeWrites = new Map();
const tickets = new Map();
const sunoCreditAttempts = new Map();
let queuePopup = null, opening = null, serial = Promise.resolve(), delayedPublish, sunoTask = null, lastSync = 0;
let sunoCreditTask = null, sunoCreditShow = '', nextSunoSync = null;
const wait = ms => new Promise(resolve=>setTimeout(resolve,ms));
const get = async () => (await chrome.storage.local.get(STORE))[STORE] || null;
const stageURL = value => value === STAGE_PAGE || SUNO.test(value || '');
const request = (tabId,message) => CatnapCommunityStage.ask(tabId,message,{frameId:0});

function exclusive(operation) {
  const result = serial.then(operation);
  serial = result.catch(()=>{});
  return result;
}

function schedulePublish() {
  clearTimeout(delayedPublish);
  delayedPublish = setTimeout(() => {
    void publishAll();
    if (Date.now()-lastSync>=105000) void syncSuno();
  },800);
}

function ensureAlarm() {
  return chrome.alarms.get(TIMER).then(current=>current || chrome.alarms.create(TIMER,{periodInMinutes:1}));
}

async function save(show,{publish=true}={}) {
  await chrome.storage.local.set({[STORE]:show});
  if (publish && !show.replay) schedulePublish();
  return show;
}

function stageState(show) {
  return {id:show.id,bindingId:show.bindingId,name:show.title,mode:show.replay ? show.mode : 'ap',
    replay:show.replay,
    entries:show.entries,autoplay:show.autoplay,warningSeconds:10,playlistId:show.playlistId,
    playlistView:Core.playlistView(show)};
}

async function toPlayer(show, message) {
  if (!Number.isInteger(show?.tabId)) throw Error('Open or reconnect Theatre from Queue controls.');
  const result = await request(show.tabId,{target:'catnap-show-tab',showId:show.id,
    ...(show.replay ? {replayBinding:show.bindingId} : {}),...message});
  if (!result || result.error) throw Error(result?.error || 'Theatre did not answer.');
  return result;
}

function bound(sender, message, show) {
  return !!show && !show.endedAt && sender.id === chrome.runtime.id && sender.frameId === 0 &&
    sender.tab?.id === show.tabId && stageURL(sender.url) && message.showId === show.id &&
    message.bindingId === show.bindingId;
}

async function refreshPlaylistView(message,sender) {
  const show=await get();
  const view=show && Core.playlistView(show);
  if (!bound(sender,message,show) || !view || view.playlistId!==message.playlistId || view.at!==message.at ||
      Core.sunoIdentity(sender.url,'playlist')!==view.playlistId)
    throw Error('The verified Suno playlist or its Theatre connection changed.');
  const result=await chrome.scripting.executeScript({target:{tabId:sender.tab.id,frameIds:[0]},world:'MAIN',args:[view.playlistId],
    func:playlistId=>{
      if (!['https://suno.com','https://www.suno.com'].includes(location.origin) ||
          location.pathname.replace(/\/$/,'').toLowerCase()!=='/playlist/'+playlistId ||
          document.getElementById('catnap-theater-root')?.dataset.managedShow!=='true')
        return {error:'Open the selected Suno playlist in the linked Theatre tab.'};
      const router=window.next?.router;
      if (typeof router?.refresh!=='function') return {error:'Suno’s in-page playlist refresh is unavailable.'};
      router.refresh();
      return {refreshed:true};
    }});
  if (result[0]?.result?.refreshed!==true)
    throw Error(result[0]?.result?.error || 'Suno did not refresh its playlist view.');
  return {ok:true};
}

async function updatePlayer(show) {
  if (Number.isInteger(show.tabId) && !show.endedAt) {
    await toPlayer(show,{action:'update',show:stageState(show)}).catch(()=>{});
  }
}

// An archive can link to a Suno playlist, but that list may have changed
// since the show. Only verify matching rows visible under this exact Theatre.
async function verifyReplayRows(show) {
  if (!show.replay || !show.playlistId || show.replay.localStage) return;
  const result = await request(show.tabId,{target:'community-playlist-page',
    playlistId:show.playlistId,expand:false}).catch(()=>null);
  if (!Array.isArray(result?.tracks)) return;
  if (Core.observePlaylist(show,result.tracks,{complete:result.total===result.tracks.length})) {
    await save(show,{publish:false});
    await updatePlayer(show);
  }
}

function exactStage(show, url) {
  if (!show.replay) return stageURL(url);
  return show.playlistId && !show.replay.localStage ?
    Core.sunoIdentity(url,'playlist')===show.playlistId : url===STAGE_PAGE;
}

async function replayCandidate(show, candidates) {
  for (const tab of candidates) {
    if (tab.audible || !exactStage(show,tab.url) || tab.pendingUrl && !exactStage(show,tab.pendingUrl)) continue;
    const state=await request(tab.id,{target:'catnap-show-tab',action:'status'}).catch(()=>null);
    if (state?.enabled===false) return tab;
  }
  return null;
}

async function enterStage(show, tab) {
  show.tabId = tab.id;
  show.bindingId = crypto.randomUUID();
  show.playback = null;
  if (show.replay) delete show.playlistView;
  await save(show,{publish:false});
  for (let attempt=0;attempt<28;++attempt) {
    const current = await chrome.tabs.get(tab.id).catch(()=>null);
    if (!current) throw Error('The Theatre tab closed. Reopen it from Queue controls.');
    if (exactStage(show,current.url)) {
      if (show.replay && (current.audible || current.pendingUrl && !exactStage(show,current.pendingUrl)))
        throw Error('The selected tab is busy.');
      try { await toPlayer(show,{action:'enable',show:stageState(show)});break; }
      catch (error) { if (attempt===27) throw error; }
    }
    if (attempt===27) throw Error('The Theatre tab did not open. Use Open Theatre to reconnect.');
    await wait(250);
  }
  await verifyReplayRows(show);
}

async function sourceTabs() {
  const tabs = await chrome.tabs.query({});
  return tabs.filter(tab => Core.sunoIdentity(tab.url, 'playlist') && !CatnapBrowserPlaylist.isManagementTab(tab.id));
}

async function focusStage(tab) {
  await chrome.tabs.update(tab.id,{active:true});
  await chrome.windows.update(tab.windowId,{focused:true});
}

async function openStage(show,{focus=true,sourceTab=null}={}) {
  let tab = Number.isInteger(show.tabId) ? await chrome.tabs.get(show.tabId).catch(()=>null) : null;
  if (tab && show.replay && !exactStage(show,tab.url))
    throw Error('The Theatre tab moved. Return it to the original playlist or close it and choose Open Theatre.');
  if (tab && exactStage(show,tab.url)) {
    const state = await toPlayer(show,{action:'status'}).catch(()=>null);
    if (show.replay && state?.enabled && state.bindingId!==show.bindingId)
      throw Error('This Theatre tab belongs to another show.');
    if (!state?.enabled || state.bindingId !== show.bindingId) await enterStage(show,tab);
    else if (focus) {
      const result = await toPlayer(show,{action:'update',show:stageState(show)});
      if (!result.updated) throw Error('Theatre did not accept the running order. Open Theatre again to reconnect.');
    }
  } else {
    const playlistId = show.replay?.localStage ? '' : show.playlistId;
    const candidates = playlistId ? await sourceTabs() : [];
    tab = show.replay ? await replayCandidate(show,candidates) :
      candidates.find(candidate=>candidate.id===sourceTab && Core.sunoIdentity(candidate.url,'playlist')===show.playlistId) ||
      candidates.find(candidate=>Core.sunoIdentity(candidate.url,'playlist')===show.playlistId);
    if (!tab) tab = await (globalThis.CatnapControlWindows?.createPlayer||chrome.tabs.create.bind(chrome.tabs))({
      url:playlistId ? 'https://suno.com/playlist/'+playlistId : STAGE_PAGE, active:focus,
    });
    await enterStage(show,tab);
  }
  if (focus) await focusStage(tab);
  return tab;
}

async function openQueue(tab) {
  if (Number.isInteger(tab?.id) && Core.sunoIdentity(tab.url,'playlist')) {
    const show=await get();
    if (!show?.replay || show.endedAt || show.tabId!==tab.id)
      await chrome.storage.session.set({[CHOICE]:tab.id});
  }
  if (opening) return opening;
  opening = (async()=>{
    if (queuePopup !== null) {
      try { await chrome.windows.update(queuePopup,{focused:true});return; }
      catch { queuePopup=null; }
    }
    const previous=(await chrome.tabs.query({url:QUEUE_PAGE}))[0];
    if (previous) {
      queuePopup=previous.windowId;
      await chrome.tabs.update(previous.id,{active:true});
      await chrome.windows.update(previous.windowId,{focused:true});
      return;
    }
    const window=await chrome.windows.create({url:QUEUE_PAGE,type:'popup',width:590,height:860});
    queuePopup=window.id;
  })().finally(()=>{opening=null;});
  return opening;
}

async function connectedSuno() {
  const selected=(await chrome.storage.session.get(CONNECTOR))[CONNECTOR];
  return selected==='browser' && (await CatnapBrowserPlaylist.status()).connected ? {api:CatnapBrowserPlaylist,selected} : null;
}

async function view() {
  const [show,tabs,session,settings,suno] = await Promise.all([
    get(),sourceTabs(),chrome.storage.session.get(CHOICE),chrome.storage.local.get([SETTINGS,HOST_DRAFT]),connectedSuno()
  ]);
  repairSunoCredits(show);
  const host=Core.plain(settings[HOST_DRAFT] ?? settings[SETTINGS]?.brand ?? (show?.replay ? '' : show?.host),50);
  return {version:SCRIPT_VERSION,show,suno:suno?.selected || '',host,
    preferredTab:session[CHOICE] ?? null,
    playlists:tabs.map(tab=>({tabId:tab.id,id:Core.sunoIdentity(tab.url,'playlist'),
      title:Core.plain(tab.title?.replace(/\s+\|\s+Suno$/i,''),120) || 'Open Suno playlist'}))};
}

function statusName(show) {
  if (!show?.playlistId) return 'Queue only';
  if (show.writable) return show.sync==='both' ? 'Import and append' : 'Connected Suno playlist';
  return 'Read-only Suno base';
}

async function begin(message) {
  const old = await get();
  if (old && !old.endedAt) throw Error('End the current show before starting another one.');
  if (!['queue','existing','new'].includes(message.mode)) throw Error('Choose a show setup option.');
  const current = await view();
  const picked = current.playlists.find(tab => tab.tabId === message.tabId);
  let playlistId = '', playlistName = '', writable = false;
  const inputTitle = message.mode==='existing' ? '' : Core.plain(message.title,120);
  const host = Core.plain(typeof message.host==='string' ? message.host : current.host,50);
  if (!host) throw Error('Enter the Theatre host name.');
  if (message.mode === 'new') {
    if (!inputTitle) throw Error('Enter the new playlist name.');
    const connection = await connectedSuno();
    if (!connection) throw Error('Connect and verify Suno before creating a playlist.');
    const result=await connection.api.createPlaylist(inputTitle,message.visibility === 'public' ? 'public' : 'private');
    if (!Core.UUID.test(result.id)) throw Error('Suno did not confirm a playlist.');
    playlistId=result.id;playlistName=result.name || inputTitle;writable=true;
  }
  if (message.mode === 'existing') {
    playlistId=Core.sunoIdentity(message.playlistURL,'playlist') || picked?.id || '';
    if (!playlistId) throw Error('Choose the open Suno playlist or paste its full link.');
    playlistName=picked?.id===playlistId ? picked.title : '';
  }
  const show=Core.create({title:playlistName || inputTitle || (playlistId ? 'Suno show' : ''),host,playlistId,playlistName,
    sync:message.sync==='both' && playlistId ? 'both':'read',writable});
  show.nameFromBase=!!playlistId && !inputTitle && !playlistName;
  const appearance=(await chrome.storage.local.get(SETTINGS))[SETTINGS] || {};
  await chrome.storage.local.set({[SETTINGS]:{...appearance,brand:show.host}});
  await save(show);
  // The saved show and its appearance now carry the name. Retain a different
  // draft if another controls window supplied one before this show started.
  if ((await chrome.storage.local.get(HOST_DRAFT))[HOST_DRAFT]===host) {
    await chrome.storage.local.remove(HOST_DRAFT);
  }
  await ensureAlarm();
  // Import and the first publish proceed independently of a player or Suno sign-in.
  void exclusive(async()=>{
    const currentShow=await get();
    if (currentShow?.id===show.id && !currentShow.endedAt) await openStage(currentShow,{focus:false,sourceTab:picked?.tabId});
  }).then(()=>{if(show.playlistId)void syncSuno({id:show.id,expand:true});}).catch(error=>exclusive(async()=>{
    const fresh=await get();
    if(fresh?.id===show.id&&!fresh.endedAt){fresh.stageNotice=error.message;await save(fresh,{publish:false});}
  }));
  return show;
}

async function beginReplay(source) {
  const old=await get();
  if (old && !old.endedAt) throw Error('End the current show before opening a Catnap playlist.');
  const show=Core.replay(source,CatnapPlaylist.normalizeURL(source?.url));
  await save(show,{publish:false});
  let tab;
  try {
    tab=await openStage(show,{focus:false});
  } catch {
    if (show.playlistId) {
      // The original tab may have closed or Suno may redirect to sign-in.
      // Never navigate that tab elsewhere or replace this queue with its rows.
      show.replay.localStage=true;
      delete show.tabId;
      show.stageNotice='Suno could not open its playlist. Theatre will use the embedded Suno player.';
      try { tab=await openStage(show,{focus:false}); }
      catch { show.stageNotice='The queue is saved. Choose Open Theatre to reconnect.'; }
    } else show.stageNotice='The queue is saved. Choose Open Theatre to reconnect.';
    await save(show,{publish:false});
  }
  // A browser focus failure must never trigger a second playback surface.
  if (tab) await focusStage(tab).catch(()=>{});
}

async function finalize(show) {
  if (show.endedAt) return show;
  if (Number.isInteger(show.tabId)) {
    const stopped = await toPlayer(show,{action:'disable'}).catch(()=>null);
    const linked = await chrome.tabs.get(show.tabId).catch(()=>null);
    if (!stopped && linked && stageURL(linked.url) && ['playing','starting'].includes(show.playback?.phase))
      throw Error('Pause the Theatre tab before ending the show.');
  }
  if (show.playback?.phase === 'playing' && show.playback.current?.id)
    Core.complete(show,[show.playback.current.id]);
  show.endedAt=Date.now();
  show.playback=null;
  ++show.revision;
  if (show.replay) return save(show,{publish:false});
  const old=(await chrome.storage.local.get(PENDING))[PENDING] || {};
  old[show.id]=show;
  await chrome.storage.local.set({[PENDING]:old,[STORE]:show});
  schedulePublish();
  return show;
}

async function publishOne(show) {
  if (show.replay) return;
  if (activeWrites.has(show.id)) return activeWrites.get(show.id);
  const task=(async()=>{
    let result;
    try {result=await CatnapCommunityArchive.publish(show);}
    catch(error) {result={...show.archive,status:'retrying',message:Core.plain(error.message,160)};}
    await exclusive(async()=>{
      const fresh=await get();
      const pending=(await chrome.storage.local.get(PENDING))[PENDING] || {};
      if (fresh?.id===show.id) {fresh.archive=result;await save(fresh,{publish:false});}
      if (result.status==='archived' && pending[show.id]) {
        delete pending[show.id];
        await chrome.storage.local.set({[PENDING]:pending});
      }
      if (result.needsUpdate || (fresh?.id===show.id && fresh.revision!==show.revision && result.status!=='retrying')) schedulePublish();
    });
  })().finally(()=>activeWrites.delete(show.id));
  activeWrites.set(show.id,task);
  return task;
}

async function publishAll() {
  const [now,pending]=await Promise.all([get(),chrome.storage.local.get(PENDING)]);
  const states={...(pending[PENDING]||{})};
  if (now && !now.replay && now.archive.status!=='archived') states[now.id]=now;
  await Promise.allSettled(Object.values(states).map(publishOne));
}

async function readOpenBase(show,expand) {
  const matches=(await sourceTabs()).filter(tab=>Core.sunoIdentity(tab.url,'playlist')===show.playlistId);
  let open = matches.find(tab=>tab.id!==show.tabId) || matches[0];
  if (!open && Number.isInteger(show.tabId)) open=await chrome.tabs.get(show.tabId).catch(()=>null);
  if (!open || Core.sunoIdentity(open.url,'playlist')!==show.playlistId) return null;
  const readAt=Date.now()+10000;
  while(Date.now()<readAt) {
    try {
      const result=await request(open.id,{target:'community-playlist-page',playlistId:show.playlistId,expand});
      if (result?.error) throw Error(result.error);
      if (Array.isArray(result?.tracks) && (result.title || result.total!==null || result.tracks.length)) return result;
    } catch {}
    await wait(350);
  }
  return null;
}

function syncSuno({id,expand=false,followUp=false}={}) {
  if (sunoTask) {
    if (expand || followUp) nextSunoSync={id,expand:expand || (nextSunoSync?.id===id && nextSunoSync?.expand===true)};
    return sunoTask;
  }
  sunoTask=syncSunoOnce({id,expand}).finally(()=>{
    sunoTask=null;
    const next=nextSunoSync;
    nextSunoSync=null;
    if (next) void syncSuno(next);
  });
  return sunoTask;
}

async function syncSunoOnce({id,expand}) {
  const show=await get();
  if (!show || show.replay || show.endedAt || !show.playlistId || (id && show.id!==id)) return;
  const connection=await connectedSuno();
  let writable=show.writable,sourceName='',rows=null,report='',complete=false;
  const isCurrent=async()=>{
    const now=await get();
    return now?.id===show.id && !now.endedAt && now.playlistId===show.playlistId && now.sync===show.sync;
  };
  try {
    if (connection) {
      // Ownership must be observed before the first optional write.
      if (show.sync==='both' && !writable) {
        rows=await connection.api.readPlaylist(show.playlistId);
        complete=true;
        writable=true;
      }
      if (writable && show.sync==='both' && await isCurrent()) {
        const latest=await get();
        const desired=latest.entries.filter(row=>row.sunoId&&!Core.removed(row)&&!row.effectiveHeld).map(row=>row.sunoId);
        const result=await connection.api.reconcilePlaylist(show.playlistId,desired,{isCurrent});
        rows=result.clips;
        complete=true;
        const pending=result.missing?.length || 0;
        const requested=new Set(desired).size;
        const confirmed=requested-pending;
        report=pending ? `Suno confirmed ${confirmed} of ${requested} eligible songs. ${pending} still pending.` :
          `Suno confirmed ${confirmed} ${confirmed===1?'song':'songs'} from this queue.`;
      } else if (!rows) {
        rows=await connection.api.readPlaylist(show.playlistId);
        complete=true;
      }
    } else {
      const result=await readOpenBase(show,expand);
      if (result) {
        rows=result.tracks;sourceName=result.title;
        complete=result.total===rows.length;
        report=result.total!==null && rows.length<result.total ? `Imported ${rows.length} of ${result.total} displayed tracks. Refresh to pick up more.` :
          `${rows.length} tracks read from Suno.`;
      } else report='Open the base Suno playlist to refresh its rows. You can keep adding tracks here.';
    }
  } catch(error) {
    const result=await readOpenBase(show,false).catch(()=>null);
    if (result && !rows) {rows=result.tracks;sourceName=result.title;}
    report=Core.plain(error.message,150)+' The show queue is ready.';
  }
  await exclusive(async()=>{
    const fresh=await get();
    if (fresh?.id!==show.id || fresh.endedAt || fresh.playlistId!==show.playlistId || fresh.sync!==show.sync) return;
    const before=JSON.stringify(fresh.entries);
    const added=Core.importPlaylist(fresh,rows);
    const membership=Core.observePlaylist(fresh,rows,{complete,refresh:expand});
    if (sourceName && fresh.nameFromBase) {
      fresh.title=sourceName;fresh.playlistName=sourceName;fresh.nameFromBase=false;
    }
    fresh.writable=writable;
    fresh.sunoStatus=report || (added ? `${added} tracks imported.` : statusName(fresh));
    Core.applyFairplay(fresh);
    const changed=before!==JSON.stringify(fresh.entries) || fresh.title!==show.title;
    if (changed) ++fresh.revision;
    await save(fresh,{publish:changed});
    if (changed || membership) await updatePlayer(fresh);
  });
  lastSync=Date.now();
}

async function enrich(showId, entries) {
  const permitted = origins=>chrome.permissions.contains({origins});
  for (let index=0;index<entries.length;index+=5) {
    const results=await Promise.all(entries.slice(index,index+5).map(async row=>{
      if (row.sunoId) {
        const details = await CatnapQueueMediaResolver.resolveSuno(row.sunoId,{permits:permitted});
        return {sunoId:row.sunoId,details};
      }
      const media=Core.fromURL(row.sourceUrl);
      if (media?.provider==='rumble') return {id:row.id,details:{}};
      const details=row.youtubeId?await CatnapQueueMediaResolver.resolveYouTube(row.youtubeId,{permits:permitted}) :
        media?.page || media?.short ? await CatnapQueueMediaResolver.resolve(media,{permits:permitted}) : {};
      return {id:row.id,details};
    }));
    await exclusive(async()=>{
      const show=await get();
      if (show?.id!==showId || show.endedAt) return;
      let changed=false;
      for (const {id,sunoId,details} of results) {
        if (sunoId) {
          if (!details.title) continue;
          for (const row of show.entries.filter(entry=>entry.sunoId===sunoId&&!Core.removed(entry))) {
            if (Core.applySunoCredits(row,details)) changed=true;
          }
          continue;
        }
        const row=show.entries.find(entry=>entry.id===id&&!Core.removed(entry));
        if (!row) continue;
        if (Core.plain(details.title)) {row.title=Core.plain(details.title);changed=true;}
        if (Core.plain(details.artist)) {row.artist=Core.plain(details.artist,120);changed=true;}
        if (details.artworkUrl) {row.artworkUrl=CatnapQueueSources.publicArtwork(details.artworkUrl,row.preferredSource);changed=true;}
        const canonical=details.url && Core.fromURL(details.url);
        if (canonical?.provider===row.preferredSource) {row.sourceUrl=canonical.url;changed=true;}
      }
      if (changed) {++show.revision;await save(show);await updatePlayer(show);}
    });
  }
}

function repairSunoCredits(show,{retry=false}={}) {
  if (!show || show.replay || show.endedAt || sunoCreditTask) return;
  if (sunoCreditShow!==show.id) {
    sunoCreditShow=show.id;
    sunoCreditAttempts.clear();
  }
  const now=Date.now();
  const rows=[];
  for (const row of show.entries) {
    if (!Core.needsSunoCredits(row) || rows.length>=20) continue;
    const previous=sunoCreditAttempts.get(row.sunoId);
    if (previous===now || (!retry && previous && now-previous<300000)) continue;
    sunoCreditAttempts.set(row.sunoId,now);
    rows.push(row);
  }
  if (rows.length) sunoCreditTask=enrich(show.id,rows).catch(()=>{}).finally(()=>{sunoCreditTask=null;});
}

async function readRumbleLinks(links) {
  const unique = [...new Map(links.filter(media => media?.provider==='rumble')
    .map(media => [media.url,media])).values()];
  if (!unique.length) return links;
  const permit = origins=>chrome.permissions.contains({origins});
  const deadline = AbortSignal.timeout(6500);
  const available = new Map();
  let index = 0;
  await Promise.all(Array.from({length:Math.min(unique.length,5)},async()=>{
    while (index<unique.length && !deadline.aborted) {
      const media = unique[index++];
      const details = await CatnapQueueMediaResolver.resolve(media,{permits:permit,
        fetch:(url,options)=>fetch(url,{...options,signal:deadline})}).catch(()=>({}));
      available.set(media.url,details);
    }
  }));
  return links.map(media=>media?.provider==='rumble' ? {...media,details:available.get(media.url)} : media);
}

async function addTracks(message) {
  const active = await get();
  if (!active || active.endedAt || active.id !== message.showId) throw Error('Open Add songs on the current show.');
  const {links, unresolved} = await Core.prepareURLs(message.urls);
  const prepared = await readRumbleLinks(links);
  return exclusive(async () => {
    const show = await get();
    if (show?.id !== active.id || show.endedAt) throw Error('The show changed while checking the links. Open Add songs on the current show.');
    const result = Core.addURLs(show, prepared, message.requestor, message.rumbleArtist);
    if (!result.added.length) throw Error(unresolved.length ?
      'Suno could not resolve the share link. Try its full song URL.' : 'No supported track URL was found.');
    Core.applyFairplay(show);
    ++show.revision;
    await save(show);
    await updatePlayer(show);
    if (show.sync==='both' && result.added.some(row=>row.sunoId && !row.effectiveHeld))
      void syncSuno({id:show.id,followUp:true});
    void enrich(show.id,result.added.filter(row=>!row.sunoId)).catch(()=>{});
    return {...await view(),added:result.added.length,rejected:result.errors,unresolved};
  });
}

async function control(message) {
  if (message.action==='view') return view();
  if (message.action==='save-host-draft') {
    if (typeof message.host!=='string') throw Error('Enter a Theatre host name.');
    await chrome.storage.local.set({[HOST_DRAFT]:Core.plain(message.host,50)});
    return {ok:true};
  }
  if (message.action==='start') {await begin(message);return view();}
  if (message.action==='replay') {await beginReplay(message.source);return view();}
  const show=await get();
  if (!show) throw Error('Start a show first.');
  if (message.action==='open-stage' || message.action==='presentation') {
    const tab=show.endedAt ? Number.isInteger(show.tabId) && await chrome.tabs.get(show.tabId).catch(()=>null) : await openStage(show,{focus:message.action==='open-stage'});
    if (!tab) throw Error('Theatre is closed. Start a show to open it again.');
      if (message.action==='presentation') await CatnapCommunityOpenPresentation(tab.id);
    else if (show.endedAt) {await chrome.tabs.update(tab.id,{active:true});await chrome.windows.update(tab.windowId,{focused:true});}
    return view();
  }
  if (message.action==='end') {
    if (message.confirmed!==true || message.showId!==show.id) throw Error('Confirm ending the current show in Show controls.');
    await finalize(show);
    return view();
  }
  if (show.endedAt) throw Error('Start another show to edit its queue.');
  if (show.replay && ['sync-option','refresh','artwork'].includes(message.action))
    throw Error('Playlist sync and publishing are unavailable during local replay.');
  if (show.replay && show.mode==='lp' && message.action==='autoplay' && message.enabled)
    throw Error('Listening Party replays use manual advance.');
  if (PLAYER_ACTIONS.has(message.action)) {
    await openStage(show,{focus:false});
    if (['play','toggle','load','next','previous'].includes(message.action) &&
        !['playing','starting'].includes(show.playback?.phase)) await verifyReplayRows(show);
    await toPlayer(show,{action:message.action,entryId:message.id});
    return view();
  }
  if (message.action==='fairplay') {
    show.fairplay=message.enabled===true;
    Core.applyFairplay(show);
  } else if (message.action==='autoplay') show.autoplay=message.enabled===true;
  else if (message.action==='sync-option') {
    show.sync=message.mode==='both'?'both':'read';
  } else if (message.action==='refresh') {
    void syncSuno({id:show.id,expand:true});
    repairSunoCredits(show,{retry:true});
    return view();
  } else if (message.action==='artwork') {
    const kind=message.kind;
    if (!['cover','banner'].includes(kind) || !/^[A-Za-z0-9+/=]{30,800000}$/.test(message.image || '')) throw Error('Choose a valid cover or banner image.');
    await CatnapCommunityArchive.saveArt(show.id,{[kind]:message.image});
    ++show.artRevision;
  } else Core.edit(show,message.action,message.id,message.direction);
  ++show.revision;
  await save(show);
  if (message.action==='sync-option') void syncSuno({id:show.id,expand:true});
  await updatePlayer(show);
  return view();
}

async function observed(message,sender) {
  const show=await get(), playback=message.playback;
  if (!bound(sender,message,show) || !PLAYBACK.has(playback?.phase) || !Number.isInteger(message.revision) ||
    message.revision<=(show.playback?.revision||0)) return {ok:false};
  const entry=show.entries.find(row=>row.id===playback.current?.id && !Core.removed(row));
  const previous=show.playback;
  const ids=Array.isArray(playback.completedEntryIds)?playback.completedEntryIds.slice(0,Core.MAX_ROWS):[];
  show.playback={phase:playback.phase, revision:message.revision, current:entry?{id:entry.id}:null,
    error:Core.plain(playback.error,260),source:entry?.preferredSource||''};
  const duration=Core.finiteDuration(playback.current?.durationSeconds);
  if (duration && entry) entry.durationSeconds=duration;
  const order=JSON.stringify(show.entries.map(row=>[row.id,row.playedOrder]));
  Core.complete(show,ids);
  const completed=order!==JSON.stringify(show.entries.map(row=>[row.id,row.playedOrder]));
  if (completed || previous?.phase!==show.playback.phase || previous?.current?.id!==entry?.id || duration) ++show.revision;
  await save(show);
  if (completed) await updatePlayer(show);
  return {ok:true};
}

async function nativeControl(message,sender) {
  const show=await get();
  if (!bound(sender,message,show)) throw Error('This Theatre is no longer linked to the show.');
  if (sender.url===STAGE_PAGE) return {ok:true,data:{enabled:true,ready:true,integrity:true,permitted:false}};
  if (!['enable','block','prepare','play','pause','disable','status'].includes(message.action)) throw Error('Unknown player action.');
  const results=await chrome.scripting.executeScript({target:{tabId:sender.tab.id,frameIds:[0]},world:'MAIN',
    func:command=>{
      if (!globalThis.CatnapManagedNative) throw Error('Suno playback guard is not ready.');
      return globalThis.CatnapManagedNative.command(command);
    },args:[{action:message.action,generation:message.generation,songId:message.songId,sourceKey:message.sourceKey,restart:message.restart}]});
  return {ok:true,data:results[0]?.result};
}

async function audioTicket(message,sender) {
  const show=await get();
  if (!bound(sender,message,show)) throw Error('This player is no longer linked to the show.');
  const row=show.entries.find(entry=>entry.id===message.entryId&&!entry.effectiveHeld);
  const source=row && Core.fromURL(row.sourceUrl);
  if (!source) throw Error('This track has no usable file.');
  const result=CatnapQueueSources.isFile(source)?{audioUrl:source.url}:
    await CatnapQueueMediaResolver.resolve(source,{permits:origins=>chrome.permissions.contains({origins})});
  if (!result.audioUrl) throw Error('This provider did not provide a playable file.');
  const token=crypto.randomUUID();
  for (const [id,ticket] of tickets) if (ticket.expiresAt<Date.now()) tickets.delete(id);
  tickets.set(token,{tabId:show.tabId,showId:show.id,lease:show.bindingId,expiresAt:Date.now()+20000,
    data:source.provider==='video'?{videoUrl:result.audioUrl}:{audioUrl:result.audioUrl}});
  return {ok:true,ticket:token};
}

async function openTicket(message,sender) {
  const ticket=tickets.get(message.ticket);
  if (!ticket || sender.frameId<=0 || sender.tab?.id!==ticket.tabId ||
    sender.url!==AUDIO_PAGE+'?ticket='+message.ticket || ticket.expiresAt<Date.now()) throw Error('This file player expired.');
  tickets.delete(message.ticket);
  const show=await get();
  if (show?.id!==ticket.showId || show.bindingId!==ticket.lease || show.endedAt) throw Error('The show changed.');
  return {ok:true,...ticket.data};
}

function answer(reply,promise) {
  Promise.resolve(promise).then(reply,error=>reply({ok:false,error:Core.plain(error.message,260)||'Show control failed.'}));
  return true;
}

chrome.runtime.onMessage.addListener((message,sender,reply)=>{
  if (!message || sender.id!==chrome.runtime.id) return;
  if (message.target==='catnap-playlist-view') return answer(reply,refreshPlaylistView(message,sender));
  if (message.target==='managed-native') return answer(reply,nativeControl(message,sender));
  if (message.target==='catnap-queue-audio') return answer(reply,audioTicket(message,sender));
  if (message.target==='catnap-queue-audio-frame') return answer(reply,openTicket(message,sender));
  if (message.target==='catnap-show-observed') return answer(reply,exclusive(()=>observed(message,sender)));
  if (message.target==='catnap-show-intent' && sender.frameId===0 && stageURL(sender.url)) {
    return answer(reply,(async()=>{
      const show=await get();
      if (show?.tabId!==sender.tab?.id || show.endedAt || !PLAYER_ACTIONS.has(message.action)) return {handled:false};
      await openStage(show,{focus:false});
      await toPlayer(show,{action:message.action});
      return {handled:true};
    })());
  }
  if (message.target!=='community-queue' || sender.frameId!==0) return;
  if (stageURL(sender.url) && ['offer','open','stage-ready'].includes(message.action)) {
    if (message.action==='stage-ready') return answer(reply,Promise.resolve({ok:true}));
    if (message.action==='open') return answer(reply,openQueue(sender.tab).then(()=>({ok:true})));
    return answer(reply,(async()=>{
      const show=await get();
      // Opening Theatre itself sends an offer. Do not carry this replay's
      // linked Suno playlist into the next new show's setup.
      if (!show?.replay || show.endedAt || show.tabId!==sender.tab.id)
        await chrome.storage.session.set({[CHOICE]:sender.tab.id});
      if (message.openSetup===true && (!show || show.endedAt)) await openQueue(sender.tab);
      return {ok:true};
    })());
  }
  if (sender.url!==QUEUE_PAGE) return;
  if (message.action==='connect-suno') return answer(reply,(async()=>{
    await chrome.storage.session.remove(CONNECTOR);
    await CatnapBrowserPlaylist.connect();
    await chrome.storage.session.set({[CONNECTOR]:'browser'});
    return view();
  })());
  if (message.action==='disconnect-suno') return answer(reply,(async()=>{
    await Promise.all([CatnapBrowserPlaylist.disconnect(),chrome.storage.session.remove(CONNECTOR)]);
    return view();
  })());
  if (message.action==='add') return answer(reply,addTracks(message));
  return answer(reply,exclusive(()=>control(message)));
});

chrome.action.onClicked.addListener(tab=>{
  void CatnapPlaylist.suggest(tab).then(()=>openQueue(tab)).catch(()=>{});
});
chrome.windows.onRemoved.addListener(id=>{if(id===queuePopup)queuePopup=null;});
chrome.alarms.onAlarm.addListener(alarm=>{
  if (alarm.name!==TIMER) return;
  void publishAll();
  if (Date.now()-lastSync>=105000) void syncSuno();
});
chrome.storage.onChanged.addListener((changes,area)=>{
  const brand=area==='local' && changes[SETTINGS]?.newValue?.brand;
  if (!Core.plain(brand,50)) return;
  void exclusive(async()=>{
    const show=await get();
    if (!show || show.replay || show.endedAt || show.host===brand) return;
    show.host=Core.plain(brand,50);
    ++show.revision;
    await save(show);
  });
});
chrome.runtime.onStartup.addListener(()=>{void ensureAlarm().then(publishAll);});
chrome.runtime.onInstalled.addListener(()=>{void ensureAlarm();});
