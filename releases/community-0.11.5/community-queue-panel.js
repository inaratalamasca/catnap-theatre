/* Catnap Community 0.11.5. Choose public playlists and edit local replays.
 * Keep live publishing and connection controls separate from replay controls. */
(() => {
  'use strict';
  const SCRIPT_VERSION='0.11.5';
  const $=id=>document.getElementById(id);
  const Sources=CatnapQueueSources;
  const Core=CatnapCommunityQueue;
  const send=async(action,extra={})=>{
    const answer=await chrome.runtime.sendMessage({target:'community-queue',action,...extra});
    if (!answer || answer.error) throw Error(answer?.error || 'The show controls did not respond.');
    return answer;
  };
  let state=null,busy=false,initialized=false,version=SCRIPT_VERSION,queueSignature='',hostEdit=0;
  const mode=()=>document.querySelector('input[name=setup-mode]:checked')?.value || 'queue';

  function notice(message='',error=false) {
    $('notice').textContent=message;
    $('notice').hidden=!message;
    $('notice').dataset.error=String(error);
  }
  function settings() {
    const selected=mode(),connection=!!state?.suno;
    $('existing-settings').hidden=selected!=='existing';
    $('new-settings').hidden=selected!=='new';
    $('new-mode').disabled=!connection || busy;
    $('name-setting').hidden=selected==='existing';
    $('show-title').required=selected!=='existing';
    $('name-label').textContent=selected==='new'?'New playlist name':'Show name';
    $('setup-sync-wrap').hidden=selected==='queue' || !connection;
    $('connection-status').textContent=state?.suno==='browser'?'Signed-in Suno browser controls verified.':'Optional. Read-only playlists and the local queue are ready to use.';
    $('disconnect').hidden=!connection;
    $('connect-browser').disabled=busy || state?.suno==='browser';
    $('start-action').disabled=busy || selected==='new'&&!connection;
  }

  function button(text,action,id,label,disabled=false,direction) {
    const element=document.createElement('button');
    element.type='button';element.textContent=text;
    element.disabled=disabled;
    if (label) {element.title=label;element.setAttribute('aria-label',label);}
    element.onclick=()=>run(action,{id,direction});
    return element;
  }

  function renderQueue(show,rows) {
    const loaded=Core.inUse(show);
    const playlistIds=Core.playlistView(show)?.songIds || [];
    const signature=JSON.stringify([show.endedAt,loaded,show.playback?.phase,rows,playlistIds]);
    if (signature===queueSignature) return;
    queueSignature=signature;
    const confirmed=new Set(playlistIds);
    const fragment=document.createDocumentFragment();
    rows.forEach((entry,index)=>{
      const row=document.createElement('li');
      row.className='track-row';
      row.dataset.current=String(show.playback?.current?.id===entry.id);
      const identity=document.createElement('div');
      identity.className='credit';
      const order=document.createElement('span');order.className='order';order.textContent=String(index+1).padStart(2,'0');
      const title=document.createElement('strong');title.textContent=entry.title;
      identity.append(order,title,Sources.badge(document,entry)||'');
      const detail=document.createElement('small');
      detail.textContent=[entry.artist,entry.rumbleChannel&&'Rumble channel · '+entry.rumbleChannel,
        confirmed.has(entry.sunoId)&&'In Suno playlist',
        entry.requestor&&'Requested by '+entry.requestor,
        Core.played(entry)?'Played':entry.effectiveHoldReason||'Ready'].filter(Boolean).join(' · ');
      identity.append(detail);
      row.append(identity);
      if (!show.endedAt) {
        const actions=document.createElement('div');actions.className='actions';
        const editable=loaded!==entry.id && !Core.played(entry);
        actions.append(button('Load','load',entry.id,'Load '+entry.title,entry.effectiveHeld));
        if (editable) actions.append(
          button('↑','move',entry.id,'Move up '+entry.title,index===0,-1),
          button('↓','move',entry.id,'Move down '+entry.title,index===rows.length-1,1),
          entry.effectiveHeld ? button('Release','release',entry.id,'Release '+entry.title) : button('Hold','hold',entry.id,'Hold '+entry.title),
          button('Remove','remove',entry.id,'Remove '+entry.title)
        );
        row.append(actions);
      }
      fragment.append(row);
    });
    $('entries').replaceChildren(fragment);
  }

  const displayPhase={
    playing:'Playing',paused:'Paused',starting:'Starting',ready:'Loaded',loading:'Loading',
    ended:'Track finished',error:'Playback needs attention',idle:'Ready',
  };
  function paint(next) {
    state=next;
    version=next.version || version;
    $('edition').textContent='Catnap Theatre Community '+version;
    const show=next.show, active=!!show&&!show.endedAt;
    const replay=show?.replay;
    $('setup').hidden=active;
    $('connection').hidden=$('mcp-test').hidden=!!replay && active;
    $('on-show').hidden=!show;
    $('open-stage').hidden=!show || !!show.endedAt && !Number.isInteger(show.tabId);
    if (!hostEdit) $('host').value=next.host || '';
    const selector=$('open-playlist'), selected=selector.value;
    const choices=[new Option('Paste a link below',''),...next.playlists.map(tab=>new Option(tab.title,tab.tabId))];
    if (selector.options.length!==choices.length || choices.some((item,i)=>selector.options[i]?.value!==item.value || selector.options[i]?.text!==item.text))
      selector.replaceChildren(...choices);
    if (selected && choices.some(option=>option.value===selected)) selector.value=selected;
    else if (!initialized && next.preferredTab!==null && choices.some(option=>option.value===String(next.preferredTab))) {
      selector.value=String(next.preferredTab);
      document.querySelector('[name=setup-mode][value=existing]').checked=true;
    }
    initialized=true;
    if (mode()==='new'&&!next.suno) document.querySelector('[name=setup-mode][value=queue]').checked=true;
    settings();
    if (!show) return;
    $('heading').textContent=show.title;
    $('mode').textContent=replay ? [show.endedAt?'Replay ended':'Local replay',show.mode.toUpperCase(),
      replay.date,replay.hosts].filter(Boolean).join(' · ') :
      show.endedAt?'Show ended':show.playlistId?'Suno playlist + managed queue':'Queue only';
    $('phase').textContent=displayPhase[show.playback?.phase] || 'Ready';
    const entry=show.entries.find(row=>row.id===show.playback?.current?.id);
    $('current').textContent=entry ? [entry.title,Sources.labels[entry.preferredSource]].filter(Boolean).join(' · ') : 'Choose a track';
    $('fairplay').checked=show.fairplay;
    $('autoplay').checked=show.autoplay;
    $('play').textContent=['starting','playing'].includes(show.playback?.phase)?'Pause':'Play';
    $('play').disabled=!active || !show.entries.some(row=>!row.effectiveHeld);
    for(const id of ['previous','next','stop','fairplay','autoplay','add-open','end']) $(id).disabled=!active;
    $('autoplay').closest('label').hidden=!!replay && show.mode==='lp';
    $('presentation').disabled=!active&&!Number.isInteger(show.tabId);
    $('playlist-tools').hidden=!!replay || !show.playlistId || !active;
    $('artwork').hidden=!!replay || !active;
    $('sync').value=show.sync;
    $('suno-status').textContent=show.sunoStatus || (show.playlistId?'The queue can use the base playlist read-only.':'');
    $('archive-link').hidden=!show.archive?.url;
    $('archive-link').textContent=replay?'Original Catnap playlist ↗':'Open show playlist ↗';
    if (show.archive.url) $('archive-link').href=show.archive.url;
    const linkedPlaylist=show.playlistId || replay?.playlistId;
    $('base-link').hidden=!linkedPlaylist;
    if (linkedPlaylist) $('base-link').href='https://suno.com/playlist/'+linkedPlaylist;
    const publish=show.archive?.status;
    $('archive-state').textContent=replay ? [
      'Queue changes stay in this browser.',
      replay.skipped ? replay.skipped+' skipped.' : '',
      active && show.entries.some(row=>row.sunoId) ?
        show.playlistId && !replay.localStage ? 'Suno uses matching playlist rows or its embedded player.' :
          'Suno uses its embedded player.' : ''
    ].filter(Boolean).join(' ') : publish==='archived'?'Playlist archived':
      publish==='live'?'Show playlist is live':publish==='retrying'?
      'Show playlist will retry. Local queue changes are saved.':'Preparing the show playlist…';
    $('stage-notice').hidden=!active || !show.stageNotice;
    $('stage-notice').textContent=show.stageNotice || '';
    $('end').textContent=$('end-confirm').textContent=replay?'End replay':'End show';
    $('end-heading').textContent=replay?'End this replay?':'End this show?';
    $('end-message').textContent=replay?'Playback stops. The original Catnap and Suno playlists stay unchanged.':
      'Playback stops and the current running order is archived.';
    const rows=show.entries.filter(row=>!Core.removed(row) || Core.played(row));
    const held=rows.filter(row=>row.effectiveHeld&&!Core.played(row)).length;
    $('count').textContent=`${rows.length} ${rows.length===1?'track':'tracks'}${held?' · '+held+' held':''}`;
    $('empty').hidden=!!rows.length;
    renderQueue(show,rows);
  }

  async function run(action, data={}, {silent=false}={}) {
    if (busy) return null;
    busy=true;settings();
    if (!silent) notice();
    try {
      const next=await send(action,data);
      if (next.version) paint(next);
      return next;
    } catch (error) {notice(error.message,true);return null;}
    finally {busy=false;settings();}
  }
  for (const input of document.querySelectorAll('[name=setup-mode]')) input.onchange=settings;
  CatnapPlaylistPicker.mount($('catnap-playlist'),{
    buttonLabel:'Open in Theatre',
    onSuggest(){
      if(state?.show && !state.show.endedAt){
        notice('Finish the current show before opening another Catnap playlist.');
        return false;
      }
    },
    async onLoad(source) {
      if (busy) throw Error('Wait for the current show action to finish.');
      busy=true;settings();notice();
      try { paint(await send('replay',{source})); }
      finally { busy=false;settings(); }
    }
  });
  $('host').addEventListener('input',()=>{
    ++hostEdit;
    void send('save-host-draft',{host:$('host').value}).catch(error=>notice(error.message,true));
  });
  $('start').onsubmit=async event=>{
    event.preventDefault();
    const submittingHost=hostEdit;
    const next=await run('start',{mode:mode(),host:$('host').value,tabId:Number($('open-playlist').value),
      playlistURL:$('playlist-url').value,title:$('show-title').value,visibility:$('visibility').value,
      sync:$('setup-sync').checked?'both':'read'});
    if (next && hostEdit===submittingHost) {
      hostEdit=0;
      $('host').value=next.host;
    }
  };
  for (const id of ['previous','next','stop','presentation','refresh']) $(id).onclick=()=>run(id);
  const endDialog=$('end-dialog');
  let endingShowId;
  $('end').onclick=()=>{
    if (busy || !state?.show || state.show.endedAt) return;
    endingShowId=state.show.id;
    endDialog.returnValue='';
    endDialog.showModal();
  };
  endDialog.addEventListener('close',()=>{
    if (endDialog.returnValue==='end') void run('end',{showId:endingShowId,confirmed:true});
  });
  $('open-stage').onclick=()=>run('open-stage');
  $('play').onclick=()=>run('toggle');
  $('autoplay').onchange=()=>run('autoplay',{enabled:$('autoplay').checked});
  $('fairplay').onchange=()=>run('fairplay',{enabled:$('fairplay').checked});
  $('sync').onchange=()=>run('sync-option',{mode:$('sync').value});
  $('disconnect').onclick=()=>run('disconnect-suno');
  $('connect-browser').onclick=()=>run('connect-suno',{method:'browser'});
  function paintMcp(result) {
    $('test-mcp').disabled=result.running;
    $('mcp-test-status').textContent=result.text;
  }
  function mcpError(error) { paintMcp({running:false,text:error.message}); }
  $('test-mcp').onclick=()=>{
    paintMcp({running:true,text:'Starting the MCP check…'});
    void CatnapSunoMcpCheck.run().then(paintMcp,mcpError);
  };
  $('mcp-test').addEventListener('toggle',()=>{
    if ($('mcp-test').open) void CatnapSunoMcpCheck.status().then(paintMcp,mcpError);
  });
  $('add-open').onclick=()=>{$('add-feedback').textContent='';$('add-dialog').showModal();$('urls').focus();};
  $('add-close').onclick=()=>$('add-dialog').close();
  $('urls').addEventListener('input',()=>{
    const links=$('urls').value.trim().split(/\s+/);
    const singleRumble=links.length===1 && Core.fromURL(links[0].replace(/^<(.+)>$/, '$1'))?.provider==='rumble';
    $('rumble-credit-field').hidden=!singleRumble;
  });
  $('add').onsubmit=async event=>{
    event.preventDefault();
    const urls=$('urls').value.trim();
    const options=chrome.runtime.getManifest().optional_host_permissions;
    const origins=[...new Set(urls.split(/\s+/).flatMap(link=>{
      const media=Core.fromURL(link);
      return media?Sources.metadataOrigins(media).filter(origin=>options.includes(origin)):[];
    }))];
    if (origins.length) await chrome.permissions.request({origins}).catch(()=>false);
    $('add-submit').disabled=true;
    const result=await run('add',{urls,requestor:$('requestor').value,showId:state?.show?.id,
      rumbleArtist:$('rumble-credit-field').hidden?'':$('rumble-credit').value});
    $('add-submit').disabled=false;
    if (!result) {$('add-feedback').textContent=$('notice').textContent;return;}
    $('urls').value='';
    $('requestor').value='';
    $('rumble-credit').value='';
    $('rumble-credit-field').hidden=true;
    $('add-dialog').close();
    const skipped=result.rejected.length ? ' · skipped '+(result.rejected.length===1?'link ':'links ')+result.rejected.join(', ') : '';
    const retry=result.unresolved.length ? '. For unresolved Suno share links, try the full song URL.' : '';
    notice(result.added+' added'+skipped+retry);
  };
  for(const kind of ['cover','banner']) $(kind).onchange=async event=>{
    const file=event.target.files[0];
    event.target.value='';
    if(!file) return;
    try {
      const image=await CatnapArchiveArtwork.encode(file,kind==='banner'?1600:1000);
      const saved=await run('artwork',{kind,image});
      if (saved) notice((kind==='cover'?'Cover':'Banner')+' saved. The show page will update.');
    } catch(error) {notice(error.message,true);}
  };
  chrome.storage.onChanged.addListener((updates,area)=>{
    if(!busy && state && area==='local' && updates[Core.QUEUE_KEY])
      paint({...state,show:updates[Core.QUEUE_KEY].newValue});
    if(area==='session' && updates['catnap-community-mcp-check']?.newValue) {
      paintMcp(updates['catnap-community-mcp-check'].newValue);
    }
  });
  const refresh=()=>{if(!busy && !$('add-dialog').open && !endDialog.open) void send('view').then(paint,()=>{});};
  setInterval(refresh,3500);
  send('view').then(paint,error=>notice(error.message,true));
})();
