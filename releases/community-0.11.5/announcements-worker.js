/* Catnap 0.10.48. Run announcements for one exact playback and Discord tab,
 * independently of the setup windows. Persist delivery state before sending. */
(() => {
  'use strict';
  const KEY = 'catnap-shoulder-control-v1';
  const LEDGER = 'catnap-shoulder-delivery-v1';
  const PREFS = 'catnap-announcements-settings';
  const HOST = 'catnap-managed-show-v1';
  const COMMUNITY = 'catnap-community-show-v1';
  const SESSION = 'catnap-announcements-run';
  const LEGACY_SOURCE = 'catnap-announcement-source-choice';
  const ALARM = 'catnap-announcements-heartbeat';
  const INTERVAL = 2500;
  const LEASE = 12000;
  const Core = globalThis.CatnapShoulderCore;

  let writes = Promise.resolve();
  let activeTask = null;
  let arming = false;
  let checkAgain = false;
  let timer;

  function edit(operation) {
    const pending = writes.then(operation);
    writes = pending.catch(() => {});
    return pending;
  }

  function text(value, limit = 260) {
    return typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, limit) : '';
  }

  function retry(message) {
    const error = Error(message);
    error.retryable = true;
    return error;
  }

  function target(show, mode, tabId) {
    const name = text(show.showName || show.title || show.playlistName, 160);
    return {sourceMode: mode, sourceTabId: tabId, showId: show.id, replay: !!show.replay,
      label: mode === 'inbox' ? (name || (show.mode === 'lp' ? 'Listening Party' : 'After Party')) : (name || 'Theatre show queue')};
  }

  async function sourceFor(tabId, inbox = false) {
    const saved = await chrome.storage.local.get([HOST, COMMUNITY]);
    const host = saved[HOST], queue = saved[COMMUNITY];
    if (inbox) tabId = host?.playerTabId;
    if (!Number.isInteger(tabId)) return null;
    if (host?.playerTabId === tabId && !host.endedAt) return target(host, 'inbox', tabId);
    if (queue?.tabId === tabId && !queue.endedAt) return target(queue, 'queue', tabId);
    if (inbox) return null;
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    const id = Core.playlistId(tab?.url);
    return id ? {sourceMode: 'playlist', sourceTabId: tabId, showId: Core.playlistShowId(id),
      label: text(tab.title, 160) || 'Suno playlist'} : null;
  }

  async function readSource(source, trigger) {
    const {sourceMode, sourceTabId, showId} = source;
    if (sourceMode === 'playlist') {
      const playback = await Core.readPlaylist(sourceTabId);
      if (Core.playlistShowId(playback.playlistId) !== showId || playback.managed)
        throw Error('Theatre changed shows. Start announcements for the current show.');
      if (!playback.open) throw retry('Open the same Theatre to resume announcements.');
      return Core.playlistAnnouncement(playback);
    }

    const key = sourceMode === 'queue' ? COMMUNITY : HOST;
    const stored = (await chrome.storage.local.get(key))[key];
    const show = sourceMode === 'queue' && stored ?
      {...stored, playerTabId: stored.tabId, playerLease: stored.bindingId} : stored;
    if (show?.id === showId && show.endedAt) {
      const error = Error('The show ended.');
      error.finished = true;
      throw error;
    }
    if (!show || show.id !== showId || (show.playerTabId != null && show.playerTabId !== sourceTabId))
      throw Error('Theatre changed shows. Start announcements for the current show.');
    if (show.playerTabId !== sourceTabId) throw retry('Waiting for the same Theatre to reconnect.');
    const request = {target:'catnap-show-tab', action:'status', showId, bindingId:show.playerLease};
    const health = await (sourceMode === 'queue' && globalThis.CatnapCommunityStage ?
      CatnapCommunityStage.ask(sourceTabId, request) :
      chrome.tabs.sendMessage(sourceTabId, request, {frameId:0})).catch(() => null);
    const connection = Core.connection(show, health, source);
    if (connection.stop) throw Error(connection.message);
    if (connection.waiting || health?.stageOpen === false) throw retry('Waiting for the same Theatre to reconnect.');
    if (health.playback?.phase === 'error') throw retry('Theatre playback needs attention.');
    return Core.announcement(show, health, trigger);
  }

  function sameSource(first, second) {
    return !!first && !!second && first.sourceTabId === second.sourceTabId &&
      first.sourceMode === second.sourceMode && first.showId === second.showId;
  }

  async function discordTabs() {
    return (await chrome.tabs.query({url:'https://discord.com/channels/*'})).flatMap(tab => {
      try {
        const dest = Core.destination(tab.url);
        return [{tabId:tab.id, url:dest.url,
          label:(dest.url.includes('/@favorites/') ? 'Favorites · ' : '') + (text(tab.title, 150) || 'Discord text chat')}];
      } catch { return []; }
    });
  }

  async function discord(plan) {
    const results = await chrome.scripting.executeScript({
      target:{tabId:plan.tabId,frameIds:[0]},func:CatnapShoulderDiscord.operate,args:[plan]
    });
    if (results.length !== 1 || !results[0].result) throw Error('The Discord text tab did not respond.');
    return results[0].result;
  }

  async function confirmChannel(run) {
    if (!await chrome.permissions.contains({origins:['https://discord.com/*']}))
      throw Error('Allow Discord access in Announcements setup.');
    const tab = await chrome.tabs.get(run.tabId).catch(() => null);
    if (tab?.url !== run.url) throw Error('The Discord text tab changed or closed. Choose its channel again.');
  }

  function boundedLedger(records) {
    return Object.fromEntries(Object.entries(records).sort((a,b)=>(b[1].at||0)-(a[1].at||0)).slice(0,500));
  }

  async function revise(runId, apply) {
    return edit(async () => {
      const stored = await chrome.storage.local.get([KEY, LEDGER]);
      const run = stored[KEY];
      if (run?.runId !== runId) return false;
      const records = stored[LEDGER] || {};
      const result = apply(run, records);
      if (!result) return false;
      await chrome.storage.local.set({[KEY]:result.run, ...(result.ledger ? {[LEDGER]:boundedLedger(records)} : {})});
      return true;
    });
  }

  async function pause(run, reason, level = 'paused') {
    return revise(run.runId, current => ({run:{...current, enabled:false, leaseUntil:0,
      attention:{message:text(reason), deliveryId:current.pendingId || null, level}}}));
  }

  async function heartbeat(run, blocked = '', preview) {
    return revise(run.runId, current => current.enabled && {run:{...current,
      leaseUntil:Date.now()+LEASE,blocked,preview:preview ?? current.preview}});
  }

  async function finish(run, item, result) {
    return revise(run.runId, (current, records) => {
      const previous = records[item.id];
      if (current.pendingId !== item.id || previous?.status !== 'sending') return null;
      if (result.sent) {
        records[item.id] = {...previous, status:'sent', at:Date.now(), messageId:result.messageId};
        return {run:{...current,pendingId:null,lastSent:Date.now(),lastDeliveryId:item.id},ledger:true};
      }
      if (result.deferred) {
        delete records[item.id];
        return {run:{...current,pendingId:null,blocked:text(result.message)},ledger:true};
      }
      const message = text(result.message || result.error || 'Check Discord for this announcement.');
      records[item.id] = {...previous, status:'uncertain', error:message, diagnostic:result.diagnostic || null};
      return {run:{...current,enabled:false,leaseUntil:0,attention:{message,deliveryId:item.id,level:'paused'}},ledger:true};
    });
  }

  async function deliver(run, item) {
    const staged = await revise(run.runId, (current, records) => {
      if (!current.enabled || current.pendingId || records[item.id]) return null;
      records[item.id] = {status:'sending', text:item.text, at:Date.now(), destination:current.url,
        showId:item.showId, entryId:item.entryId, trigger:item.trigger || current.trigger};
      return {run:{...current,pendingId:item.id,leaseUntil:Date.now()+LEASE},ledger:true};
    });
    if (!staged) return {error:'Announcements changed before sending.'};
    const plan = {...run,text:item.text,mentionIds:item.mentionIds};
    let result;
    try {
      const prepared = await discord({...plan,op:'prepare',expiresAt:Date.now()+6000});
      if (!prepared.prepared) result = prepared;
      else {
        const sent = await globalThis.CatnapSendSongAnnouncement({...plan,deliveryId:item.id,
          mentionSignature:prepared.mentionSignature,deadline:Date.now()+8000});
        result = sent.attempted ? await discord({...plan,op:'verify',before:prepared.before}) :
          {error:sent.error || 'The prepared Discord draft is ready for review.'};
      }
    } catch (error) { result = {error:error.message}; }
    await finish(run,item,result);
    return result;
  }

  async function tick() {
    const stored = await chrome.storage.local.get([KEY, LEDGER]);
    const run = stored[KEY];
    if (!run?.enabled) {
      if (!arming) await chrome.alarms.clear(ALARM);
      return false;
    }
    const armed = (await chrome.storage.session.get(SESSION))[SESSION];
    if (armed !== run.runId) {
      await pause(run, 'Start announcements again for this browser session.');
      return false;
    }
    if (run.pendingId) {
      await pause(run, 'Check Discord for the previous announcement before resuming.');
      return false;
    }

    try {
      await confirmChannel(run);
      const item = await readSource(run,run.trigger);
      const ready = await discord({...run,op:'inspect',text:'',mentionIds:[]});
      if (ready.deferred) {
        await heartbeat(run,ready.message || 'Waiting for the Discord text editor.');
        return true;
      }
      if (!ready.ready) throw Error(ready.error || 'Open the selected Discord text chat.');
      if (!item || item.id === run.skipCurrent) {
        await heartbeat(run,'',item?.text || '');
        return true;
      }
      const previous = Core.previousDelivery(stored[LEDGER] || {},item);
      if (previous) {
        const [id, recorded] = previous;
        if (['uncertain','sending'].includes(recorded.status)) {
          await revise(run.runId, current => current.enabled && {run:{...current,enabled:false,pendingId:id,leaseUntil:0,
            attention:{message:'Check Discord for the previous announcement before resuming.',deliveryId:id,level:'paused'}}});
          return false;
        }
        await heartbeat(run,'',item.text);
        return true;
      }
      if (!await heartbeat(run,'',item.text) || Date.now()-(run.lastSent || 0)<15000) return true;
      const fresh = await readSource(run,run.trigger);
      if (fresh?.id === item.id && fresh.text === item.text) await deliver(run,item);
      return true;
    } catch (error) {
      if (error.retryable) {
        await heartbeat(run,error.message);
        return true;
      }
      await pause(run,error.message,error.finished?'finished':'paused');
      return false;
    }
  }

  function wake() {
    clearTimeout(timer);
    checkAgain = true;
    if (activeTask) return;
    activeTask = (async () => {
      let next = false;
      while (checkAgain) {
        checkAgain = false;
        next = await tick();
      }
      if (next) timer = setTimeout(wake,INTERVAL);
    })().catch(async error => {
      const run = (await chrome.storage.local.get(KEY))[KEY];
      if (run?.enabled) await pause(run,error.message || 'Announcements could not check the show.');
    }).finally(() => {
      activeTask = null;
      if (checkAgain) wake();
    });
  }

  function settings(value = {}) {
    return {
      tabId:Number.isInteger(value.tabId) ? value.tabId : null,
      url:text(value.url, 180), trigger:value.trigger === 'play' ? 'play' : 'load',
      includeCurrent:value.includeCurrent === true,
    };
  }

  async function configure(value) {
    const prefs = settings(value);
    if (prefs.tabId !== null) prefs.url = Core.destination(prefs.url).url;
    await chrome.storage.local.set({[PREFS]:prefs});
  }

  async function begin(source, value, pin = false) {
    if (arming) throw Error('Checking the selected channel.');
    arming = true;
    try {
      if (!source) throw Error('Connect Theatre playback for this show first.');
      if (!pin && typeof chrome.debugger?.attach !== 'function')
        throw Error('Browser keyboard access is unavailable for Announcements.');
      const prior = (await chrome.storage.local.get(KEY))[KEY];
      if (prior?.enabled && (await chrome.storage.session.get(SESSION))[SESSION] === prior.runId)
        throw Error('Announcements is already running. Stop that session first.');
      if (prior?.pendingId || prior?.attention?.deliveryId)
        throw Error('Resolve the previous Discord delivery before starting again.');
      const prefs = settings(value);
      await configure(prefs);
      if (!Number.isInteger(prefs.tabId)) throw Error('Choose the Discord text tab for announcements.');
      const destination = Core.destination(prefs.url);
      const trigger = source.sourceMode === 'playlist' ? 'play' : prefs.trigger;
      const run = {...source,...destination, tabId:prefs.tabId,trigger,runId:crypto.randomUUID(),
        epoch:Date.now(),enabled:!pin,leaseUntil:pin?0:Date.now()+LEASE};
      await confirmChannel(run);
      const item = await readSource(source,trigger);
      run.preview = item?.text || '';
      const check = await discord({...run,op:'inspect',text:'',mentionIds:[]});
      if (!check.ready && !check.deferred) throw Error(check.error || 'Open the selected Discord text chat.');
      if (check.deferred) run.blocked = text(check.message);
      if (!pin && prefs.includeCurrent !== true) run.skipCurrent = item?.id || null;
      // Retain spacing across an explicit stop/start in the same show.
      if (sameSource(prior,source)) {
        run.lastSent = prior.lastSent || 0;
        run.lastDeliveryId = prior.lastDeliveryId || null;
      }
      if (pin) {
        await chrome.storage.session.remove(SESSION);
        await chrome.alarms.clear(ALARM);
      } else {
        await chrome.alarms.create(ALARM,{periodInMinutes:.5});
        await chrome.storage.session.set({[SESSION]:run.runId});
      }
      await edit(() => chrome.storage.local.set({[KEY]:run}));
      if (!pin) wake();
    } finally { arming = false; }
  }

  async function stop(source) {
    const run = (await chrome.storage.local.get(KEY))[KEY];
    if (!run?.enabled) return;
    if (!sameSource(run,source)) throw Error('Open Announcements for the Theatre that is running the session.');
    globalThis.CatnapCancelAnnouncement(run.runId);
    await pause(run,run.pendingId?'Check Discord for the previous announcement.':'Announcements stopped.','stopped');
    await chrome.storage.session.remove(SESSION);
    await chrome.alarms.clear(ALARM);
    clearTimeout(timer);
  }

  async function resolve(action) {
    await edit(async () => {
      const stored = await chrome.storage.local.get([KEY,LEDGER]);
      const run = stored[KEY], records = stored[LEDGER] || {};
      const id = run?.pendingId || run?.attention?.deliveryId;
      if (!id || !['uncertain','sending'].includes(records[id]?.status) || run?.enabled) return;
      const item = records[id];
      records[id] = {...item,status:action==='posted'?'sent-manual':'skipped',at:Date.now()};
      await chrome.storage.local.set({[KEY]:{...run,pendingId:null,attention:null,
        lastDeliveryId:action==='posted'?id:run.lastDeliveryId},[LEDGER]:boundedLedger(records)});
    });
  }

  async function view(source) {
    const {[KEY]:run,[LEDGER]:ledger,[PREFS]:saved} = await chrome.storage.local.get([KEY,LEDGER,PREFS]);
    const owner = (await chrome.storage.session.get(SESSION))[SESSION];
    const match = sameSource(run,source);
    const running = !!run?.enabled && run.runId === owner;
    const active = running && match && run.leaseUntil > Date.now();
    const pendingId = run?.pendingId || run?.attention?.deliveryId;
    const pending = ledger?.[pendingId];
    const unresolved = !run?.enabled && ['uncertain','sending'].includes(pending?.status);
    let label = 'Off', tone = 'off', detail = 'Choose a Discord text tab when you want to announce songs.';
    if (active && run.blocked) {
      label = 'Blocked'; tone = 'alarm'; detail = run.blocked;
    } else if (active) {
      label = 'Running'; tone = 'active'; detail = run.trigger === 'load' ?
        'Watching for the next song to load.' : 'Watching for the next song to start.';
    } else if (unresolved || run?.attention?.message && run.attention.level !== 'finished' && (match || !source)) {
      label = run?.attention?.level === 'stopped' && !unresolved ? 'Stopped' : 'Paused';
      tone = 'alarm'; detail = run?.attention?.message || 'Check the previous Discord delivery.';
    } else if (run?.enabled) {
      label = match ? 'Check connection' : 'Check source'; tone = 'alarm';
      detail = match ? 'The announcement heartbeat expired. Check the linked Theatre.' :
        'Announcements are pinned to a different Theatre.';
    } else if (!source?.replay && (source?.sourceMode === 'inbox' || source?.sourceMode === 'queue')) {
      label = 'Start needed'; tone = 'alarm'; detail = 'Start announcements for this show.';
    }
    return {source, active, bound:match, running, label, tone, detail,
      resumeAt:active ? run.leaseUntil : null,
      preview:match ? run.preview || '' : '', lastDelivery:match ? ledger?.[run?.lastDeliveryId]?.text || '' : '',
      pinned:match && run.url || '',
      lastResult:ledger?.[run?.lastDeliveryId]?.status === 'sent-manual' ? 'Marked posted by the host.' : 'Verified in Discord.',
      unresolved:unresolved ? {text:pending.text,destination:pending.destination} : null,
      settings:settings(saved || run),
    };
  }

  async function control(source, action, value) {
    if (action === 'channels') {
      const current = await view(source);
      if (source && !current.active) {
        const song = await readSource(source,current.settings.trigger).catch(() => null);
        current.preview = song?.text || '';
      }
      return {...current,channels:await discordTabs()};
    }
    if (action === 'configure') await configure(value);
    else if (action === 'start' || action === 'pin') {
      try {await begin(source,value,action==='pin');}
      catch (error) {
        if (source && action==='start') await edit(async () => {
          const previous = (await chrome.storage.local.get(KEY))[KEY];
          if (previous?.enabled || previous?.pendingId || previous?.attention?.deliveryId) return;
          await chrome.storage.local.set({[KEY]:{...previous,...source,enabled:false,leaseUntil:0,
            attention:{message:text(error.message),level:'paused',deliveryId:null}}});
        });
        throw error;
      }
    } else if (action === 'stop') await stop(source);
    else if (action === 'posted' || action === 'skip') await resolve(action);
    else if (action === 'open-chat') {
      const {settings:prefs,unresolved} = await view(source);
      const tabs = await discordTabs();
      const target = tabs.find(tab=>unresolved ? tab.url === unresolved.destination :
        tab.tabId === prefs.tabId && tab.url === prefs.url);
      if (!target) throw Error('Open the pinned Discord text channel and refresh the list.');
      const tab = await chrome.tabs.update(target.tabId,{active:true});
      await chrome.windows.update(tab.windowId,{focused:true});
    } else if (action !== 'status') throw Error('Unknown Announcements control.');
    return view(source);
  }

  async function verifySource(run, plan) {
    const item = await readSource(run,run.trigger);
    if (plan.deliveryId.startsWith(run.showId+'|hq|') && plan.text.startsWith('Listen in high quality ')) return;
    const match = run.trigger === 'load' ?
      value => value?.replace(/^(?:Up next|Now playing): /,'') : value => value;
    if (item?.id !== plan.deliveryId || match(item.text) !== match(plan.text))
      throw Error('The playing song changed. Review the Discord draft.');
  }

  async function hq(sourceTabId,text) {
    const run = (await chrome.storage.local.get(KEY))[KEY];
    if (!run?.enabled || run.sourceTabId !== sourceTabId ||
        (await chrome.storage.session.get(SESSION))[SESSION] !== run.runId)
      return {error:'Start Announcements for this Theatre first.'};
    if (activeTask) await activeTask;
    if (activeTask) return {error:'The announcer is busy. Try the HQ announcement again.'};
    const item = {id:run.showId+'|hq|'+crypto.randomUUID(),showId:run.showId,text,mentionIds:[],trigger:'hq'};
    activeTask = (async () => {
      await confirmChannel(run);
      await readSource(run,run.trigger);
      const inspect = await discord({...run,op:'inspect',text:'',mentionIds:[]});
      if (!inspect.ready) return {error:inspect.message || inspect.error || 'Check the Discord editor.'};
      return deliver(run,item);
    })().finally(() => {activeTask=null;wake();});
    return activeTask;
  }

  chrome.runtime.onMessage.addListener((message,sender,reply) => {
    if (message?.target !== 'catnap-announcements-setup' || sender.id !== chrome.runtime.id || sender.frameId !== 0) return;
    const [page] = (sender.url || '').split('?');
    const inbox = page === chrome.runtime.getURL('show.html');
    const legacy = page === chrome.runtime.getURL('shoulder.html');
    if (!inbox && !legacy) return;
    (async () => {
      const sourceTabId = legacy ? (await chrome.storage.session.get(LEGACY_SOURCE))[LEGACY_SOURCE]?.tabId : null;
      const source = await sourceFor(sourceTabId,inbox || !Number.isInteger(sourceTabId));
      return control(source,message.action,message.settings);
    })().then(reply,error=>reply({error:error.message}));
    return true;
  });

  chrome.storage.onChanged.addListener((changes,area) => {
    const change = area === 'local' && (changes[HOST] || changes[COMMUNITY]);
    if (!change) return;
    const before = change.oldValue, after = change.newValue;
    if (before?.id !== after?.id || before?.endedAt !== after?.endedAt ||
        before?.playerTabId !== after?.playerTabId || before?.tabId !== after?.tabId ||
        before?.playback?.phase !== after?.playback?.phase ||
        before?.playback?.current?.id !== after?.playback?.current?.id) wake();
  });
  chrome.alarms.onAlarm.addListener(alarm => {if (alarm.name === ALARM) wake();});
  chrome.runtime.onStartup.addListener(wake);
  chrome.tabs.onRemoved.addListener(tabId => {
    void chrome.storage.local.get(KEY).then(({[KEY]:run}) => {
      if (run?.enabled && [run.sourceTabId,run.tabId].includes(tabId)) wake();
    });
  });

  globalThis.CatnapAnnouncements = {
    control,verifySource,hq,
    async fromPresentation(tab,message) {
      return control(await sourceFor(tab.id),message.announceAction,message.settings);
    },
  };
})();
