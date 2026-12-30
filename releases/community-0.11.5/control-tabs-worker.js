/* Catnap control tabs v1.0.0 · Host and Community
 * Keep Presentation attached to a specific Theatre and let the native show
 * page own all setup, queue, dialog and file picker permissions. The companion
 * Media tab receives a separate visual-only binding. Nothing here moves,
 * activates or reloads the cast unless the operator chooses Show Theatre.
 */
(() => {
  'use strict';
  const VERSION='1.0.0', TARGET='catnap-control-tabs';
  const validId=n=>Number.isInteger(n)&&n>=0;
  function install({KEY,PANEL,BOARD,isTheatre,mutate}){
    const community=!!globalThis.CatnapCommunityStage;
    const SHOW=chrome.runtime.getURL(community?'queue.html':'show.html');
    const RADIO=chrome.runtime.getURL('broadcast.html');
    const key=community?'catnap-community-show-v1':'catnap-managed-show-v1';
    const read=async()=>(await chrome.storage.session.get(KEY))[KEY]||{};
    const get=id=>validId(id)?chrome.tabs.get(id).catch(()=>null):null;
    const page=(token,b)=>b.kind==='media'?BOARD+'?control='+token:SHOW;
    const eligible=tab=>!!tab&&isTheatre(tab.url)&&(!tab.pendingUrl||isTheatre(tab.pendingUrl));
    // All tab actions share a single queue. This also serializes the first
    // status requests from pages that may already have loaded during create.
    let tail=Promise.resolve();
    function run(fn){
      const pending=tail.then(fn);
      tail=pending.catch(()=>{});
      return pending;
    }
    async function activeStage(){
      const show=(await chrome.storage.local.get(key))[key];
      const tab=await get(community?show?.tabId:show?.playerTabId??show?.handoffTabId);
      return eligible(tab)?tab:null;
    }
    function owns(b,sender){
      return b.panelTabId===sender.tab?.id && (b.kind==='media'?sender.frameId===0:
        sender.frameId>0&&sender.tab.url===SHOW);
    }
    async function findPanels(data){
      const found=[];
      for(const [token,b] of Object.entries(data)){
        if(!b.desk)continue;
        const tab=await get(b.panelTabId);
        const url=page(token,b);
        if(!tab||tab.url!==url&&tab.pendingUrl!==url||tab.pendingUrl&&tab.pendingUrl!==url)continue;
        found.push({token,b,tab});
      }
      return found;
    }
    async function focus(tab){
      await chrome.tabs.update(tab.id,{active:true});
      await chrome.windows.update(tab.windowId,{focused:true});
      return {ok:true};
    }
    async function createTab(url,windowId){
      if(validId(windowId))return chrome.tabs.create({url,windowId,active:false});
      // A normal, tabbed window keeps an application-window cast on Theatre.
      // Do not maximize it or take the player out of its existing window.
      const win=await chrome.windows.create({type:'normal',url,focused:true});
      const tab=win.tabs?.[0]||(await chrome.tabs.query({windowId:win.id}))[0];
      if(!validId(tab?.id))throw Error('Could not create the controls tab.');
      return tab;
    }
    async function add(panels,group,kind,stage){
      const token=crypto.randomUUID();
      const b={desk:group.desk,managed:group.managed,waiting:!!group.waiting,tabId:stage?.id??null,kind};
      const peer=panels.find(p=>p.b.desk===b.desk&&p.tab.windowId!==stage?.windowId);
      const tab=await createTab(page(token,b),peer?.tab.windowId);
      b.panelTabId=tab.id;b.windowId=tab.windowId;
      await mutate(data=>{data[token]=b;});
      const entry={token,tab,b};
      panels.push(entry);
      return entry;
    }
    async function open(panels,group,stage,view){
      const match=kind=>panels.find(p=>p.b.desk===group.desk&&p.b.kind===kind);
      if(view==='media'&&!stage)throw Error('Connect Theatre before opening the Media Board.');
      const general=match('presentation')||await add(panels,group,'presentation',stage);
      const board=stage&&(match('media')||await add(panels,group,'media',stage));
      return focus((view==='media'?board:general).tab);
    }
    async function status(entry,panels,managed,explicit=null){
      // Opening a linked gear popup after starting setup must bind both
      // tabs to that player until setup selects a managed Theatre.
      const target=managed||explicit;
      const waiting=!!explicit&&!managed;
      const b=entry.b;
      let stage=await get(b.tabId);
      if(!eligible(stage))stage=null;
      // Inbox and queue can be opened before the show has a player. A real
      // change of managed player invalidates the old Presentation nonce.
      // A standalone Theatre can start a new managed show from the same
      // controls. Keep the explicit player until setup actually binds one.
      if(b.managed && (!b.waiting||target) &&
         (b.waiting!==waiting||(target?.id??null)!==b.tabId)){
        stage=target;
        await mutate(data=>{
          for(const [token,record] of Object.entries(data)){
            if(record.desk!==b.desk)continue;
            record.waiting=waiting;
            if(record.tabId===(stage?.id??null))continue;
            record.tabId=stage?.id??null;
            if(record.kind==='presentation'){
              const next=crypto.randomUUID();
              data[next]=record;delete data[token];
              if(entry.token===token)entry.token=next;
            }
          }
        });
        b.waiting=waiting;
        b.tabId=stage?.id??null;
        if(stage&&!panels.some(p=>p.b.desk===b.desk&&p.b.kind==='media'))
          await add(panels,b,'media',stage);
      }
      return {view:b.kind==='media'?'media':'controls',control:stage?entry.token:'',
        stageId:stage?.id??null,stageTitle:stage?.title||(stage?'Theatre':'')};
    }
    async function request(action,sender){
      const data=await read(),panels=await findPanels(data);
      const entry=panels.find(p=>p.tab.id===sender.tab.id&&sender.url===page(p.token,p.b));
      if(action==='status'&&!entry)return null;
      const managed=await activeStage();
      if(entry){
        const state=await status(entry,panels,managed);
        if(action==='status')return state;
        const stage=await get(state.stageId);
        if(action==='focus'){
          if(!eligible(stage))throw Error('Connect Theatre to show the player.');
          return focus(stage);
        }
        return open(panels,entry.b,stage,action);
      }
      // Pop-ups may open the tabs. Source identity comes exclusively from
      // the worker's own existing binding, never from a caller-supplied ID.
      let stage=managed, follow=true;
      if(sender.url!==SHOW&&!(sender.url===RADIO&&!community)){
        const token=new URL(sender.url).searchParams.get('control');
        const b=data[token];
        if(!b||b.desk||b.windowId!==sender.tab.windowId||
           sender.url!==(b.kind==='media'?BOARD:PANEL)+'?control='+token)
          throw Error('Reopen controls from the linked Theatre.');
        stage=await get(b.tabId);
        if(!eligible(stage))throw Error('The linked Theatre is no longer available.');
        follow=!managed||managed.id===stage.id;
      }
      if(action==='focus')throw Error('Open the controls tab first.');
      const found=panels.find(p=>p.b.tabId===(stage?.id??null))||
        (follow&&panels.find(p=>p.b.managed&&!p.b.waiting))||
        (!stage&&new Set(panels.map(p=>p.b.desk)).size===1&&panels[0]);
      if(found && found.b.managed)await status(found,panels,managed,stage);
      const group=found?.b||{desk:crypto.randomUUID(),managed:follow,waiting:!!stage&&!managed};
      if(found&&!stage)stage=await get(group.tabId);
      return open(panels,group,stage,action);
    }
    // Keep a visible Media tab current even when the show tab is hidden.
    // Do not react to routine clock/queue updates.
    const player=s=>community?s?.tabId:s?.playerTabId??s?.handoffTabId;
    chrome.storage.onChanged.addListener((changes,area)=>{
      const diff=area==='local'&&changes[key];
      if(!diff||player(diff.oldValue)===player(diff.newValue))return;
      void run(async()=>{
        const panels=await findPanels(await read());
        if(!panels.length)return;
        const managed=await activeStage(),seen=new Set();
        for(const panel of panels){
          if(!panel.b.managed||seen.has(panel.b.desk))continue;
          seen.add(panel.b.desk);
          await status(panel,panels,managed);
        }
      }).catch(()=>{});
    });
    chrome.runtime.onMessage.addListener((msg,sender,reply)=>{
      if(msg?.target!==TARGET||sender.id!==chrome.runtime.id||sender.frameId!==0||
         !validId(sender.tab?.id)||![SHOW,...(community?[]:[RADIO])].includes(sender.url)&&
         ![PANEL,BOARD].some(url=>sender.url?.startsWith(url+'?control=')))return;
      if(!['status','controls','media','focus'].includes(msg.action))return;
      run(()=>request(msg.action,sender)).then(reply,e=>reply({error:e.message||'Reopen the controls.'}));
      return true;
    });
    function remove(id,url){
      void run(async()=>{
        const stale=([token,b])=>b.desk&&b.panelTabId===id&&(!url||page(token,b)!==url);
        if(Object.entries(await read()).some(stale))await mutate(data=>{
          for(const pair of Object.entries(data))if(stale(pair))delete data[pair[0]];
        });
      }).catch(()=>{});
    }
    chrome.tabs.onRemoved.addListener(id=>remove(id));
    chrome.tabs.onUpdated.addListener((id,change)=>{if(change.url)remove(id,change.url);});
    chrome.tabs.onAttached.addListener((id,{newWindowId})=>{
      void run(async()=>{
        if(Object.values(await read()).some(b=>b.desk&&b.panelTabId===id))
          await mutate(data=>{for(const b of Object.values(data))if(b.desk&&b.panelTabId===id)b.windowId=newWindowId;});
      }).catch(()=>{});
    });
    // Requests initiated by the tabbed controls must never open a new
    // player beside the controls themselves. Preserve existing destinations.
    const createPlayer=async options=>{
      const panels=await findPanels(await read());
      if(panels.length){
        const current=await chrome.windows.getLastFocused({windowTypes:['normal']});
        if(panels.some(p=>p.tab.windowId===current.id)){
          const win=await chrome.windows.create({url:options.url,type:'normal',focused:options.active!==false});
          const tab=win.tabs?.[0]||(await chrome.tabs.query({windowId:win.id}))[0];
          if(!validId(tab?.id))throw Error('Could not open a Theatre window.');
          return tab;
        }
      }
      return chrome.tabs.create(options);
    };
    const showFor=async id=>{
      const panels=await findPanels(await read());
      return panels.find(p=>p.b.kind==='presentation'&&p.b.tabId===id)?.tab;
    };
    globalThis.CatnapControlWindows=Object.freeze({createPlayer,showFor,focus});
    return {owns,ready:()=>tail,media:b=>run(async()=>{
      const panels=await findPanels(await read()),stage=await get(b.tabId);
      if(!eligible(stage))throw Error('Reconnect Theatre.');
      return open(panels,b,stage,'media');
    })};
  }
  globalThis.CatnapControlTabs=Object.freeze({VERSION,install});
})();
