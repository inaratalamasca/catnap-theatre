/* Catnap presentation controls, version 0.10.24.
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
  const SUNO = /^https:\/\/(?:www\.)?suno\.com\//;
  const ACTIONS = new Set(['state','set-settings','field','button','preset','file-begin','file-chunk','file-finish','file-cancel','open-media','stage-show','stage-clear','stage-clear-all']);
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
  async function open(tabId,kind='presentation') {
    const openingKey=kind+':'+tabId,page=kind==='media'?BOARD:PANEL;
    if (opening.has(openingKey)) return opening.get(openingKey);
    const pending = (async () => {
      const data = (await chrome.storage.session.get(KEY))[KEY] || {};
      for (const [nonce, binding] of Object.entries(data)) {
        if (binding.tabId !== tabId || (binding.kind||'presentation')!==kind) continue;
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
  chrome.windows.onRemoved.addListener(windowId => {
    void mutate(data => {for(const [nonce,binding] of Object.entries(data))if(binding.windowId===windowId)delete data[nonce];});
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
    if (!message || message.target !== 'presentation-worker' || sender.id !== chrome.runtime.id) return;
    (async () => {
      if (message.action === 'open') {
        if (!Number.isInteger(sender.tab?.id) || !SUNO.test(sender.url || '')) throw Error('Open presentation controls from your Suno Theatre.');
        return open(sender.tab.id);
      }
      if (!ACTIONS.has(message.action) && message.action!=='shortcut-arm') throw Error('Unknown presentation control.');
      if (typeof message.control !== 'string') throw Error('Untrusted presentation control window.');
      const binding = (await chrome.storage.session.get(KEY))[KEY]?.[message.control];
      const expected=(binding?.kind==='media'?BOARD:PANEL)+'?control='+message.control;
      if(sender.url!==expected)throw Error('Untrusted presentation control window.');
      if (!binding || !Number.isInteger(binding.tabId)) throw Error('This control window is no longer linked. Reopen it from Theatre.');
      if(binding.kind==='media'&&!['state','set-settings','stage-show','stage-clear','stage-clear-all','shortcut-arm'].includes(message.action))throw Error('The Media board controls only visual stages and layout.');
      const tab = await chrome.tabs.get(binding.tabId);
      if (tab.url && !SUNO.test(tab.url)) throw Error('The linked Suno tab has changed. Reopen controls from Theatre.');
      if(message.action==='shortcut-arm'){
        if(binding.kind!=='media'||typeof message.enabled!=='boolean')throw Error('Open the linked Media board to arm shortcuts.');
        const armed = (await chrome.storage.session.get(SHORTCUT_TAB))[SHORTCUT_TAB];
        if(message.enabled||armed===binding.tabId)
          await chrome.storage.session.set({[SHORTCUT_TAB]:message.enabled?binding.tabId:null,[SHORTCUT_RESULT]:null});
        return {armed:message.enabled};
      }
      if(message.action==='open-media')return open(binding.tabId,'media');
      const command = {...message,target:'presentation-tab'};
      delete command.control;
      const result = await chrome.tabs.sendMessage(binding.tabId,command);
      if(binding.kind!=='media'||!result||result.error)return result;
      const shortcuts = await chrome.storage.session.get([SHORTCUT_TAB,SHORTCUT_RESULT]);
      const last = shortcuts[SHORTCUT_RESULT];
      return {...result, shortcutsArmed:shortcuts[SHORTCUT_TAB]===binding.tabId,
        shortcutResult:last?.tabId===binding.tabId?last.text:''};
    })().then(reply,error => reply({error:error.message || 'Presentation control failed.'}));
    return true;
  });
})();
