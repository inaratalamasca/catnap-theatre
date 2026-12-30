/* Catnap Community 0.10.38. Route commands to one verified extension Theatre tab. */
(() => {
  'use strict';
  const NAME = 'catnap-community-stage';
  const page = chrome.runtime.getURL('theatre.html');
  if (typeof document === 'undefined') {
    const ports = new Map();
    chrome.runtime.onConnect.addListener(port => {
      const sender = port.sender;
      if (port.name !== NAME) return;
      const id = sender.tab?.id;
      if (sender.id !== chrome.runtime.id || sender.url !== page || sender.frameId !== 0 || !Number.isInteger(id)) {
        port.disconnect();
        return;
      }
      const calls = new Map();
      const stage = {port,calls};
      ports.set(id, stage);
      port.onMessage.addListener(reply => {
        const pending = calls.get(reply.id);
        if (pending) {calls.delete(reply.id);clearTimeout(pending.timer);pending.resolve(reply.result);}
      });
      port.onDisconnect.addListener(() => {
        if (ports.get(id) === stage) ports.delete(id);
        for (const call of calls.values()) { clearTimeout(call.timer);call.reject(Error('Theatre reconnected. Try again.')); }
        calls.clear();
      });
    });
    function ask(tabId, message, options = {frameId:0}) {
      const stage = ports.get(tabId);
      if (!stage) return chrome.tabs.sendMessage(tabId, message, options);
      const id = crypto.randomUUID();
      return new Promise((resolve,reject) => {
        const timer = setTimeout(() => {stage.calls.delete(id);reject(Error('Theatre did not answer.'));},16000);
        stage.calls.set(id,{resolve,reject,timer});
        try { stage.port.postMessage({id,message}); }
        catch (error) { stage.calls.delete(id);clearTimeout(timer);reject(error); }
      });
    }
    globalThis.CatnapCommunityStage = {ask};
    return;
  }
  if (location.href !== page) return;
  function open() {
    const port = chrome.runtime.connect({name:NAME});
    port.onMessage.addListener(async request => {
      const message = request.message;
      let result;
      try {
        if (message.target === 'catnap-show-tab') result = await CatnapManagedShow.receive(message);
        else if (message.target === 'presentation-tab') {
          if (message.action === 'toggle-theatre') {CatnapTheatreView.open(true);result={ok:true};}
          else result = await CatnapCommunityPresentation(message);
        }
        else result = CatnapVisualStages.receive(message);
      } catch (error) { result = {error:error.message}; }
      try { port.postMessage({id:request.id,result}); } catch { /* A worker restart can retire this request. */ }
    });
    port.onDisconnect.addListener(() => {if (chrome.runtime?.id) setTimeout(open,500);});
  }
  open();
})();
