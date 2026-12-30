/* Catnap external queue playback, version 0.10.45. Suno's fallback stays outside the artwork. */
(function(root, factory) {
  const sources = typeof module === 'object' && module.exports ? require('./queue-sources.js') : root.CatnapQueueSources;
  const api = factory(sources);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CatnapQueueMediaPlayer = api;
})(globalThis, function(sources) {
  'use strict';
  const VERSION = '0.10.45';
  const RUMBLE_FRAME = 'catnap-community-rumble-frame';
  const waitForClick = message => Object.assign(Error(message), {code: 'AUTOPLAY_BLOCKED'});

  function create({document: doc, window: win, getContainer, resolveAudio,
    onPlaying, onPaused, onEnded, onProgress, onError, onViewChange = () => {}}) {
    let current = null;
    const active = record => current === record;
    const label = record => sources.labels[record.source.provider];
    const fileKind = record => record.source.provider === 'video' ? 'video' : 'audio';
    const send = (record, method, value = null) => {
      const command = record.source.provider === 'suno' ? {target:'catnap-community-suno-frame', action:method, value} :
        record.source.provider === 'rumble' ? {target:RUMBLE_FRAME, action:method, value} :
        record.fileLayer ? {target: 'catnap-queue-audio-frame', action: method, value} :
        record.source.provider === 'soundcloud' ? JSON.stringify({method, value}) : {command: method};
      record.frame?.contentWindow?.postMessage(command, record.origin);
    };

    function finishRequest(record, error) {
      const request = record.request;
      if (!request) return;
      record.request = null;
      win.clearTimeout(request.timer);
      if (error) request.reject(error);
      else request.resolve();
    }
    function setPlaying(record) {
      if (!active(record)) return;
      if (!record.playing) {
        record.playing = true;
        onPlaying(record.generation);
      }
      finishRequest(record);
    }
    function setPaused(record) {
      if (!active(record) || !record.playing) return;
      record.playing = false;
      onPaused(record.generation);
    }
    function setEnded(record) {
      if (!active(record) || !record.playing) return;
      record.playing = false;
      onEnded(record.generation);
    }
    function progress(record, elapsed, duration) {
      if (!active(record) || !Number.isFinite(elapsed) || !Number.isFinite(duration) || duration <= 0) return;
      record.duration = duration;
      onProgress({generation: record.generation, elapsed: Math.max(0, elapsed), duration});
    }

    function fromSoundCloud(record, message) {
      if (message.method === 'ready') {
        record.ready = true;
        for (const event of ['play', 'pause', 'finish', 'playProgress', 'error'])
          send(record, 'addEventListener', event);
        send(record, 'getDuration');
        if (record.request) send(record, 'play');
      }
      if (message.method === 'getDuration' && Number.isFinite(message.value)) record.duration = message.value / 1000;
      if (message.method === 'play') setPlaying(record);
      if (message.method === 'pause') setPaused(record);
      if (message.method === 'finish') setEnded(record);
      if (message.method === 'playProgress') progress(record, Number(message.value?.currentPosition) / 1000, record.duration);
      if (message.method === 'error') failWidget(record);
    }

    function fromSpotify(record, message) {
      if (message.type === 'ready') {
        record.ready = true;
        send(record, 'load_complete_ack');
        if (record.request) send(record, 'play');
      }
      if (message.type === 'error') failWidget(record);
      const payload = message.payload;
      if (!payload || payload.playingURI && payload.playingURI !== 'spotify:track:' + record.source.id) return;
      if (message.type === 'playback_started') setPlaying(record);
      if (message.type !== 'playback_update') return;
      const position = Number(payload.position) / 1000, duration = Number(payload.duration) / 1000;
      progress(record, position, duration);
      if (payload.isPaused === true && record.playing && duration > 0 && position >= duration - .35) setEnded(record);
      else if (payload.isPaused === true) setPaused(record);
      else if (payload.isPaused === false && payload.isBuffering !== true && position >= 0) setPlaying(record);
    }

    function failWidget(record) {
      const error = waitForClick(label(record) + ' could not play this track in Theatre. Try the player again or advance to the next song.');
      if (record.request) finishRequest(record, error);
      else if (record.playing) onError(record.generation, error.message);
    }

    function fromRumble(record, data) {
      if (data.target !== RUMBLE_FRAME) return;
      if (data.type === 'ready') {
        record.ready = true;
        send(record, 'configure', record.entry.durationSeconds);
        if (record.request) send(record, 'play');
      }
      if (data.type === 'playing') setPlaying(record);
      if (data.type === 'paused' || data.type === 'ended') setPaused(record);
      if (data.type === 'ended') setWindowView(false);
      if (data.type === 'progress') progress(record, Number(data.elapsed), Number(data.duration));
      if (data.type === 'pause-unavailable') removeRumblePlayer(record);
      if (data.type === 'blocked') {
        finishRequest(record, waitForClick('Press Play inside the Rumble player. Use Mark played when it finishes.'));
      }
    }

    function message(event) {
      const record = current;
      if (!record?.frame?.isConnected || event.source !== record.frame.contentWindow || event.origin !== record.origin) return;
      let data = event.data;
      if (typeof data === 'string') {
        if (data.length > 16000) return;
        try { data = JSON.parse(data); } catch { return; }
      }
      if (!data || typeof data !== 'object') return;
      if (record.source.provider === 'rumble') {
        fromRumble(record, data);
        return;
      }
      if (record.fileLayer || record.source.provider === 'suno') {
        const suno = record.source.provider === 'suno';
        if (data.target !== (suno ? 'catnap-community-suno-frame' : 'catnap-queue-audio-frame')) return;
        if (data.type === 'ready') {
          record.ready = true;
          if (record.request) send(record, 'play');
        }
        if (data.type === 'playing') setPlaying(record);
        if (data.type === 'paused') setPaused(record);
        if (data.type === 'ended') setEnded(record);
        if (data.type === 'progress') progress(record, Number(data.elapsed), Number(data.duration));
        if (data.type === 'blocked') {
          record.frame.hidden = false;
          finishRequest(record, waitForClick('Press Play in the ' + (suno ? 'Suno' : fileKind(record)) + ' player to continue.'));
        }
        if (data.type === 'failed') {
          const error = 'The ' + fileKind(record) + ' file could not play. Check its URL and try again.';
          if (record.playing) onError(record.generation, error);
          else {
            finishRequest(record, waitForClick(error));
            record.frame.remove();
            record.frame = null;
            record.ready = false;
            record.fileLayer = false;
          }
        }
        return;
      }
      if (record.source.provider === 'spotify') fromSpotify(record, data);
      else fromSoundCloud(record, data);
    }
    win.addEventListener('message', message);

    function addFilePlayer(record, ticket) {
      const video = record.source.provider === 'video';
      const frame = doc.createElement('iframe');
      const uri = chrome.runtime.getURL('queue-audio-frame.html') + '?ticket=' + encodeURIComponent(ticket);
      frame.className = video ? 'ct-queue-video-layer' : 'ct-queue-audio-layer';
      frame.title = video ? 'Catnap MP4 player' : 'Catnap audio player';
      frame.allow = video ? 'autoplay; fullscreen' : 'autoplay';
      frame.allowFullscreen = video;
      frame.hidden = !video;
      frame.src = uri;
      record.origin = uri.split('/').slice(0, 3).join('/');
      record.frame = frame;
      record.fileLayer = true;
      record.container.append(frame);
    }

    function rumbleControls(record) {
      const controls = doc.createElement('div');
      controls.className = 'ct-queue-rumble-controls';
      const open = doc.createElement('a');
      open.href = record.source.url;
      open.target = '_blank';
      open.rel = 'noopener noreferrer';
      open.textContent = 'Open on Rumble ↗';
      const done = doc.createElement('button');
      done.type = 'button';
      done.textContent = 'Mark played';
      done.hidden = true;
      done.addEventListener('click', () => {
        if (!active(record)) return;
        setWindowView(false);
        setPlaying(record);
        setEnded(record);
      });
      open.addEventListener('click', () => { done.hidden = false; });
      controls.append(open, done);
      record.container.append(controls);
      record.card = controls;
      record.done = done;
    }

    function refreshVideoView() {
      const record = current;
      if (!record?.rumbleStage || record.expanded || !record.rumbleRoot) return;
      const artwork = record.container.getBoundingClientRect();
      const root = record.rumbleRoot.getBoundingClientRect();
      Object.assign(record.rumbleStage.style, {
        left: (artwork.left - root.left) + 'px',
        top: (artwork.top - root.top) + 'px',
        width: artwork.width + 'px',
        height: artwork.height + 'px'
      });
    }

    function setWindowView(value) {
      const record = current;
      if (!record?.rumbleStage || !record.rumbleRoot) return false;
      const expanded = value === true && record.frame?.isConnected === true;
      record.rumbleRoot.classList.toggle('ct-managed-window-video', expanded);
      if (record.expanded !== expanded) {
        record.expanded = expanded;
        onViewChange(expanded);
      }
      refreshVideoView();
      return expanded;
    }

    function addRumblePlayer(record) {
      const embed = sources.widget(record.source);
      if (!embed) throw waitForClick('This video did not provide a Rumble embed. Choose Open on Rumble to watch it.');
      const frame = doc.createElement('iframe');
      frame.className = 'ct-queue-rumble-layer';
      frame.title = 'Rumble video player';
      frame.allow = 'fullscreen; encrypted-media; picture-in-picture';
      frame.allowFullscreen = true;
      frame.referrerPolicy = 'strict-origin-when-cross-origin';
      frame.setAttribute('sandbox','allow-scripts allow-same-origin allow-presentation');
      frame.src = embed;
      record.origin = new URL(embed).origin;
      record.frame = frame;
      record.done.hidden = false;
      const root=record.container.closest?.('#catnap-theater-root');
      if (root) {
        const stage=doc.createElement('div');
        stage.className='ct-managed-media-stage ct-rumble-media-stage';
        record.rumbleRoot=root;
        record.rumbleStage=stage;
        record.expanded=false;
        root.append(stage);
        stage.append(frame,record.card);
        refreshVideoView();
      } else record.container.append(frame);
    }

    function removeRumblePlayer(record) {
      setWindowView(false);
      record.frame?.remove();
      record.frame = null;
      if (record.rumbleStage) {
        record.container.append(record.card);
        record.rumbleStage.remove();
        record.rumbleStage = null;
      }
      record.ready = false;
      record.duration = 0;
    }

    function stop() {
      const record = current;
      if (!record) return;
      if (record.source.provider === 'rumble') removeRumblePlayer(record);
      current = null;
      finishRequest(record, Error('The selected song changed.'));
      record.frame?.remove();
      record.card?.remove();
    }

    function addSourcePlayer(record, embed, parent, className) {
      const card = doc.createElement('div');
      card.className = className;
      const frame = doc.createElement('iframe');
      frame.dataset.source = record.source.provider;
      frame.src = embed;
      frame.title = label(record) + ' player';
      frame.allow = 'autoplay; encrypted-media';
      frame.referrerPolicy = 'strict-origin-when-cross-origin';
      frame.setAttribute('sandbox', 'allow-scripts allow-same-origin');
      record.origin = new URL(embed).origin;
      record.frame = frame;
      card.append(frame);
      parent.append(card);
      record.card = card;
    }

    function addSunoPlayer(record) {
      const id = new URL(record.source.url).pathname.match(/^\/song\/([0-9a-f-]{36})\/?$/i)?.[1];
      if (!id) throw Error('Use a full Suno song URL.');
      const footer = record.container.closest('#catnap-theater-root')?.querySelector('.ct-bottom');
      if (!footer) throw Error('Reopen Theatre to show the fallback Suno controls.');
      addSourcePlayer(record, 'https://suno.com/embed/' + id, footer, 'ct-queue-suno-dock');
    }

    function stage(entry, source, generation) {
      stop();
      const container = getContainer();
      if (!container) throw Error('Open Theatre before loading this source.');
      const record = {entry, source, generation, container, playing: false, duration: 0, attempt: 0};
      current = record;
      if (source.provider === 'rumble') {
        rumbleControls(record);
        return;
      }
      // Suno's fallback and direct files load only on explicit Play.
      if (source.provider === 'suno') return;
      const embed = !entry.useDirectAudio && sources.widget(source);
      if (embed) addSourcePlayer(record, embed, container, 'ct-queue-source-card');
    }

    async function play() {
      const record = current;
      if (!record) throw Error('Load a show entry before playing.');
      const attempt = ++record.attempt;
      if (!record.frame && record.source.provider === 'suno') addSunoPlayer(record);
      else if (!record.frame && record.source.provider === 'rumble') addRumblePlayer(record);
      else if (!record.frame && (record.entry.useDirectAudio || record.source.page || sources.isFile(record.source)) && resolveAudio) {
        const ticket = await resolveAudio(record.entry);
        if (!active(record) || record.attempt !== attempt) throw Error('The selected song changed or playback was paused.');
        if (ticket) addFilePlayer(record, ticket);
      }
      if (!record.frame) throw waitForClick(record.source.short ? 'Use the full Spotify track URL or a direct audio file.' :
        label(record) + ' did not provide audio. Add this track with a direct audio file URL.');
      if (record.source.provider === 'rumble') setWindowView(true);
      return new Promise((resolve, reject) => {
        record.request = {resolve, reject, timer: win.setTimeout(() => {
          if (record.fileLayer) record.frame.hidden = false;
          finishRequest(record, waitForClick(record.source.provider === 'rumble' ?
            'Press Play inside the Rumble player. Use Mark played when it finishes.' :
            'Press Play in the ' + (record.fileLayer ? fileKind(record) : label(record)) + ' player.'));
        }, 7000)};
        if (record.ready) send(record, 'play');
      });
    }

    function pause() {
      const record = current;
      if (!record) return;
      ++record.attempt;
      if (record.request) {
        finishRequest(record, Error('Playback was paused.'));
        // Unload a still-starting remote player so a late ready/Play cannot make sound.
        stage(record.entry, record.source, record.generation);
        return;
      }
      if (record.source.provider === 'rumble') {
        // An iframe with unverified playback may still be playing through its
        // own controls. Removing that iframe guarantees Theatre Pause is quiet.
        if (record.duration > 0) send(record, 'pause');
        else removeRumblePlayer(record);
      } else if (record.frame) send(record, 'pause');
      record.playing = false;
    }
    function seek(ratio) {
      if ((current?.fileLayer || ['suno','rumble'].includes(current?.source.provider)) && Number.isFinite(ratio)) send(current, 'seek', ratio);
    }

    return {stage, play, pause, stop, seek, refreshVideoView, setWindowView,
      videoView: () => ({available:current?.rumbleStage?.isConnected === true, expanded:current?.expanded === true}),
      dispose() { stop(); win.removeEventListener('message', message); }};
  }

  return {VERSION, create};
});
