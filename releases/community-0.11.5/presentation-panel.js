/* Catnap persistent presentation controls, version 0.11.5. Prefill the replay show screens.
 * This window sends presentation commands to its fixed source tab. Settings
 * and overlays are applied by the same handlers used by the inline Theatre UI.
 * Report linked playback errors to the Host status lights.
 */
(() => {
  'use strict';
  const SCRIPT_VERSION='0.11.5';
  const {settings,defaults}=globalThis.CatnapTheatre;
  const control=new URLSearchParams(location.search).get('control');
  const $=id=>document.getElementById(id);
  let buildVersion=SCRIPT_VERSION,edition='DEVELOPMENT';
  try{
    const manifest=chrome.runtime.getManifest?.();
    if(typeof manifest?.version==='string'&&/^\d+(?:\.\d+){1,3}$/.test(manifest.version))buildVersion=manifest.version;
    if(manifest?.name==='Catnap Theatre Community')edition='COMMUNITY';
  }catch{/* A retired context uses the bundled version. */}
  $('build-label').textContent='CATNAP THEATRE · '+edition+' '+buildVersion;
  let current=null,busy=0,uploading=false,refreshing=false,presetKey='',recentKey='',lastOpen=null,refreshFailed=false;
  let lastStatus={text:'Linking to your Suno tab…',error:false,neutral:true};
  let operations=Promise.resolve(),mutationEpoch=0;
  const panelColorFields=['playlistColor','artworkColor','lyricsColor'];
  const appearanceFields=['brandColor',...panelColorFields];
  const appearancePercentFields=['logoScale','brandScale','playbackBarOpacity'];
  const barCountFields={bars:'visualizerBarCount','fine-bars':'visualizerFineBarCount'};
  const visualIds=['auto-scroll','reload-lyrics','video-enabled','banner-text','overlay-file','recent','forget-files',
    'placement','expiry','overlay-fit','overlay-scale','overlay-wipe','show-overlay','clear-overlay',
    'quick-wipe','quick-reset','logo-file','background-file','clear-images'];
  const stageMap=CatnapStageMap.mount($('quick-stage-map'),slot=>run(()=>send('stage-enable',{
    slot,enabled:!current?.visualStages?.available?.includes(slot)
  })),{toggle:true});
  for(const [slot,name] of Object.entries(CatnapStageLayout.names))$('placement').add(new Option(name,slot));
  $('placement').value='artwork';
  function paintStatus() {
    const box=$('status'),known=Boolean(current?.playbackLabel);
    const mode=current?.connected===true&&known?current.playbackLabel:'Mode unavailable';
    const playbackError=current?.connected===true&&current.playbackMode!=='suno'&&typeof current.playbackError==='string'?current.playbackError.trim().slice(0,240):'';
    globalThis.CatnapHostControlLights?.setPlaybackWarning(current?.connected===false||refreshFailed||!!playbackError);
    const error=lastStatus.error||!!playbackError;
    const ready=!error&&!lastStatus.neutral&&current?.connected===true&&current.open===true&&known;
    box.classList.toggle('error',error);box.classList.toggle('ready',ready);
    box.dataset.state=error?'error':ready?'ready':'neutral';
    const heading=document.createElement('strong');heading.className='ct-control-mode';heading.textContent=mode;
    const message=document.createElement('span');message.textContent=playbackError?'Playback: '+playbackError+(lastStatus.error?' · '+lastStatus.text:''):lastStatus.text;box.replaceChildren(heading,message);
  }
  const status=(text,error=false,neutral=false)=>{lastStatus={text,error,neutral};paintStatus();};
  $('media-controls').onclick=async()=>{try{await send('open-media');}catch(error){status(error.message||'Media board unavailable.',true);}};
  $('quick-visuals').onclick=()=>{
    const heading=$('quick-visuals-title');
    heading.scrollIntoView({block:'start'});
    heading.focus({preventScroll:true});
  };
  async function send(action,details={}) {
    const result=await chrome.runtime.sendMessage({target:'presentation-worker',control,action,...details});
    if(!result)throw Error('The linked Suno tab is unavailable. Reopen controls from Theatre.');
    if(result.error)throw Error(result.error);
    return result;
  }
  function value(id,next,property='value') {const input=$(id);if(document.activeElement!==input)input[property]=next;}
  function paint(next) {
    current=next;paintStatus();
    $('source').textContent='Linked Theatre · '+(next.sourceTitle||'Catnap Theatre');
    const prefs=next.settings;
    for(const name of ['layout','brand','background'])value(name,prefs[name]);
    for(const name of appearanceFields)value(name,prefs[name]??defaults[name]);
    for(const name of appearancePercentFields){
      value(name,String(prefs[name]??defaults[name]));
      $(name+'-value').textContent=$(name).value+'%';
    }
    value('stripTags',prefs.stripTags,'checked');$('font-value').textContent=prefs.fontSize+' px';
    value('hideTrackCredits',prefs.hideTrackCredits===true,'checked');
    value('hideArtwork',prefs.hideArtwork===true,'checked');
    value('visualizerEnabled',prefs.visualizerEnabled!==false,'checked');
    const opacity=Math.round((Number.isFinite(prefs.visualizerOpacity)?prefs.visualizerOpacity:.20)*100);
    const strength=Math.round((prefs.visualizerStrength||1)*100);
    const style=prefs.visualizerStyle??defaults.visualizerStyle;
    const countField=barCountFields[style];
    const palette=prefs.visualizerPalette??defaults.visualizerPalette;
    value('visualizerStyle',style);
    value('visualizerPalette',palette);
    $('visualizer-bar-settings').hidden=!countField;
    if(countField){
      value('visualizerBarCount',String(prefs[countField]??defaults[countField]));
      $('visualizer-bar-count-value').textContent=$('visualizerBarCount').value;
    }
    $('visualizer-tint-settings').hidden=palette!=='custom';
    value('visualizerOpacity',String(opacity));$('visualizer-opacity-value').textContent=opacity+'%';
    value('visualizerStrength',String(strength));$('visualizer-strength-value').textContent=strength+'%';
    value('visualizerTint',prefs.visualizerTint||'#9d80d4');
    for(const id of ['visualizerStyle','visualizerBarCount','visualizerPalette','visualizerOpacity','visualizerStrength','visualizerTint','visualizer-reset-tint'])$(id).disabled=prefs.visualizerEnabled===false;
    const visualizer=next.visualizer||{};
    const preview=$('art-palette-info');
    preview.hidden=!['artwork','scene'].includes(palette)||prefs.visualizerEnabled===false||visualizer.state==='reduced-motion';
    if(!preview.hidden){
      const source=visualizer.paletteSource, strip=$('art-palette-strip');
      const colours=(Array.isArray(visualizer.paletteColors)?visualizer.paletteColors:[])
        .filter(colour=>typeof colour==='string'&&/^#[0-9a-f]{6}$/i.test(colour)).slice(0,3);
      const live=colours.length>=2;
      strip.style.backgroundImage='linear-gradient(90deg, '+(live?colours.join(', '):'#9d80d4, #68d4c2')+')';
      strip.title=live?colours.join(' · '):'Catnap';
      $('art-palette-label').textContent=source==='poster'?'Matching show poster':
        source==='scene'?(palette==='scene'?'Matching artist background':'Using background · no readable cover'):
        source==='cover'?(palette==='artwork'?'Matching song cover':'Using song cover · no readable background'):
        source==='catnap'?'Catnap colours · waiting for readable art':'Waiting for Theatre…';
    }
    const visualizerReason=typeof visualizer.reason==='string'?visualizer.reason.trim().slice(0,180):'';
    $('visualizer-status').textContent=prefs.visualizerEnabled===false?'Background visualizer is off.':
      visualizer.state==='reduced-motion'?'Paused by your reduced-motion preference.':
      visualizer.source==='motion'?'Following playback and player volume when available.':
      visualizer.source==='none'||!visualizer.source?visualizerReason||'Waiting for music.':
      visualizer.state==='quiet'?'Music is quiet.':'Reacting to audio levels.';
    for(const id of visualIds)$(id).disabled=!next.open||uploading;
    stageMap.paint(next.visualStages,!next.open||uploading);
    $('reload-lyrics').disabled=!next.open||next.reloadDisabled||uploading;
    $('auto-scroll').setAttribute('aria-pressed',String(next.autoScroll));
    const visual=next.visual||{};
    value('video-enabled',visual.videoEnabled??true,'checked');
    value('banner-text',visual.bannerText||'');
    value('placement',CatnapStageLayout.placement(visual.placement,prefs.layout));value('expiry',visual.expiry||'15');
    value('overlay-fit',visual.overlayFit||'contain');value('overlay-scale',visual.overlayScale||'100');
    value('overlay-wipe',visual.overlayWipe===true,'checked');
    const key=JSON.stringify(next.presets);
    if(key!==presetKey){presetKey=key;$('presets').replaceChildren();next.presets.forEach((label,index)=>{const button=document.createElement('button');button.type='button';button.textContent=label;button.onclick=()=>run(()=>send('preset',{index}));$('presets').appendChild(button);});}
    for(const button of $('presets').children)button.disabled=!next.open||uploading;
    const recent=JSON.stringify(next.recent);
    if(recent!==recentKey){recentKey=recent;$('recent').replaceChildren();for(const item of next.recent){const option=document.createElement('option');option.value=item.value;option.textContent=item.label;$('recent').appendChild(option);}}
    value('recent',visual.recent||'');
    $('visual-status').textContent=next.open?(next.visualStatus||'Local media stays in the linked Suno tab.'):'Open Theatre in the linked Suno tab to use visual controls.';
  }
  function run(task,message='Updated Theatre.') {
    mutationEpoch++;
    busy++;status('Updating Theatre…',false,true);
    // A queued task reads current only after the preceding reply has repainted
    // it. This preserves rapid font increments and blur→Show overlay ordering.
    const pending=operations.then(async()=>{
      try{const result=await task();if(result.settings)paint(result);status(message,false,busy>1);return result;}
      catch(error){status(error.message||'Could not update Theatre.',true);return null;}
      finally{busy--;}
    });
    operations=pending.catch(()=>{});
    return pending;
  }
  function changeSetting(id,getValue,settingName=()=>id) {
    $(id).addEventListener('change',()=>{
      const name=settingName();
      if(!current||!name)return;
      const value=getValue();
      void run(()=>send('set-settings',{settings:settings({...current.settings,[name]:value})}),'Settings saved.');
    });
  }
  for(const name of ['layout','brand','background','visualizerStyle','visualizerPalette','visualizerTint'])changeSetting(name,()=>$(name).value);
  for(const name of appearanceFields)changeSetting(name,()=>$(name).value);
  for(const name of appearancePercentFields){
    changeSetting(name,()=>Number($(name).value));
    $(name).addEventListener('input',()=>{$(name+'-value').textContent=$(name).value+'%';});
  }
  $('reset-panel-colors').onclick=()=>{
    if(!current)return;
    void run(()=>{
      const restored={...current.settings};
      for(const name of panelColorFields)restored[name]=defaults[name];
      return send('set-settings',{settings:settings(restored)});
    },'Default panel colours restored.');
  };
  changeSetting('stripTags',()=>$('stripTags').checked);
  changeSetting('hideTrackCredits',()=>$('hideTrackCredits').checked);
  changeSetting('hideArtwork',()=>$('hideArtwork').checked);
  changeSetting('visualizerEnabled',()=>$('visualizerEnabled').checked);
  changeSetting('visualizerBarCount',()=>Number($('visualizerBarCount').value),()=>barCountFields[$('visualizerStyle').value]);
  $('visualizerBarCount').addEventListener('input',()=>{$('visualizer-bar-count-value').textContent=$('visualizerBarCount').value;});
  changeSetting('visualizerOpacity',()=>Number($('visualizerOpacity').value)/100);
  changeSetting('visualizerStrength',()=>Number($('visualizerStrength').value)/100);
  $('visualizerOpacity').addEventListener('input',()=>{$('visualizer-opacity-value').textContent=$('visualizerOpacity').value+'%';});
  $('visualizerStrength').addEventListener('input',()=>{$('visualizer-strength-value').textContent=$('visualizerStrength').value+'%';});
  $('visualizer-reset-tint').onclick=()=>current&&run(()=>send('set-settings',{settings:settings({...current.settings,visualizerPalette:defaults.visualizerPalette,visualizerTint:''})}),'Default colours restored.');
  for(const [id,delta] of [['font-down',-2],['font-up',2]])$(id).onclick=()=>current&&run(()=>send('set-settings',{settings:settings({...current.settings,fontSize:current.settings.fontSize+delta})}),'Lyrics size updated.');
  $('reset').onclick=()=>run(()=>send('set-settings',{settings:{...defaults}}),'Settings reset.');
  const field=(id,name,property='value')=>$(id).addEventListener('change',()=>{const value=$(id)[property];void run(()=>send('field',{name,value}));});
  field('video-enabled','videoEnabled','checked');field('banner-text','bannerText');field('placement','placement');field('expiry','expiry');field('recent','recent');
  field('overlay-fit','overlayFit');field('overlay-scale','overlayScale');field('overlay-wipe','overlayWipe','checked');
  $('quick-wipe').onclick=()=>run(()=>send('stage-wipe'),'Wipe triggered.');
  $('quick-reset').onclick=()=>run(()=>send('stage-reset',{wipe:true}),'Visual stages reset.');
  $('auto-scroll').onclick=()=>run(()=>send('field',{name:'autoScroll',value:!current?.autoScroll}),'Lyric following updated.');
  for(const [id,name] of [['reload-lyrics','reloadLyrics'],['clear-images','clearImages'],['forget-files','forgetFiles'],['show-overlay','showOverlay'],['clear-overlay','clearOverlay']])$(id).onclick=()=>run(()=>send('button',{name}),id==='reload-lyrics'?'Requested current-song lyrics.':'Updated Theatre.');
  $('export').onclick=()=>{
    if(!current)return;
    const url=URL.createObjectURL(new Blob([JSON.stringify(current.settings,null,2)],{type:'application/json'}));
    const link=document.createElement('a');link.href=url;link.download='catnap-theatre-settings.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),30000);if(!lastStatus.error)status('Settings file saved.');
  };
  $('import').onchange=async event=>{
    const file=event.target.files[0];if(!file)return;
    await run(async()=>{if(file.size>16000)throw Error('This settings file is too large.');return send('set-settings',{settings:settings(JSON.parse(await file.text()))});},'Settings loaded.');
    event.target.value='';
  };
  async function uploadFile(file,kind) {
    if(!file||uploading)return;
    mutationEpoch++;
    uploading=true;status('Loading local file…',false,true);document.body.dataset.uploading='true';if(current)paint(current);
    const id=crypto.randomUUID();
    try{
      await send('file-begin',{id,kind,name:file.name,type:file.type,size:file.size});
      const chunkSize=256*1024;
      for(let offset=0;offset<file.size;offset+=chunkSize){
        const bytes=new Uint8Array(await file.slice(offset,offset+chunkSize).arrayBuffer());
        let binary='';for(let index=0;index<bytes.length;index+=8192)binary+=String.fromCharCode(...bytes.subarray(index,index+8192));
        await send('file-chunk',{id,data:btoa(binary)});
        status('Loading local file… '+Math.round(Math.min(file.size,offset+chunkSize)/file.size*100)+'%',false,true);
      }
      paint(await send('file-finish',{id}));
      status(kind==='overlay'?'Local file ready. Choose Show overlay.':'Local image applied to Theatre.');
    }catch(error){await send('file-cancel',{id}).catch(()=>{});status(error.message||'Could not load the local file.',true);}
    finally{uploading=false;document.body.dataset.uploading='false';if(current)paint(current);}
  }
  for(const [id,kind] of [['logo-file','logo'],['background-file','background'],['overlay-file','overlay']])$(id).onchange=event=>{const file=event.target.files[0];void uploadFile(file,kind);event.target.value='';};
  async function refresh() {
    if(refreshing||busy||uploading)return;
    const epoch=mutationEpoch;
    refreshing=true;
    // A reply can arrive after an edit has already completed. Discard that old
    // snapshot so the next queued edit cannot resend preferences it has undone.
    try{const next=await send('state');if(epoch!==mutationEpoch||busy||uploading)return;paint(next);if(next.connected!==true||!next.playbackLabel){status('The linked Theatre status is not ready.',false,true);refreshFailed=true;}else{if(!next.open)status('Theatre is closed. Saved settings are still available.',false,true);else if(lastOpen!==true||refreshFailed)status('Theatre controls are ready.');refreshFailed=false;}lastOpen=next.open;}
    catch(error){if(epoch===mutationEpoch&&!busy&&!uploading){refreshFailed=true;if(current)current={...current,connected:false};status(error.message||'The linked Suno tab is unavailable.',true);}}
    finally{refreshing=false;}
  }
  globalThis.CatnapPresentationPanel={send,status};
  document.documentElement.dataset.catnapPresentationVersion=SCRIPT_VERSION;paintStatus();
  void refresh();setInterval(refresh,1000);
  let scenePoster='';
  $('scene-poster').onchange=async event=>{
    const file=event.target.files[0];
    if (!file) return;
    try { scenePoster='data:image/webp;base64,'+await CatnapArchiveArtwork.encode(file);$('scene-note-status').textContent='Poster ready.'; }
    catch(error){$('scene-note-status').textContent=error.message;}
  };
  void chrome.storage.local.get('catnap-community-show-v1').then(data=>{
    const show=data['catnap-community-show-v1'];
    if (show?.title && !$('scene-title').value) $('scene-title').value=show.title.slice(0,100);
    if (show?.replay && !show.endedAt) {
      if(!$('scene-note').value)$('scene-note').value=[show.replay.hosts,show.replay.date].filter(Boolean).join(' · ').slice(0,160);
      if(show.replay.coverUrl||show.replay.bannerUrl)$('scene-note-status').textContent='Using Catnap playlist artwork.';
    }
  });
  for(const button of document.querySelectorAll('[data-scene]')) button.onclick=async()=>{
    try {
      await send('scene',{scene:button.dataset.scene,title:$('scene-title').value,note:$('scene-note').value,poster:scenePoster});
      $('scene-note-status').textContent=button.dataset.scene==='clear'?'Back in Theatre.':'Show screen displayed.';
    } catch(error){$('scene-note-status').textContent=error.message;}
  };
})();
