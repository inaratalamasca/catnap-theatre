/* Catnap presentation controls, version 0.11.5. Allow the linked panel to switch show screens.
 * Pin controls to their Suno tab and send deck shortcuts to the armed Theatre.
 */
(() => {
  'use strict';
  const PANEL = chrome.runtime.getURL('presentation-panel.html');
  const BOARD = chrome.runtime.getURL('media-board.html');
  const KEY = 'presentationControlWindows';
  const SHORTCUT_TAB = 'catnapMediaShortcutTab';
  const SHORTCUT_RESULT = 'catnapMediaShortcutResult';
  const PAD_COMMAND = /^catnap-pad-[1-8]$/;
  const STAGE_NAMES = CatnapStageLayout.ids;
  const stageKey = (tabId, slot) => 'catnap-stage-pick:'+tabId+':'+slot;
  const stageConfig = tabId => stageKey(tabId, 'configuration');
  const SUNO = /^https:\/\/(?:www\.)?suno\.com\//;
  const localStage = chrome.runtime.getURL('theatre.html');
  const isTheatre = url => SUNO.test(url || '') || (!!globalThis.CatnapCommunityStage && url === localStage);
  const VISUAL_ACTIONS = ['stage-show','stage-enable','stage-clear','stage-clear-all','stage-reset','stage-wipe'];
  const ACTIONS = new Set(['state','scene','set-settings','field','button','preset','file-begin','file-chunk','file-finish','file-cancel','open-media','announcement-setup',...VISUAL_ACTIONS]);
  const additional = globalThis.CatnapPresentationActions || {};
  const opening = new Map();
  let mutations = Promise.resolve();
  function mutate(update) {
    const result = mutations.then(async () => {
      const data = (await chrome.storage.session.get(KEY))[KEY] || {};
      await update(data);
      await chrome.storage.session.set({[KEY]:data});
      return data;
    });
    mutations = result.catch(() => {});
    return result;
  }
  const desktops=globalThis.CatnapControlTabs?.install({KEY,PANEL,BOARD,isTheatre,mutate});
  async function open(tabId,kind='presentation') {
    const openingKey=kind+':'+tabId,page=kind==='media'?BOARD:PANEL;
    if (opening.has(openingKey)) return opening.get(openingKey);
    const pending = (async () => {
      const data = (await chrome.storage.session.get(KEY))[KEY] || {};
      for (const [nonce, binding] of Object.entries(data)) {
        if (binding.desk || binding.tabId !== tabId || (binding.kind||'presentation')!==kind) continue;
        try { await chrome.windows.update(binding.windowId,{focused:true}); return {opened:true}; }
        catch (_) { await mutate(next => {delete next[nonce];}); }
      }
      const nonce = crypto.randomUUID();
      // Store source binding before the page loads and asks for its first state.
      await mutate(next => {next[nonce]={tabId,windowId:null,kind};});
      try {
        const window = await chrome.windows.create({url:page+'?control='+nonce,type:'popup',width:kind==='media'?880:470,height:880});
        await mutate(next => {if(next[nonce])next[nonce].windowId=window.id;});
        return {opened:true};
      } catch (error) {
        await mutate(next => {delete next[nonce];});
        throw error;
      }
    })().finally(() => opening.delete(openingKey));
    opening.set(openingKey,pending);
    return pending;
  }
  globalThis.CatnapCommunityOpenPresentation=tabId=>open(tabId);
  chrome.windows.onRemoved.addListener(windowId => {
    void mutate(data => {for(const [nonce,binding] of Object.entries(data))if(!binding.desk && binding.windowId===windowId)delete data[nonce];});
  });
  chrome.tabs.onRemoved.addListener(tabId => {
    void chrome.storage.session.remove([...STAGE_NAMES.map(slot=>stageKey(tabId,slot)),stageConfig(tabId)]).catch(()=>{});
  });
  chrome.commands?.onCommand.addListener(command => {
    if (!PAD_COMMAND.test(command)) return;
    void (async () => {
      const tabId = (await chrome.storage.session.get(SHORTCUT_TAB))[SHORTCUT_TAB];
      if (!Number.isInteger(tabId)) return;
      const pad = (await chrome.storage.local.get(command))[command];
      if (!pad) return;
      let result;
      try {
        const tab = await chrome.tabs.get(tabId);
        if (tab.url && !SUNO.test(tab.url)) throw Error('Open the linked Suno Theatre to use pad shortcuts.');
        const reply = await chrome.tabs.sendMessage(tabId, {target:'presentation-tab',
          action:'stage-show', slot:pad.stage, id:pad.id, name:pad.name}, {frameId:0});
        if (!reply || reply.error) throw Error(reply?.error || 'Open Theatre to use pad shortcuts.');
        result = pad.name + ' triggered.';
      } catch (error) {
        result = error.message;
      }
      await chrome.storage.session.set({[SHORTCUT_RESULT]:{tabId,text:result}});
    })().catch(()=>{});
  });
  chrome.runtime.onMessage.addListener((message,sender,reply) => {
    if(message?.target==='catnap-stage-picks'){
      if(sender.id!==chrome.runtime.id||sender.frameId!==0||
        !Number.isInteger(sender.tab?.id)||!SUNO.test(sender.url||''))return;
      const tabId=sender.tab.id;
      (async()=>{
        if(message.action==='load'){
          const stored=await chrome.storage.session.get([...STAGE_NAMES.map(slot=>stageKey(tabId,slot)),stageConfig(tabId)]);
          return {...Object.fromEntries(STAGE_NAMES.map(slot=>[slot,stored[stageKey(tabId,slot)]||null])),
            enabled:CatnapStageLayout.normalize(stored[stageConfig(tabId)])};
        }
        if(message.action==='configure'){
          return chrome.storage.session.set({[stageConfig(tabId)]:CatnapStageLayout.normalize(message.enabled)});
        }
        if(message.action==='clear-all')return chrome.storage.session.remove(STAGE_NAMES.map(slot=>stageKey(tabId,slot)));
        if(!STAGE_NAMES.includes(message.slot))throw Error('Unknown visual stage.');
        const key=stageKey(tabId,message.slot);
        if(message.action==='clear')return chrome.storage.session.remove(key);
        if(message.action!=='save'||!CatnapMediaLibrary.idOK(message.id)||typeof message.name!=='string')
          throw Error('Invalid stage choice.');
        return chrome.storage.session.set({[key]:{id:message.id,name:message.name.slice(0,80),scale:CatnapStageLayout.scale(message.scale)}});
      })().then(reply,error=>reply({error:error.message}));
      return true;
    }
    if (!message || message.target !== 'presentation-worker' || sender.id !== chrome.runtime.id) return;
    (async () => {
      if (message.action === 'open') {
        if (!Number.isInteger(sender.tab?.id) || !isTheatre(sender.url)) throw Error('Open presentation controls from your Suno Theatre.');
        return open(sender.tab.id);
      }
      const handle = Object.hasOwn(additional,message.action) ? additional[message.action] : null;
      if (!ACTIONS.has(message.action) && !['shortcut-arm','review-arm','review-mcp','focus-theatre'].includes(message.action) && !handle) throw Error('Unknown presentation control.');
      if (typeof message.control !== 'string') throw Error('Untrusted presentation control window.');
      // A new tab can request state while the worker is still recording its browser tab ID.
      if(desktops)await desktops.ready();
      const binding = (await chrome.storage.session.get(KEY))[KEY]?.[message.control];
      const expected=(binding?.kind==='media'?BOARD:PANEL)+'?control='+message.control;
      if(sender.url!==expected||(binding?.desk&&!desktops?.owns(binding,sender)))throw Error('Untrusted presentation control window.');
      if (!binding || !Number.isInteger(binding.tabId)) throw Error('This control window is no longer linked. Reopen it from Theatre.');
      if(binding.kind==='media'&&!['state','set-settings',...VISUAL_ACTIONS,'shortcut-arm','review-arm','review-mcp','focus-theatre'].includes(message.action))throw Error('The Media Board controls only visual stages and layout.');
      const tab = await chrome.tabs.get(binding.tabId);
      if (tab.url && !isTheatre(tab.url)) throw Error('The linked tab has changed. Reopen controls from Theatre.');
      if(message.action==='focus-theatre'){
        await chrome.tabs.update(tab.id,{active:true});
        await chrome.windows.update(tab.windowId,{focused:true});
        return {focused:true};
      }
      if(message.action==='shortcut-arm'){
        if(binding.kind!=='media'||typeof message.enabled!=='boolean')throw Error('Open the linked Media board to arm shortcuts.');
        const armed = (await chrome.storage.session.get(SHORTCUT_TAB))[SHORTCUT_TAB];
        if(message.enabled||armed===binding.tabId)
          await chrome.storage.session.set({[SHORTCUT_TAB]:message.enabled?binding.tabId:null,[SHORTCUT_RESULT]:null});
        return {armed:message.enabled};
      }
      const review = globalThis.CatnapReviewVisuals;
      if(message.action==='review-arm'){
        if(binding.kind!=='media'||!review||typeof message.enabled!=='boolean')throw Error('Open the linked Host Media Board to arm Media Library control.');
        return {armed:await review.arm(tab,message.enabled)};
      }
      if(message.action==='review-mcp'){
        if(binding.kind!=='media'||!review||typeof message.enabled!=='boolean')throw Error('Open the linked Host Media Board to enable MCP control.');
        await review.setMcp(tab,message.enabled);
        return {enabled:message.enabled};
      }
      if(message.action==='announcement-setup') {
        if(!globalThis.CatnapAnnouncements)throw Error('Announcements setup is unavailable.');
        return CatnapAnnouncements.fromPresentation(tab,message);
      }
      if(handle)return handle(tab,message);
      if(message.action==='open-media')return binding.desk?desktops.media(binding):open(binding.tabId,'media');
      const command = {...message,target:'presentation-tab'};
      delete command.control;
      const result = tab.url===localStage&&globalThis.CatnapCommunityStage?
        await CatnapCommunityStage.ask(binding.tabId,command):
        await chrome.tabs.sendMessage(binding.tabId,command);
      if(binding.kind!=='media'||!result||result.error)return result;
      const shortcuts = await chrome.storage.session.get([SHORTCUT_TAB,SHORTCUT_RESULT]);
      const last = shortcuts[SHORTCUT_RESULT];
      return {...result, sourceTabNumber:tab.index+1,shortcutsArmed:shortcuts[SHORTCUT_TAB]===binding.tabId,
        reviewAvailable:!!review,reviewArmed:review ? await review.armed(tab) : false,
        reviewMcp:await globalThis.CatnapTheatreMcp?.status(tab),
        shortcutResult:last?.tabId===binding.tabId?last.text:''};
    })().then(reply,error => reply({error:error.message || 'Presentation control failed.'}));
    return true;
  });
})();
