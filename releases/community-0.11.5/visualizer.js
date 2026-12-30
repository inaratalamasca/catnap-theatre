/* Catnap background visualizer, version 0.11.5.
 * Follow the current artwork or use a preset.
 * Render adjustable bar counts and palettes from the existing spectrum input. When analysis is
 * unavailable, read the player's playback state and volume for gentle motion.
 * An analysis-only stream clone leaves the original audio path untouched.
 */
(function(scope,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else {scope.CatnapVisualizer=api;if(scope.document&&scope.chrome?.runtime&&(/^https:\/\/(?:www\.)?suno\.com\//.test(scope.location?.href||'')||scope.location?.href===scope.chrome.runtime.getURL('theatre.html')))api.install(scope);}
})(globalThis,()=>{
  'use strict';
  const SCRIPT_VERSION='0.11.5',BAR_COUNT=48,ROOT='catnap-theater-root',LEASE_MS=1600,FRAME_MS=1000/24;
  const SILENCE = Object.freeze(Array(BAR_COUNT).fill(0));
  const horizontalPalettes = Object.freeze({
    rainbow: [[0,'#ff4d6a'],[.17,'#ff9860'],[.33,'#ffe16b'],[.5,'#63e493'],[.67,'#4adaef'],[.83,'#727dff'],[1,'#dc77fa']],
    multispectral: [
      [0,'#b875f9'],[.12,'#b875f9'],[.19,'#4b8cff'],[.29,'#4b8cff'],[.36,'#42e3f7'],[.46,'#42e3f7'],
      [.53,'#7cf481'],[.63,'#7cf481'],[.7,'#ffc452'],[.80,'#ffc452'],[.87,'#ff64ae'],[1,'#ff64ae']
    ],
    'green-red': [[0,'#38df78'],[.4,'#90eb71'],[.56,'#f4dc62'],[.81,'#ff6d50'],[1,'#f73757']],
    sunset: [[0,'#6a55ed'],[.33,'#ba68f1'],[.65,'#fc627f'],[1,'#ffc37e']],
    'ice-blue': [[0,'#5066ed'],[.34,'#489ffb'],[.67,'#58e9eb'],[1,'#e3faff']]
  });
  let installed=null;
  function sanitizeBands(input){
    return Array.isArray(input)&&input.length===BAR_COUNT&&input.every(n=>typeof n==='number'&&Number.isFinite(n)&&n>=0&&n<=1)?input.slice():null;
  }
  function spectrum(values,sampleRate=48000,fftSize=512){
    const result=new Array(BAR_COUNT).fill(0);
    if(!values?.length||!Number.isFinite(sampleRate)||!Number.isFinite(fftSize)||sampleRate<=0||fftSize<=0)return result;
    const top=Math.min(12000,sampleRate/2),low=Math.min(60,top/2);
    for(let index=0;index<BAR_COUNT;index++){
      const start=Math.min(values.length-1,Math.max(1,Math.floor(low*Math.pow(top/low,index/BAR_COUNT)*fftSize/sampleRate)));
      const end=Math.min(values.length,Math.max(start+1,Math.ceil(low*Math.pow(top/low,(index+1)/BAR_COUNT)*fftSize/sampleRate)));
      let peak=0,sum=0;
      for(let bin=start;bin<end;bin++){const value=Math.max(0,Math.min(255,Number(values[bin])||0));peak=Math.max(peak,value);sum+=value;}
      const level=(peak*.65+sum/(end-start)*.35)/255;
      result[index]=level<0.035?0:Math.min(1,Math.pow(level,1.3));
    }
    return result;
  }
  function smooth(previous,target,deltaMs=FRAME_MS){
    const dt=Math.max(0,Math.min(150,deltaMs));
    return previous.map((value,index)=>{
      const aim=target[index]||0,tau=aim>value?75:230;
      const next=value+(aim-value)*(1-Math.exp(-dt/tau));return next<0.002?0:next;
    });
  }
  function nativeAudio(document){
    const audible=Array.from(document.querySelectorAll('audio')).filter(a=>!a.closest('#'+ROOT)&&!a.paused&&!a.ended&&a.readyState>=2);
    if(audible.length===1)return audible[0];
    const href=document.querySelector('a[aria-label^="Playbar: Title for "]')?.getAttribute('href')||'';
    const id=/\/song\/([0-9a-f-]{36})(?:[/?#]|$)/i.exec(href)?.[1];
    const matching=id?audible.filter(a=>String(a.currentSrc||a.src||'').includes(id)):[];
    return matching.length===1?matching[0]:null;
  }
  function playbackLevel(document, audio) {
    if (audio) return audio.paused || audio.ended || audio.muted ? 0 : Math.max(0, Math.min(1, audio.volume ?? 1));
    const playback=document.defaultView?.CatnapPlayback;
    if (playback?.active) return playback.snapshot()?.phase === 'playing' ? 0.7 : 0;
    return document.querySelector('button[aria-label="Playbar: Pause button"]') ? .8 : 0;
  }
  function motionBands(timestamp, level) {
    const phase = timestamp / 440;
    return SILENCE.map((_, index) => {
      const swell = .5 + .24 * Math.sin(phase - index * .21) + .19 * Math.sin(phase * 1.67 + index * .51);
      return Math.max(0, swell) * (.6 + .4 * Math.cos(index / BAR_COUNT * Math.PI / 2)) * level;
    });
  }
  function fitBarCount(bands, count) {
    if (count === bands.length) return bands;
    if (count > bands.length) {
      // Spread the same frequency range across more bars with smooth interpolation.
      const step = (bands.length - 1) / (count - 1);
      return Array.from({length: count}, (_, index) => {
        const position = Math.min(index * step, bands.length - 1);
        const left = Math.floor(position);
        const right = Math.min(left + 1, bands.length - 1);
        return bands[left] + (bands[right] - bands[left]) * (position - left);
      });
    }
    // Preserve peaks when a wide bar represents several neighboring bands.
    return Array.from({length: count}, (_, index) => {
      const start = Math.floor(index * bands.length / count);
      const end = Math.floor((index + 1) * bands.length / count);
      return Math.max(...bands.slice(start, end));
    });
  }
  function colourGradient(painter, width, height, palette, tint, colours) {
    if (colours) {
      const gradient = painter.createLinearGradient(0, 0, width, 0);
      colours.forEach((colour, i) => gradient.addColorStop(i / (colours.length - 1), colour));
      return gradient;
    }
    if (Object.hasOwn(horizontalPalettes, palette)) {
      const gradient = painter.createLinearGradient(0, 0, width, 0);
      for (const [position, colour] of horizontalPalettes[palette]) gradient.addColorStop(position, colour);
      return gradient;
    }
    const gradient = painter.createLinearGradient(0, height, 0, 0);
    const solid = palette === 'custom' ? tint || '#9d80d4' : palette ? '' : tint;
    gradient.addColorStop(0, solid || '#9d80d4');
    gradient.addColorStop(1, solid || '#68d4c2');
    return gradient;
  }
  function paint(painter, width, height, bands, prefs, timestamp, colours) {
    const {visualizerStyle: style = 'bars', visualizerPalette: palette, visualizerTint: tint, visualizerStrength: strength = 1} = prefs;
    const count = style === 'fine-bars' ? prefs.visualizerFineBarCount ?? 120 :
      style === 'bars' ? prefs.visualizerBarCount ?? BAR_COUNT : BAR_COUNT;
    const levels = fitBarCount(bands, count).map(level => Math.min(1, level * strength));
    const energy = levels.reduce((sum, level) => sum + level, 0) / count;
    if (energy < .002) return;
    const gradient = colourGradient(painter, width, height, palette, tint, colours);
    painter.fillStyle = gradient;
    painter.strokeStyle = gradient;
    const step = width / count;

    if (style === 'wave') {
      painter.beginPath();
      painter.moveTo(0, height);
      let y = height;
      for (let index = 0; index < BAR_COUNT; index++) {
        const next = height * (1 - levels[index] * .95);
        painter.quadraticCurveTo(index * step, y, (index + .5) * step, (y + next) / 2);
        y = next;
      }
      painter.lineTo(width, height);
      painter.closePath();
      painter.fill();
      return;
    }
    if (style === 'rings') {
      const base = energy * height * 1.32;
      for (let index = 1; index <= 6; index++) {
        const radius = base * (.32 + index * .25);
        const pulse = levels[index * 5] || 0;
        painter.lineWidth = 1.5 + pulse * 7;
        painter.globalAlpha = .28 + pulse * .72;
        painter.beginPath();
        painter.ellipse(width / 2, height, Math.min(width * .5, radius * 2.6), radius, 0, Math.PI, Math.PI * 2);
        painter.stroke();
      }
      painter.globalAlpha = 1;
      return;
    }
    if (style === 'stars') {
      for (let index = 0; index < BAR_COUNT; index++) {
        const level = levels[index];
        if (level < .018) continue;
        const lift = .56 + .44 * Math.sin(timestamp / 1000 + index * 2.399);
        const radius = Math.max(1, 1 + level * 6);
        painter.globalAlpha = Math.min(1, .34 + level);
        painter.beginPath();
        painter.arc((index + .5) * step, height * (1 - level * lift), radius, 0, Math.PI * 2);
        painter.fill();
      }
      painter.globalAlpha = 1;
      return;
    }
    const barWidth = step * .67;
    for (let index = 0; index < count; index++) {
      const barHeight = levels[index] * height * .92;
      if (barHeight >= 1) painter.fillRect(index * step + (step - barWidth) / 2, height - barHeight, barWidth, barHeight);
    }
  }
  function install(window){
    if(installed)return installed;
    const document=window.document,now=()=>window.performance.now(),motion=window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const art=window.CatnapArtPalette?.create(window);
    let root=null,canvas=null,painter=null,resize=null,frame=0,lastFrame=0,frames=0,native=null,lastAttempt=-Infinity;
    let bands=[...SILENCE],external=null,audio=null,interval,disposed=false,suspended=false;
    let prefs={visualizerEnabled:true,visualizerOpacity:.20},state='closed',source='none',reason='';
    function closeNative(){
      const old=native;native=null;if(!old)return;
      try{old.node?.disconnect();old.analyser?.disconnect();}catch{}
      // Only this explicit analysis clone is owned. Native srcObject input
      // tracks are never stopped; native playback and other consumers keep them.
      try{old.track?.stop();}catch{}
      if(old.context&&old.context.state!=='closed')void old.context.close().catch(()=>{});
    }
    function size(){
      if(!root||!canvas)return;
      const rect=root.getBoundingClientRect();
      const width=Math.max(1,Math.min(1920,Math.round(rect.width))),height=Math.max(1,Math.min(420,Math.round(rect.height*.36)));
      if(canvas.width!==width||canvas.height!==height){canvas.width=width;canvas.height=height;}
    }
    function clear(){if(painter&&canvas)painter.clearRect(0,0,canvas.width,canvas.height);}
    function destroy(){
      art?.dispose();
      closeNative();if(frame)window.cancelAnimationFrame(frame);frame=0;resize?.disconnect();resize=null;
      canvas?.remove();root?.querySelector('[data-catnap-visualizer-style]')?.remove();
      canvas=null;painter=null;root=null;bands.fill(0);state='closed';source='none';
    }
    function mount(next){
      destroy();root=next;
      const style=document.createElement('style');style.dataset.catnapVisualizerStyle='true';
      style.textContent=`
#${ROOT}>.ct-audio-visualizer{position:absolute!important;left:0!important;right:0!important;bottom:0!important;top:auto!important;width:100%!important;height:36%!important;max-height:420px!important;z-index:0!important;pointer-events:none!important;display:block;background:transparent!important;opacity:.2}
#${ROOT}>.ct-audio-visualizer[hidden]{display:none!important}
#${ROOT}>.ct-header,#${ROOT}>.ct-main,#${ROOT}>.ct-bottom{position:relative;z-index:2}
`;
      canvas=document.createElement('canvas');canvas.className='ct-audio-visualizer';canvas.setAttribute('aria-hidden','true');canvas.setAttribute('inert','');
      root.prepend(canvas);root.append(style);painter=canvas.getContext('2d',{alpha:true});
      if(window.ResizeObserver){resize=new window.ResizeObserver(size);resize.observe(root);}size();
      lastFrame=0;frame=window.requestAnimationFrame(draw);
    }
    function signalFresh(){return external&&now()-external.at<LEASE_MS;}
    function openNative(audio){
      const input=audio.srcObject;
      const sourceTrack=input?.getAudioTracks?.().find(track=>track.readyState==='live');
      if(native?.audio===audio&&native.key===String(audio.currentSrc||audio.src||'')&&native.input===input&&native.sourceTrack===sourceTrack&&native.track.readyState==='live'&&native.sourceTrack.readyState==='live')return;
      closeNative();
      if(!input?.getAudioTracks)return;
      if(now()-lastAttempt<1500)return;lastAttempt=now();
      let stream,context;
      try{
        const AudioContext=window.AudioContext||window.webkitAudioContext;
        if(!AudioContext||!window.MediaStream){reason='Audio analysis is unavailable in this browser.';return;}
        const tracks=input.getAudioTracks().filter(track=>track.readyState==='live');
        if(tracks.length!==1||typeof tracks[0].clone!=='function'){
          reason='No safe native audio analysis is available.';return;
        }
        const analysisSource=tracks[0];
        stream=new window.MediaStream([analysisSource.clone()]);
        context=new AudioContext({latencyHint:'playback'});
        const analyser=context.createAnalyser();analyser.fftSize=512;analyser.smoothingTimeConstant=.55;
        const node=context.createMediaStreamSource(stream);node.connect(analyser);
        // AnalyserNode needs no output connection. Connecting to destination
        // here would duplicate the music; that is deliberately never done.
        native={audio,key:String(audio.currentSrc||audio.src||''),input,sourceTrack:analysisSource,track:stream.getAudioTracks()[0],stream,context,node,analyser,values:new Uint8Array(analyser.frequencyBinCount)};
        void context.resume().catch(()=>{});reason='';
      }catch{
        stream?.getTracks().forEach(t=>{try{t.stop();}catch{}});
        if(context&&context.state!=='closed')void context.close().catch(()=>{});
        reason='No safe native audio analysis is available.';
      }
    }
    function update(){
      if(disposed||suspended)return;
      const next=document.getElementById(ROOT);if(next!==root){if(next)mount(next);else destroy();}
      if(!root)return;
      try{prefs=window.CatnapPresentationSettings?.read()||window.CatnapTheatre?.defaults||prefs;}catch{}
      const enabled=prefs.visualizerEnabled!==false&&!motion?.matches;
      // Sample only on a change of artwork, outside the paint loop. A
      // failed palette must never interrupt playback or visualizer updates.
      try{art?.update(enabled?prefs.visualizerPalette:null,root,canvas,null);}
      catch{art?.dispose();}
      canvas.hidden=!enabled;canvas.style.opacity=String(Math.max(.05,Math.min(.4,Number.isFinite(prefs.visualizerOpacity)?prefs.visualizerOpacity:.2)));
      if(!enabled){closeNative();bands.fill(0);clear();state=motion?.matches?'reduced-motion':'disabled';source='none';return;}
      audio=nativeAudio(document);
      if(signalFresh()){closeNative();source='external';reason='';}
      else{
        if(audio)openNative(audio);else closeNative();
        source=native?'native':playbackLevel(document,audio)>0?'motion':'none';
      }
      if(!frame)frame=window.requestAnimationFrame(draw);
    }
    function draw(timestamp){
      frame=0;if(!root?.isConnected||disposed||suspended)return;
      if(canvas.hidden)return;
      if(timestamp-lastFrame<FRAME_MS){frame=window.requestAnimationFrame(draw);return;}
      const delta=lastFrame?timestamp-lastFrame:FRAME_MS;lastFrame=timestamp;frames++;
      let target=SILENCE;source='none';
      if(signalFresh()){target=external.bands;source='external';}
      else if(native&&!native.audio.paused&&!native.audio.ended&&native.context.state==='running'&&native.track.readyState==='live'&&!native.track.muted){
        try{native.analyser.getByteFrequencyData(native.values);target=spectrum(native.values,native.context.sampleRate,native.analyser.fftSize);source='native';}catch{closeNative();}
      }
      if(source==='none'){
        const level=playbackLevel(document,audio);
        if(level>0){target=motionBands(timestamp,level);source='motion';}
      }
      bands=smooth(bands,target,delta);const energy=bands.reduce((a,b)=>a+b,0)/BAR_COUNT;
      state=energy>.005?(source==='motion'?'moving':'reacting'):'quiet';
      canvas.dataset.source=source;canvas.dataset.state=state;canvas.dataset.energy=energy.toFixed(4);
      canvas.dataset.style=prefs.visualizerStyle||'bars';
      clear();
      if(painter)paint(painter,canvas.width,canvas.height,bands,prefs,timestamp,art?.frame(timestamp));
      if(source!=='none'||energy>.002)frame=window.requestAnimationFrame(draw);
    }
    function acceptBands(input){
      if(input===null){external=null;update();return;}
      const values=sanitizeBands(input);if(!values)return;
      external={bands:values,at:now()};
      if(root&&prefs.visualizerEnabled!==false&&!motion?.matches){
        source='external';reason='';closeNative();if(!frame)frame=window.requestAnimationFrame(draw);
      }
    }
    const interact=()=>{if(native?.context.state==='suspended')void native.context.resume().catch(()=>{});};
    const hide=()=>{suspended=true;window.clearInterval(interval);destroy();};
    const show=()=>{if(disposed)return;suspended=false;window.clearInterval(interval);interval=window.setInterval(update,400);update();};
    document.addEventListener('pointerdown',interact,{passive:true});document.addEventListener('keydown',interact,{passive:true});
    window.addEventListener('resize',size);window.addEventListener('pagehide',hide);window.addEventListener('pageshow',show);motion?.addEventListener?.('change',update);
    installed={status:()=>({version:SCRIPT_VERSION,state,source,reason,...art?.status(),energy:bands.reduce((a,b)=>a+b,0)/BAR_COUNT,frames}),refreshSettings:update,acceptBands,
      dispose:()=>{disposed=true;hide();document.removeEventListener('pointerdown',interact);document.removeEventListener('keydown',interact);window.removeEventListener('resize',size);window.removeEventListener('pagehide',hide);window.removeEventListener('pageshow',show);motion?.removeEventListener?.('change',update);installed=null;}};
    show();return installed;
  }
  return {SCRIPT_VERSION,BAR_COUNT,sanitizeBands,spectrum,smooth,nativeAudio,playbackLevel,motionBands,install,
    status:()=>installed?.status()||{version:SCRIPT_VERSION,state:'closed',source:'none',energy:0,frames:0},
    refreshSettings:()=>installed?.refreshSettings(),acceptBands:values=>installed?.acceptBands(values)};
});
