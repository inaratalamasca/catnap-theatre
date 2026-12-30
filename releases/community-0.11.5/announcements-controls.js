/* Catnap 0.10.48. Shared Announcements settings and an always-visible trouble
 * indicator. Playback sources are attached to their own Theatre controls. */
(() => {
  'use strict';

  const root = document.querySelector('[data-announcements]');
  const opener = document.getElementById('open-announcements');
  const indicator = document.getElementById('announcements-state');
  const openError = document.getElementById('announcements-open-error');
  if (!root && !opener) return;
  const scope = root?.dataset.announcements;
  const KEY = 'catnap-shoulder-control-v1';
  const PREFS = 'catnap-announcements-settings';
  const SHOW = 'catnap-managed-show-v1';
  const COMMUNITY = 'catnap-community-show-v1';
  let floating, openerVisible = true;

  function paintFloating() {
    if (!floating) return;
    floating.hidden = openerVisible || indicator.dataset.state !== 'alarm';
    floating.textContent = 'Announcements · '+indicator.textContent;
    floating.title = opener.title;
  }

  function light(tone, label, detail) {
    if (!indicator || !opener) return;
    if (indicator.dataset.state !== tone) indicator.dataset.state = tone;
    if (indicator.textContent !== label) indicator.textContent = label;
    opener.dataset.announcementState = tone;
    opener.title = detail || '';
    paintFloating();
  }

  // Radio retains its shortcut. The actual settings are in the show surfaces.
  if (!root) {
    opener.onclick = async () => {
      try {
        const response = await chrome.runtime.sendMessage({target:'catnap-announcements-window',action:'open'});
        if (response?.error) throw Error(response.error);
      } catch (error) {
        if (openError) {
          openError.textContent = error.message;
          openError.hidden = false;
        }
      }
    };
    async function radioLight() {
      try {
        const run = (await chrome.storage.local.get(KEY))[KEY];
        if (run?.attention || run?.blocked) light('alarm','Check',run.attention?.message || run.blocked);
        else if (run?.enabled && run.leaseUntil > Date.now()) light('active','Running');
        else if (run?.enabled) light('alarm','Check','The announcement heartbeat expired.');
        else light('off','Off');
      } catch {light('alarm','Unavailable');}
    }
    chrome.storage.onChanged.addListener((changes,area) => {
      if (area === 'local' && changes[KEY]) void radioLight();
    });
    void radioLight();
    return;
  }

  root.classList.add('announcement-setup');
  root.innerHTML = [
    '<h2 data-ann="heading" tabindex="-1">Announcements</h2>',
    '<p class="announcement-source"><span>From</span> <strong data-ann="source">Linking to Theatre…</strong></p>',
    '<p data-ann="status" class="announcement-status" role="status" data-state="off">Checking announcements…</p>',
    '<div class="announcement-channel"><label>Discord text tab <select data-ann="channel"><option value="">Choose a channel</option></select></label>',
    '<button data-ann="refresh" type="button">Find Discord tabs</button></div>',
    '<label data-ann="trigger-field">Announce when <select data-ann="trigger">',
    '<option value="load">Song loads · Up next</option><option value="play">Song starts playing</option></select></label>',
    '<label class="announcement-current"><input data-ann="current" type="checkbox"> Also announce the current song</label>',
    '<div class="row announcement-actions"><button class="primary" data-ann="start" type="button" disabled>Start announcements</button>',
    '<button data-ann="stop" type="button" disabled>Stop</button>',
    '<button data-ann="chat" type="button">Open Discord chat ↗</button>',
    '<button data-ann="pin" type="button" hidden>Pin channel for HQ stream</button></div>',
    '<section data-ann="recovery" class="announcement-recovery" hidden><strong>Check the previous delivery in Discord</strong>',
    '<pre data-ann="uncertain-text"></pre><div class="row">',
    '<button data-ann="posted" type="button">It was posted</button>',
    '<button data-ann="skip" type="button">Skip this announcement</button></div></section>',
    '<details data-ann="preview" hidden><summary>Current announcement</summary><pre data-ann="current-text"></pre></details>',
    '<details data-ann="history" hidden><summary>Last delivery</summary><pre data-ann="last"></pre></details>',
  ].join('');
  const get = key => root.querySelector('[data-ann="'+key+'"]');
  const status = get('status'), channel = get('channel'), trigger = get('trigger');
  const current = get('current'), heading = get('heading');
  if (scope === 'presentation') {
    heading.remove();
    root.tabIndex = -1;
  }
  const host = chrome.runtime.getManifest().name !== 'Catnap Theatre Community';
  get('pin').hidden = !host;

  let state = null, busy = false, expiry, revision = 0;
  let interactionError = '';

  function show(tone, value) {
    status.dataset.state = tone;
    if (status.textContent !== value) status.textContent = value;
  }

  function paint() {
    if (!state) return;
    get('source').textContent = state.source?.label || 'Connect Theatre playback first';
    get('source').title = state.source?.label || '';
    get('trigger-field').hidden = state.source?.sourceMode === 'playlist';
    light(state.tone,state.label,state.detail);
    show(interactionError ? 'alarm' : state.tone,interactionError || state.detail);
    const recovery = state.unresolved;
    get('recovery').hidden = !recovery;
    if (recovery) get('uncertain-text').textContent = recovery.text || '';
    get('preview').hidden = !state.preview;
    if (get('current-text').textContent !== (state.preview || '')) get('current-text').textContent = state.preview || '';
    get('history').hidden = !state.lastDelivery;
    get('last').textContent = state.lastDelivery ? state.lastDelivery + '\n' + state.lastResult : '';
    channel.disabled = busy || state.active || !!recovery;
    trigger.disabled = current.disabled = channel.disabled;
    get('start').disabled = busy || state.running || !state.source || !channel.value || !!recovery;
    get('stop').disabled = busy || !state.running || !state.bound;
    get('refresh').disabled = busy;
    get('pin').disabled = get('start').disabled;
    get('pin').textContent = channel.value && state.pinned && state.pinned === state.settings?.url ?
      'HQ channel pinned' : 'Pin channel for HQ stream';
    get('chat').disabled = busy || !channel.value && !recovery;
    get('posted').disabled = get('skip').disabled = busy;
  }

  async function request(action, settings) {
    const message = {target:'catnap-announcements-setup',action,settings};
    const response = scope === 'presentation' ?
      await globalThis.CatnapPresentationPanel.send('announcement-setup',{announceAction:action,settings}) :
      await chrome.runtime.sendMessage(message);
    if (!response || response.error) throw Error(response?.error || 'Theatre did not answer.');
    return response;
  }

  function requestSettings() {
    const value = channel.selectedOptions[0];
    return {
      tabId: value?.value ? Number(value.value) : null,
      url:value?.dataset.url || '', trigger:trigger.value,
      includeCurrent:current.checked,
    };
  }

  function paintChoices(prefs, channels) {
    if (Array.isArray(channels)) {
      channel.replaceChildren(new Option('Choose a Discord text tab',''));
      for (const row of channels) {
        const option = new Option(row.label,String(row.tabId));
        option.dataset.url = row.url;
        channel.add(option);
      }
    }
    const previous = [...channel.options].find(option=>Number(option.value) === prefs.tabId && option.dataset.url === prefs.url);
    channel.value = previous?.value || '';
    trigger.value = prefs.trigger;
    current.checked = prefs.includeCurrent;
  }

  async function refresh(action = 'status', options) {
    const check = ++revision;
    try {
      const next = await request(action,options);
      if (check !== revision) return;
      clearTimeout(expiry);
      state = next;
      paintChoices(next.settings || {},next.channels);
      paint();
      if (next.resumeAt) expiry = setTimeout(() => {
        light('alarm','Check connection','The announcement heartbeat expired.');
        show('alarm','The announcement heartbeat expired. Checking Theatre…');
        void refresh();
      },Math.max(1,next.resumeAt-Date.now()+75));
    } catch (error) {
      if (check !== revision) return;
      interactionError = error.message;
      if (state) paint();
      else {
        light('alarm','Unavailable',interactionError);
        show('alarm',interactionError);
      }
    }
  }

  async function act(action, keepSettings = false) {
    if (busy) return;
    interactionError = '';
    busy = true;
    paint();
    try {await refresh(action,keepSettings ? requestSettings() : undefined);}
    finally {busy = false;paint();}
  }

  async function grantAndAct(action) {
    if (busy) return;
    try {
      // Initiate the optional grant directly in the host's click.
      const grant = chrome.permissions.request({origins:['https://discord.com/*']});
      interactionError = '';
      busy = true;
      paint();
      if (!await grant) throw Error('Allow Discord access in Announcements setup.');
      await refresh(action,action==='channels'?undefined:requestSettings());
    } catch (error) {interactionError=error.message;}
    finally {busy=false;paint();}
  }
  get('refresh').onclick = () => grantAndAct('channels');
  get('start').onclick = () => grantAndAct('start');
  get('pin').onclick = () => grantAndAct('pin');
  get('stop').onclick = () => act('stop');
  get('chat').onclick = () => act('open-chat');
  get('posted').onclick = () => act('posted');
  get('skip').onclick = () => act('skip');
  for (const input of [channel,trigger,current]) input.onchange = () => act('configure',true);

  if (opener) opener.onclick = () => {
    if (scope === 'inbox') {
      document.getElementById('tab-setup')?.click();
      document.getElementById('step-announcements')?.click();
    } else {
      const disclosure = root.closest('details');
      if (disclosure) disclosure.open = true;
    }
    const focus = scope === 'presentation' ? root : heading;
    focus.scrollIntoView({block:'start'});
    focus.focus({preventScroll:true});
    void act('channels');
  };

  if (opener && indicator && typeof IntersectionObserver === 'function') {
    floating = document.createElement('button');
    floating.type = 'button';
    floating.className = 'announcement-floating-alert';
    floating.hidden = true;
    floating.onclick = () => opener.click();
    document.body.append(floating);
    const observer = new IntersectionObserver(([entry]) => {
      openerVisible = entry.isIntersecting;
      paintFloating();
    });
    observer.observe(opener);
  }
  chrome.storage.onChanged.addListener((changes,area) => {
    if (busy) return;
    if (area === 'session' && scope === 'legacy' && changes['catnap-announcement-source-choice']) {
      void refresh('channels');
      return;
    }
    if (area !== 'local') return;
    if (changes[KEY] || changes[PREFS] || changes[SHOW] || changes[COMMUNITY]) void refresh();
  });
  document.addEventListener('visibilitychange',()=>{if(!document.hidden&&!busy)void refresh('channels');});
  void refresh('channels');
})();
