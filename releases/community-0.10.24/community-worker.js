/* Catnap Theatre Community toolbar, version 0.10.24.
 * Toggle Theatre in the existing Suno tab and reuse its visual control windows.
 */
'use strict';
importScripts('presentation-control-worker.js', 'media-library.js', 'visual-library-bridge.js');

chrome.action.onClicked.addListener(tab => {
  if (!Number.isInteger(tab.id)) return;
  chrome.tabs.sendMessage(tab.id, {target:'presentation-tab',action:'toggle-theatre'}, {frameId:0}).catch(() => {
    // The on-page Theatre button and this action apply to Suno pages.
  });
});
