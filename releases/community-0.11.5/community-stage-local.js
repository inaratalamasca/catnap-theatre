/* Catnap Community 0.10.38. Set up the independent show stage after its renderer loads. */
(() => {
  'use strict';
  chrome.runtime.sendMessage({target:'community-queue',action:'stage-ready'}).catch(()=>{});
})();
