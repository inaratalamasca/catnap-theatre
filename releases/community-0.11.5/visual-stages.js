/* Catnap Theatre visual stages, version 0.10.36.
 * Local files stay in this tab. Saved pads use the embedded library player.
 * Layout changes affect the stage grid without moving the native player.
 */
(() => {
  'use strict';
  const layout = CatnapStageLayout;
  const rootId = 'catnap-theater-root';
  const extensionOrigin = chrome.runtime.getURL('').replace(/\/$/, '');
  const worker = chrome.runtime.getURL(chrome.runtime.getManifest().background.service_worker);
  const picks = new Map();
  const frames = new Map();
  const boxes = new Map();
  const touched = new Set();
  let root = null;
  let configuration = null;
  let changed = false;
  let wipe = null;

  const baseLayout = () => root?.dataset.layout || 'duet';
  const enabledSlots = () => configuration ?? layout.fromPreset(baseLayout());
  const validPad = id => typeof id === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id);
  const save = (action, fields = {}) => {
    void chrome.runtime.sendMessage({target: 'catnap-stage-picks', action, ...fields}).catch(() => {});
  };

  function mountBox(slot, parent) {
    const box = document.createElement('section');
    box.className = 'ct-visual-stage';
    box.dataset.slot = slot;
    box.setAttribute('aria-label', layout.names[slot] + ' visual stage');
    box.hidden = true;
    const label = document.createElement('span');
    label.className = 'ct-stage-placeholder';
    label.hidden = true;
    label.setAttribute('role', 'status');
    box.append(label);
    parent.append(box);
    boxes.set(slot, {box, label});
  }

  function disposeFrame(slot) {
    const frame = frames.get(slot);
    if (frame) {
      frames.delete(slot);
      clearTimeout(frame.timeout);
      frame.dispose();
    }
    const target = boxes.get(slot);
    if (!target) return;
    target.label.hidden = true;
    target.label.textContent = '';
    delete target.box.dataset.mediaState;
  }

  function clear(slot) {
    if (!layout.valid(slot)) throw Error('Choose a Theatre stage.');
    const pick = picks.get(slot);
    if (pick) clearTimeout(pick.expiry);
    touched.add(slot);
    picks.delete(slot);
    disposeFrame(slot);
    save('clear', {slot});
    tick();
  }

  function clearAll() {
    for (const pick of picks.values()) clearTimeout(pick.expiry);
    for (const slot of layout.ids) {
      touched.add(slot);
      disposeFrame(slot);
    }
    picks.clear();
    save('clear-all');
    tick();
  }

  function setConfiguration(value) {
    changed = true;
    configuration = value;
    save('configure', {enabled: configuration});
    tick();
  }

  function preset() {
    if (configuration !== null || !changed) setConfiguration(null);
  }

  function setEnabled(slot, on) {
    setConfiguration(layout.setEnabled(enabledSlots(), slot, on));
  }

  function playWipe() {
    tick();
    if (!root || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    wipe?.remove();
    const strip = document.createElement('div');
    strip.className = 'ct-stage-wipe';
    strip.setAttribute('aria-hidden', 'true');
    root.append(strip);
    wipe = strip;
    const motion = strip.animate(
      [{transform: 'translateX(-105%)'}, {transform: 'translateX(105%)'}],
      {duration: 540, easing: 'cubic-bezier(.28,.62,.5,1)'}
    );
    motion.finished.catch(() => {}).finally(() => {
      strip.remove();
      if (wipe === strip) wipe = null;
    });
  }

  function reset(withWipe) {
    if (withWipe) playWipe();
    clearAll();
    setConfiguration([]);
  }

  function present(slot, pick, withWipe) {
    tick();
    if (!root) throw Error('Open Theatre before loading a visual.');
    if (!layout.valid(slot) || !boxes.has(slot)) throw Error('Choose a Theatre stage.');
    if (withWipe) playWipe();
    const previous = picks.get(slot);
    if (previous) clearTimeout(previous.expiry);
    touched.add(slot);
    picks.set(slot, pick);
    disposeFrame(slot);
    if (pick.source === 'pad') {
      save('save', {slot, id: pick.id, name: pick.name, scale: pick.scale});
    } else {
      save('clear', {slot});
    }
    if (pick.expiresAfter) pick.expiry = setTimeout(() => {
      if (picks.get(slot) === pick) clear(slot);
    }, pick.expiresAfter * 1000);
    if (!enabledSlots().includes(slot)) setEnabled(slot, true);
    else tick();
  }

  function cleanName(value) {
    return String(value || 'Visual').replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 80);
  }

  function show({slot, id, name, scale, wipe}) {
    if (!validPad(id)) throw Error('Choose a saved visual pad.');
    present(slot, {source: 'pad', id, name: cleanName(name), scale: layout.scale(scale)}, wipe === true);
  }

  function showLibrary({slot, id, name, fit, scale, kind, wipe}) {
    if (!layout.reviewId(id) || !['image', 'video'].includes(kind)) throw Error('Choose a supported Media Library item.');
    present(slot, {source: 'library', id, name: cleanName(name), kind, fit: layout.fit(fit), scale: layout.scale(scale)}, wipe === true);
  }

  function showLocal({slot, file, fit, scale, expiresAfter, wipe}) {
    if (!(file instanceof File) || !file.size || file.size > 100 * 1024 * 1024 ||
        !/^(image\/(png|jpeg|webp|gif)|video\/(mp4|webm))$/.test(file.type)) {
      throw Error('Choose PNG, JPEG, WebP, GIF, MP4 or WebM up to 100 MB.');
    }
    present(slot, {source: 'local', id: crypto.randomUUID(), name: cleanName(file.name), file,
      fit: layout.fit(fit), scale: layout.scale(scale), expiresAfter}, wipe === true);
  }

  function replaceLocal(slot) {
    if (picks.get(slot)?.source === 'local') clear(slot);
  }

  function report(slot, frame, state, error = '') {
    const target = boxes.get(slot);
    if (frames.get(slot) !== frame || !target) return;
    clearTimeout(frame.timeout);
    frame.state = state;
    frame.error = error;
    target.box.dataset.mediaState = state;
    target.label.hidden = !error;
    target.label.textContent = error;
    if (state === 'error') {
      frame.dispose();
      frame.dispose = () => {};
    }
  }

  function openLocal(slot, pick, target) {
    const video = pick.file.type.startsWith('video/');
    const player = document.createElement(video ? 'video' : 'img');
    player.className = 'ct-visual-local';
    player.dataset.fit = pick.fit;
    const src = URL.createObjectURL(pick.file);
    const frame = {pick, node: player, state: 'loading', dispose: () => {
      if (video) player.pause();
      player.removeAttribute('src');
      player.remove();
      URL.revokeObjectURL(src);
    }};
    frames.set(slot, frame);
    const unavailable = () => report(slot, frame, 'error', 'This local visual could not open. Choose the file again.');
    player.addEventListener('error', unavailable, {once: true});
    if (video) {
      player.muted = true;
      player.defaultMuted = true;
      player.volume = 0;
      player.loop = true;
      player.playsInline = true;
      player.addEventListener('volumechange', () => {
        if (!player.muted) player.muted = true;
        if (player.volume !== 0) player.volume = 0;
      });
      player.addEventListener('playing', () => report(slot, frame, 'playing'));
    } else {
      player.alt = '';
      player.addEventListener('load', () => report(slot, frame, 'showing'), {once: true});
    }
    player.src = src;
    target.box.append(player);
    frame.timeout = setTimeout(unavailable, 16000);
    if (video) void player.play().catch(unavailable);
  }

  function retry(slot, frame) {
    if (frames.get(slot) !== frame || frame.state === 'error') return;
    if (frame.retried) {
      report(slot, frame, 'error', 'Visual player did not respond. Choose the pad again.');
      return;
    }
    disposeFrame(slot);
    open(slot, frame.pick, true);
  }

  function awaitFrame(slot, frame) {
    clearTimeout(frame.timeout);
    frame.timeout = setTimeout(() => retry(slot, frame), frame.responded || frame.retried ? 20000 : 7000);
  }

  function open(slot, pick, retried = false) {
    const target = boxes.get(slot);
    target.box.dataset.mediaState = 'loading';
    target.box.style.setProperty('--ct-full-inset', pick.scale === 80 ? '10%' : '0%');
    target.label.textContent = retried ? 'Reopening visual…' : 'Loading visual…';
    target.label.hidden = false;
    if (pick.source === 'local') return openLocal(slot, pick, target);

    const node = document.createElement('iframe');
    const url = new URL(chrome.runtime.getURL('media-stage.html'));
    const attempt = crypto.randomUUID();
    for (const [key, value] of Object.entries({asset: pick.id, slot, parent: location.origin, attempt, source: pick.source})) {
      url.searchParams.set(key, value);
    }
    node.src = url.href;
    node.allow = 'autoplay';
    node.title = layout.names[slot] + ' muted visual';
    const frame = {pick, node, attempt, retried, state: 'loading', sequence: 0, loaded: false,
      dispose: () => node.remove()};
    frames.set(slot, frame);
    awaitFrame(slot, frame);
    node.addEventListener('error', () => retry(slot, frame), {once: true});
    node.addEventListener('load', () => {
      if (frame.loaded) retry(slot, frame);
      frame.loaded = true;
    });
    target.box.append(node);
  }

  function tick() {
    const next = document.getElementById(rootId);
    if (next !== root) {
      for (const slot of boxes.keys()) disposeFrame(slot);
      boxes.clear();
      if (root && !next) for (const [slot, pick] of picks) {
        if (pick.source === 'pad') continue;
        clearTimeout(pick.expiry);
        picks.delete(slot);
      }
      root = next;
      if (!root) return;
      const main = root.querySelector('.ct-main');
      const artwork = root.querySelector('.ct-art-frame');
      if (!main || !artwork) {root = null; return;}
      for (const slot of layout.ids) mountBox(slot, slot === 'artwork' ? artwork : slot === 'full-stage' ? root : main);
    }
    if (!root) return;
    const enabled = enabledSlots();
    const grid = layout.geometry(baseLayout(), enabled);
    const main = root.querySelector('.ct-main');
    main.dataset.visualGrid = String(grid.grid);
    main.dataset.visualPlaylist = grid.playlist;
    main.dataset.visualLyrics = grid.lyrics;
    main.dataset.visualRightBottom = grid.rightBottom;
    const center = baseLayout() === 'art-showcase' ? 'minmax(0, 1.7fr)' : 'minmax(0, 1.22fr)';
    const tracks = [grid.left ? '[playlist] minmax(116px, .38fr)' : null, '[artwork] ' + center,
      grid.right ? '[lyrics] minmax(185px, .85fr)' : null].filter(Boolean).join(' ');
    if (main.style.getPropertyValue('--ct-stage-columns') !== tracks) main.style.setProperty('--ct-stage-columns', tracks);
    for (const [slot, {box}] of boxes) {
      const on = enabled.includes(slot);
      const pick = picks.get(slot);
      const frame = frames.get(slot);
      if (!on && frame) disposeFrame(slot);
      if (on && pick && !frame) open(slot, pick);
      else if (on && frame && frame.pick.source !== 'local' && frame.state !== 'error' && frame.node.parentNode !== box) retry(slot, frame);
      box.hidden = !on || (!pick && (slot === 'artwork' || slot === 'full-stage'));
    }
  }

  function status() {
    tick();
    const slots = {};
    for (const [slot, pick] of picks) {
      const frame = frames.get(slot);
      slots[slot] = {id: pick.id, name: pick.name, source: pick.source, state: frame?.state ?? 'off', error: frame?.error ?? ''};
    }
    return {available: root ? enabledSlots() : [], slots};
  }

  function receiveState({slot, id, attempt, sequence, state, error}) {
    const frame = frames.get(slot);
    if (!frame || frame.pick.id !== id || frame.attempt !== attempt || frame.state === 'error' ||
        !Number.isSafeInteger(sequence) || sequence <= frame.sequence) return;
    frame.sequence = sequence;
    frame.responded = true;
    if (state === 'loading') {
      if (frame.state === 'loading') awaitFrame(slot, frame);
      return;
    }
    if (['playing', 'showing', 'ended', 'error'].includes(state)) {
      const reason = typeof error === 'string' ? error.slice(0, 180) : '';
      report(slot, frame, state, state === 'error' ? reason || 'Visual unavailable.' : '');
    }
  }

  function receive(request) {
    if (request?.origin !== location.origin) return false;
    if (request.target === 'catnap-visual-stage-state') { receiveState(request); return true; }
    if (request.target !== 'catnap-visual-stage-read') return false;
    const frame = frames.get(request.slot), pick = frame?.pick;
    const allowed = !!pick && pick.id === request.id && pick.source === request.source &&
      frame.attempt === request.attempt && frame.state === 'loading';
    return allowed && (pick.source === 'library' ? {kind:pick.kind,fit:pick.fit} : true);
  }
  chrome.runtime.onMessage.addListener((request, sender, reply) => {
    if (sender.id !== chrome.runtime.id || sender.url !== worker || sender.tab || request?.origin !== location.origin ||
      !['catnap-visual-stage-state','catnap-visual-stage-read'].includes(request.target)) return;
    reply(receive(request));
  });
  addEventListener('message', event => {
    if (event.origin !== extensionOrigin || event.data?.target !== 'catnap-visual-stage-state') return;
    if (frames.get(event.data.slot)?.node.contentWindow === event.source) receiveState(event.data);
  });

  globalThis.CatnapVisualStages = {show, showLibrary, showLocal, replaceLocal, setEnabled, clear, clearAll, reset, preset, status, playWipe, receive};
  new MutationObserver(tick).observe(document.documentElement, {subtree: true, childList: true,
    attributes: true, attributeFilter: ['data-layout']});
  tick();
  void chrome.runtime.sendMessage({target: 'catnap-stage-picks', action: 'load'}).then(saved => {
    if (!changed) configuration = layout.normalize(saved?.enabled);
    for (const slot of layout.ids) {
      const pick = saved?.[slot];
      if (!touched.has(slot) && validPad(pick?.id) && typeof pick.name === 'string') {
        picks.set(slot, {source: 'pad', id: pick.id, name: pick.name, scale: layout.scale(pick.scale)});
      }
    }
    tick();
  }).catch(() => {});
})();
