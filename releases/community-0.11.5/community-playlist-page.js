/* Catnap Community 0.10.38. Read visible or virtualized rows from the selected Suno page. */
(() => {
  'use strict';
  const core = CatnapCommunityQueue;
  const worker = chrome.runtime.getURL(chrome.runtime.getManifest().background.service_worker);
  const wait = ms => new Promise(resolve=>setTimeout(resolve,ms));
  let reading;
  async function read(expected, expand) {
    if (expected !== core.sunoIdentity(location.href, 'playlist')) throw Error('This Suno tab moved to a different playlist.');
    const container = document.querySelector('main') || document.body;
    const seen = new Map();
    const native = node=>!node.closest('#catnap-theater-root,[role="dialog"],[aria-label^="Playbar:"]');
    function collect() {
      for (const link of container.querySelectorAll('a[href*="/song/"]')) {
        if (!native(link)) continue;
        const id = core.sunoIdentity(link.href,'song'), title=core.plain(link.textContent);
        if (!id || !title || seen.has(id)) continue;
        const row = link.closest('[role="group"],[aria-roledescription="sortable"],[data-testid*="clip-row"]');
        const creator = row?.querySelector('a[href^="/@"],a[href*="/profile/"]');
        const clock = [...row?.querySelectorAll('span')||[]].map(node=>node.textContent.trim()).find(value=>/^\d{1,3}:\d{2}$/.test(value));
        const [minutes,seconds] = (clock || '').split(':').map(Number);
        const cover = row?.querySelector('img');
        seen.set(id,{id,title,artist:core.plain(creator?.textContent),durationSeconds:core.finiteDuration(minutes*60+seconds),artworkUrl:cover?.currentSrc || cover?.src});
      }
    }
    const pageName=core.plain(container.querySelector('h1')?.textContent || document.title.replace(/\s*(?:by @[^|]+)?\s*\|\s*Suno$/i,''),120);
    const title=/^(?:suno(?:\s*\|.*)?|loading(?:…|\.\.\.)?)$/i.test(pageName)?'':pageName;
    const expectedCount=[...container.querySelectorAll('span,p')].filter(native).map(node=>/^(\d[\d,]*) songs?$/i.exec(node.textContent.trim()))
      .find(Boolean)?.[1]?.replace(/,/g,'');
    if (expand && Number(expectedCount)>0) {
      const scroll = [document.scrollingElement,...container.querySelectorAll('div,section')].filter(node=>node && native(node) &&
        node.clientHeight>120 && node.scrollHeight>node.clientHeight+30 && (node===document.scrollingElement || /auto|scroll/.test(getComputedStyle(node).overflowY)))
        .sort((a,b)=>b.scrollHeight-a.scrollHeight)[0];
      const original=scroll?.scrollTop;
      try {
        if (scroll) {scroll.scrollTop=0;await wait(100);}
        for(let pass=0;pass<48;++pass) {
          if (expected !== core.sunoIdentity(location.href,'playlist')) throw Error('Suno left the selected playlist.');
          collect();
          if (!scroll || seen.size>=Number(expectedCount)) break;
          const before=scroll.scrollTop;
          scroll.scrollTop+=Math.max(280,scroll.clientHeight*.72);
          await wait(130);
          if (before===scroll.scrollTop) {collect();break;}
        }
      } finally {if (scroll) scroll.scrollTop=original;}
    } else collect();
    return {title, tracks:[...seen.values()].slice(0,core.MAX_ROWS), total:expectedCount===undefined?null:Number(expectedCount)};
  }
  chrome.runtime.onMessage.addListener((message,sender,reply)=>{
    if (sender.id!==chrome.runtime.id || sender.url!==worker || sender.tab || message?.target!=='community-playlist-page') return;
    if (!reading) reading=read(message.playlistId,message.expand===true).finally(()=>{reading=null;});
    reading.then(reply,error=>reply({error:error.message}));
    return true;
  });
})();
