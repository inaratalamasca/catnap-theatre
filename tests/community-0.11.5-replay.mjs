/* Catnap Community 0.11.5. Offline regression checks for local playlist replay.
 * Run node --test tests/community-0.11.5-replay.mjs with jsdom available. All
 * transport, provider, storage, event, network and tab resources are fakes. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const SCRIPT_VERSION='0.11.5';
const require=createRequire(import.meta.url);
const read=file=>readFileSync(new URL('../releases/community-0.11.5/'+file,import.meta.url),'utf8');
const {JSDOM}=require('jsdom');
const Core=require('../releases/community-0.11.5/community-queue-core.js');
const Player=require('../releases/community-0.11.5/managed-player.js');
const SHOW=Core.QUEUE_KEY, BRAND='catnap-theatre-settings-v1', DRAFT=Core.HOST_DRAFT_KEY;
const URL_BASE='chrome-extension://community/';
const playlistId='11111111-2222-4333-a444-555555555555';
const sunoId='88888888-2222-4333-a444-555555555555';
const unrelated='99999999-2222-4333-a444-555555555555';
const playlist='https://suno.com/playlist/'+playlistId;
const original='https://catnapradio.com/shows/party-1/';
const song={title:'Song',source:'suno',url:'https://suno.com/song/'+sunoId,artist:'Artist',durationSeconds:183};
const video={title:'Video',source:'youtube',url:'https://youtu.be/Abcdefgh123'};
const rumble={title:'Rumble',source:'rumble',url:'https://rumble.com/v2026-test.html',rumbleEmbedUrl:'https://rumble.com/embed/v2026/'};
const mixed={url:original,title:'A past show',hosts:'A, B',date:'2026-12-27',mode:'lp',
  streamName:'One-time stream',playlistId,skipped:2,coverUrl:original+'cover.webp?v=3',bannerUrl:original+'banner.webp',
  tracks:[{...video,state:'played',playedAt:1,playedOrder:1},{...song,state:'held'},rumble,{...song,state:'now playing'}]};
const flush=()=>new Promise(resolve=>setImmediate(resolve));

function browser({open=[],redirect=false}={}) {
  const local={[BRAND]:{schemaVersion:1,layout:'lineup',brand:'My profile'},[DRAFT]:'Saved draft'};
  const session={'catnap-community-connected':'browser'};
  const area=store=>({
    async get(keys) {return structuredClone(Object.fromEntries([keys].flat().filter(key=>key in store).map(k=>[k,store[k]])));},
    async set(update) { Object.assign(store,structuredClone(update)); },
    async remove(key) {delete store[key];}
  });
  const event=()=>({addListener(fn){this.listener=fn;}});
  const tabs=structuredClone(open), commands=[], created=[], focused=[], prohibited=[], enabled=new Map();
  const prohibitedAction=name=>async()=>{prohibited.push(name);throw Error('Unexpected '+name);};
  const chrome={
    runtime:{id:'community',getURL:file=>URL_BASE+file,getManifest:()=>JSON.parse(read('manifest.json')),
      onMessage:event(),onStartup:event(),onInstalled:event()},
    action:{onClicked:event()},alarms:{onAlarm:event(),get:async()=>({})},
    windows:{onRemoved:event(),update:async()=>{}},
    permissions:{contains:async()=>false},storage:{local:area(local),session:area(session),onChanged:event()},
    tabs:{query:async()=>structuredClone(tabs),
      async create(options) {
        created.push(structuredClone(options));
        const tab={id:100+tabs.length,windowId:8,url:redirect && options.url===playlist?'https://suno.com/login':options.url};
        tabs.push(tab);return structuredClone(tab);
      },
      async get(id){return structuredClone(tabs.find(tab=>tab.id===id));},
      async update(id,options){assert.deepEqual(structuredClone(options),{active:true});focused.push(id);}
    }
  };
  const context=vm.createContext({
    chrome,crypto,URL,URLSearchParams,TextDecoder,AbortSignal,
    fetch:prohibitedAction('fetch'),setTimeout(fn,ms){if (ms===250) queueMicrotask(fn);else prohibited.push('timer '+ms);},clearTimeout(){},
    importScripts(...files) {
      for (const file of files.filter(name=>['community-queue-core.js','queue-sources.js','catnap-playlist.js'].includes(name)))
        vm.runInContext(read(file),context,{filename:file});
    },
    CatnapCommunityArchive:{publish:prohibitedAction('publish'),saveArt:prohibitedAction('saveArt')},
    CatnapQueueMediaResolver:{resolveSuno:prohibitedAction('resolveSuno')},
    CatnapBrowserPlaylist:{isManagementTab:id=>id===8,status:async()=>({connected:true}),
      createPlaylist:prohibitedAction('create'),readPlaylist:prohibitedAction('read'),reconcilePlaylist:prohibitedAction('reconcile')},
    CatnapCommunityStage:{async ask(id,message){
      commands.push(structuredClone({id,...message}));
      if (message.target==='community-playlist-page') {
        assert.equal(message.expand,false);
        assert.equal(message.playlistId,playlistId);
        return {total:2,title:'Different playlist name',tracks:[{id:unrelated},{id:sunoId,title:'Different title'}]};
      }
      if (message.action==='status') return enabled.has(id)?{enabled:true,bindingId:enabled.get(id)}:{enabled:false};
      if (message.action==='enable') {enabled.set(id,message.show.bindingId);return {enabled:true};}
      if (message.action==='disable') {enabled.delete(id);return {enabled:false};}
      if (message.action==='update') return {updated:true};
      return {ok:true};
    }}
  });
  vm.runInContext(read('community-worker.js'),context,{filename:'community-worker.js'});
  const send=(message,sender={url:URL_BASE+'queue.html'})=>new Promise((resolve,reject)=>{
    const handled=chrome.runtime.onMessage.listener(structuredClone(message),
      {id:chrome.runtime.id,frameId:0,...sender},result=>resolve(structuredClone(result)));
    if (!handled) reject(Error('Untrusted request'));
  });
  chrome.runtime.sendMessage=send;
  const action=(name,params={})=>send({target:'community-queue',action:name,...params});
  const replay=(source=mixed)=>action('replay',{source});
  const end=()=>action('end',{confirmed:true,showId:local[SHOW].id});
  const tick=async()=>{
    chrome.alarms.onAlarm.listener({name:'catnap-community-show-sync'});
    chrome.runtime.onStartup.listener();
    await flush();
  };
  return {local,action,send,replay,end,tick,chrome,created,commands,focused,prohibited,enabled,tabs};
}

test('replay preserves mixed order and duplicate IDs, clears past playback, and keeps held rows in position',async()=>{
  assert.equal(Core.VERSION,SCRIPT_VERSION);
  const show=Core.replay(mixed,original);
  assert.equal(show.title,mixed.title);
  assert.equal(show.date,mixed.date);
  assert.equal(show.host,mixed.hosts);
  assert.equal(show.mode,'lp');
  assert.equal(show.replay.streamName,mixed.streamName);
  assert.equal(show.replay.coverUrl,mixed.coverUrl);
  assert.equal(show.replay.bannerUrl,mixed.bannerUrl);
  assert.equal(show.replay.skipped,2);
  assert.equal(show.archive.url,original);
  assert.equal(show.autoplay,false);
  assert.equal(show.fairplay,false);
  assert.equal(show.writable,false);
  assert.equal(show.sync,'read');
  assert.equal(show.playback,null);
  assert.equal(show.entries.length,4);
  assert.equal(new Set(show.entries.map(item=>item.id)).size,4);
  assert.deepEqual(show.entries.map(item=>item.title),mixed.tracks.map(item=>item.title));
  assert.deepEqual(show.entries.map(Core.played),[false,false,false,false]);
  assert.deepEqual(show.entries.map(item=>item.effectiveHeld),[false,true,false,false]);
  assert.equal(show.entries[1].durationSeconds,183);
  assert.equal(show.entries[1].artist,song.artist);
  assert.equal(Player.playback(show.entries[2]).embedUrl,rumble.rumbleEmbedUrl);
  const calls=[];
  const player=Player.create({adapter:{stopAll:async()=>{},stage:async row=>calls.push(row.id),play:async()=>calls.push('play')}});
  await player.setQueue(show.entries,{showId:show.id,mode:show.mode,autoplay:show.autoplay});
  assert.deepEqual(player.queue.map(item=>item.id),show.entries.map(item=>item.id));
  assert.deepEqual(calls,[]);
  await player.loadNext();
  assert.deepEqual(calls,[show.entries[0].id]);
  assert.equal(player.nextIndex(),2);
});

test('only an idle exact playlist tab is reused, and Suno membership never adds or renames songs',async()=>{
  const env=browser({open:[
    {id:7,url:'https://suno.com/playlist/'+unrelated},{id:8,url:playlist},
    {id:9,url:playlist,audible:true},{id:10,url:playlist},{id:11,url:playlist}]});
  env.enabled.set(10,'different-show');
  const {show,host,version}=await env.replay();
  assert.equal(version,SCRIPT_VERSION);
  assert.equal(host,'Saved draft');
  assert.equal(show.tabId,11);
  assert.equal(show.title,mixed.title);
  assert.deepEqual(show.playlistView.songIds,[sunoId]);
  assert.deepEqual(show.entries.map(row=>row.title),mixed.tracks.map(row=>row.title));
  assert.deepEqual(env.created,[]);
  assert.deepEqual(env.focused,[11]);
  assert.ok(env.commands.every(command=>[10,11].includes(command.id)));
  assert.deepEqual(env.commands.filter(msg=>msg.action).map(msg=>msg.action),['status','status','enable','update']);
  assert.equal(env.commands.find(msg=>msg.action==='enable').show.mode,'lp');
  assert.equal(env.commands.find(msg=>msg.action==='enable').show.autoplay,false);
  assert.equal(env.local[BRAND].brand,'My profile');
  assert.equal(env.local[DRAFT],'Saved draft');
  await env.send({target:'community-queue',action:'offer'},{url:playlist,tab:{id:show.tabId,url:playlist}});
  assert.equal((await env.action('view')).preferredTab,null);
  assert.deepEqual(env.prohibited,[]);
});

test('opening, editing, completion, alarms, startup, and ending never publish or alter Suno',async()=>{
  const env=browser();
  const {show}=await env.replay();
  assert.equal(env.created[0].url,playlist);
  const first=show.entries[0].id, second=show.entries[1].id;
  assert.match((await env.replay()).error,/End the current/);
  assert.equal(env.local[SHOW].id,show.id);
  for(const action of ['sync-option','refresh','artwork'])
    assert.match((await env.action(action,{mode:'both'})).error,/unavailable/);
  assert.match((await env.action('autoplay',{enabled:true})).error,/manual/);
  assert.equal((await env.action('release',{id:second})).show.entries.at(-1).id,second);
  assert.equal((await env.action('move',{id:second,direction:-1})).show.entries.at(-2).id,second);
  assert.equal((await env.action('add',{showId:show.id,urls:song.url})).added,1);
  const observed=await env.send({target:'catnap-show-observed',showId:show.id,bindingId:show.bindingId,
    revision:2,playback:{phase:'ended',current:{id:first},completedEntryIds:[first]}},
    {url:playlist,tab:{id:show.tabId}});
  assert.equal(observed.ok,true);
  assert.equal(Core.played(env.local[SHOW].entries[0]),true);
  assert.equal((await env.action('end',{showId:'stale',confirmed:true})).ok,false);
  await env.tick();
  assert.ok((await env.end()).show.endedAt);
  assert.equal(env.local['catnap-community-ending-v1'],undefined);
  assert.equal(env.local[SHOW].archive.url,original);
  await env.tick();
  assert.deepEqual(env.prohibited,[]);
  assert.equal(env.local[BRAND].brand,'My profile');
  assert.equal(env.local[DRAFT],'Saved draft');
});

test('no Suno rows, no valid playlist ID, or failed Suno navigation each select local Theatre',async()=>{
  for (const change of [{tracks:[video]},{playlistId:''},{playlistId:'bad-url'},{redirect:true}]) {
    const env=browser({redirect:change.redirect});
    delete env.local[BRAND];delete env.local[DRAFT];
    const {show,host}=await env.replay({...mixed,...change,mode:'ap'});
    assert.equal(env.created.at(-1).url,URL_BASE+'theatre.html');
    assert.equal(env.created.length,change.redirect?2:1);
    if (change.tracks) {
      assert.equal(show.replay.playlistId,playlistId);
      assert.equal(show.playlistId,'');
    }
    assert.equal(show.mode,'ap');
    assert.equal(show.autoplay,false);
    assert.equal(host,'');
    assert.equal((await env.action('autoplay',{enabled:true})).show.autoplay,true);
    await env.end();
    assert.equal((await env.action('view')).host,'');
    assert.deepEqual(env.prohibited,[]);
  }
});

test('untrusted frames, empty imports, provider mismatches, and oversized input cannot replace stored state',async()=>{
  const env=browser();
  await assert.rejects(env.send({target:'community-queue',action:'replay',source:mixed},{url:playlist,tab:{id:1}}),/Untrusted/);
  for (const variant of [{tracks:[]},{url:'https://other.com/shows/party-1/'},
      {tracks:[{...song,source:'youtube'}]},{tracks:Array(1001).fill(video)}]) {
    assert.ok((await env.replay({...mixed,...variant})).error);
    assert.equal(env.local[SHOW],undefined);
    assert.deepEqual(env.created,[]);
  }
  env.local[SHOW]=Core.create({title:'Live',host:'Host'});
  const before=structuredClone(env.local);
  assert.match((await env.replay()).error,/End the current/);
  assert.deepEqual(env.local,before);
});

test('presentation uses the imported stream name until replay ends without overwriting a saved name',async t=>{
  const {window}=new JSDOM('',{runScripts:'outside-only'});
  t.after(()=>window.close());
  const env=browser();
  window.chrome=env.chrome;
  window.eval(read('helpers.js'));
  env.local[BRAND]={...window.CatnapTheatre.defaults,brand:'My profile'};
  window.eval(read('standalone.js'));
  await flush();
  const settings=window.CatnapPresentationSettings;
  settings.replayName(mixed.streamName);
  assert.equal(settings.read().brand,mixed.streamName);
  await settings.save({...settings.read(),fontSize:27});
  assert.equal(env.local[BRAND].fontSize,27);
  assert.equal(env.local[BRAND].brand,'My profile');
  settings.replayName(null);
  assert.equal(settings.read().brand,'My profile');
});

test('Show controls preview and load run the real picker and worker with a synthetic archive response',async t=>{
  const env=browser();
  const {window}=new JSDOM(read('queue.html'),{runScripts:'outside-only',url:URL_BASE+'queue.html'});
  t.after(()=>window.close());
  window.chrome=env.chrome;
  window.TextDecoder=TextDecoder;
  const $=selector=>window.document.querySelector(selector);
  const fixture='<article class="show-feature"><h1>A party</h1><p class="hosts">Hosted by A &amp; B</p>'+
    '<p class="eyebrow"><time datetime="2026-12-24">Dec 24</time> · Listening Party · Guest radio</p>'+
    '<a class="suno-link" href="'+playlist+'"></a></article>'+
    '<div id="running-order"><ol class="tracks">'+[video,{...song,state:'Held'},rumble].map(row=>
      '<li class="track"><div class="track-credit"><strong>'+row.title+'</strong></div>'+
      '<span class="source" data-source="'+row.source+'"></span><span class="state">'+(row.state||'Played')+'</span>'+
      '<a class="track-link" href="'+row.url+'"></a></li>').join('')+'</ol></div>';
  window.fetch=async url=>new Response(url===original ? fixture :
    '<a class="show-card" href="'+original+'"><h4>A party</h4></a>',{headers:{'Content-Type':'text/html'}});
  for(const script of window.document.querySelectorAll('script[src]')) window.eval(read(script.getAttribute('src')));
  await flush();
  assert.equal($('#host').value,'Saved draft');
  $('.catnap-picker').open=true;
  $('.catnap-picker').dispatchEvent(new window.Event('toggle'));
  await flush();
  $('.catnap-list').value=original;
  $('.catnap-list').onchange();
  await flush();
  assert.match($('.catnap-picker-summary').textContent,/3 tracks/);
  assert.equal(env.local[SHOW],undefined);
  await $('.catnap-load').onclick();
  assert.equal($('#setup').hidden,true);
  assert.equal($('#heading').textContent,'A party');
  assert.match($('#mode').textContent,/Local replay · LP · 2026-12-24 · A, B/);
  assert.equal($('#archive-link').href,original);
  assert.equal($('#base-link').href,playlist);
  assert.match($('#archive-state').textContent,/stay in this browser/);
  assert.equal($('#playlist-tools').hidden,true);
  assert.equal($('#artwork').hidden,true);
  assert.equal($('#autoplay').closest('label').hidden,true);
  assert.equal($('#end').textContent,'End replay');
  assert.deepEqual([...window.document.querySelectorAll('#entries strong')].map(el=>el.textContent),['Video','Song','Rumble']);
  assert.match($('#entries li:nth-child(2)').textContent,/Held by host/);
  assert.equal($('#entries li:nth-child(2) button').disabled,true);
  assert.equal($('#entries li:first-child button').disabled,false);
  assert.deepEqual(env.prohibited,[]);
});

test('real Theatre renderer shows replay art, holds every source until Play, and mounts only the requested Suno embed',async t=>{
  const env=browser();
  await env.replay({...mixed,playlistId:''});
  const stage=env.commands.find(item=>item.action==='enable');
  const {window}=new JSDOM(read('theatre.html'),{runScripts:'outside-only',url:URL_BASE+'theatre.html'});
  t.after(()=>window.close());
  const native=[];
  window.chrome={...env.chrome,runtime:{...env.chrome.runtime,onMessage:{addListener(){}},
    async sendMessage(message){
      if (message.target==='managed-native') {
        native.push(message.action);
        return {ok:true,data:{enabled:true,ready:true,integrity:true,permitted:false}};
      }
      return {ok:true};
    }
  }};
  await flush();
  for (const script of ['helpers.js','content.js','standalone.js','queue-sources.js','community-queue-core.js',
    'queue-media-player.js','managed-player.js','managed-media.js','managed-playlist-view.js','managed-show.js'])
    window.eval(read(script));
  await flush();
  const stageMessage=(action,data={})=>window.CatnapManagedShow.receive({...stage,action,...data});
  const $=selector=>window.document.querySelector(selector);
  await stageMessage('enable');
  assert.equal($('.ct-brand-main').textContent,mixed.streamName);
  assert.equal($('.ct-song-title').textContent,mixed.title);
  assert.match($('.ct-artist').textContent,/A, B · 2026-12-27/);
  assert.equal($('.ct-art').src,mixed.coverUrl);
  assert.equal($('.ct-managed-lineup button:nth-of-type(2)').disabled,true);
  assert.equal($('iframe'),null);
  await stageMessage('load',{entryId:stage.show.entries[3].id});
  assert.equal($('.ct-song-title').textContent,song.title);
  assert.equal($('iframe'),null);
  assert.ok(native.every(action=>['enable','block'].includes(action)));
  const start=stageMessage('play');
  await flush();
  const frame=$('iframe');
  assert.equal(frame.src,'https://suno.com/embed/'+sunoId);
  window.dispatchEvent(new window.MessageEvent('message',{origin:'https://suno.com',source:frame.contentWindow,
    data:{target:'catnap-community-suno-frame',type:'playing'}}));
  assert.equal((await start).playback.phase,'playing');
  await stageMessage('disable');
  assert.equal($('.ct-brand-main').textContent,'My profile');
  assert.equal($('iframe'),null);
});

test('the linked Theatre uses a verified native song only after explicit Play',async t=>{
  const env=browser();
  await env.replay();
  const {window}=new JSDOM('<main><div role="group"><a href="'+song.url+'">Song</a>'+
    '<button aria-label="Play">Play</button></div></main>',{runScripts:'outside-only',url:playlist});
  t.after(()=>window.close());
  const actions=[];
  let selected=false;
  window.document.querySelector('button').onclick=()=>{
    const link=window.document.createElement('a');
    link.setAttribute('aria-label','Playbar: Title for Song');
    link.href=song.url;
    window.document.body.append(link);
    selected=true;
  };
  window.chrome={...env.chrome,runtime:{...env.chrome.runtime,onMessage:{addListener(){}},
    async sendMessage(message){
      if (message.target!=='managed-native') return {ok:true};
      const {action,songId}=message;
      actions.push(action);
      const data={enabled:true,ready:true,integrity:true,permitted:false,nativeAudio:null};
      if (action==='prepare') Object.assign(data,{preparing:true,prepareSongId:songId});
      if (action==='status' && selected) data.nativeAudio={sourceKey:'blob:https://suno.com/mock-audio',readyState:3};
      if (action==='play') {
        assert.equal(songId,sunoId);
        assert.equal(message.sourceKey,'blob:https://suno.com/mock-audio');
        data.permitted=true;
      }
      return {ok:true,data};
    }
  }};
  await flush();
  for (const script of ['helpers.js','content.js','standalone.js','queue-sources.js','community-queue-core.js',
    'queue-media-player.js','managed-player.js','managed-media.js','managed-playlist-view.js','managed-show.js'])
    window.eval(read(script));
  const api=window.CatnapManagedShow;
  const start=env.commands.find(item=>item.action==='enable');
  await api.receive(start);
  await api.receive(env.commands.find(item=>item.action==='update'));
  await api.receive({...start,action:'load',entryId:start.show.entries[3].id});
  assert.equal(selected,false);
  assert.ok(actions.every(action=>['enable','block'].includes(action)));
  assert.equal((await api.receive({...start,action:'play'})).playback.phase,'playing');
  assert.equal(selected,true);
  assert.deepEqual(actions.slice(-3),['prepare','status','play']);
  assert.equal(window.document.querySelector('iframe'),null);
  await api.receive({...start,action:'disable'});
});
