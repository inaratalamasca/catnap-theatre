/* Advanced Theatre Discord keyboard, version 0.10.48.
 * Submit one verified announcement in the host-selected text channel.
 */
(() => {
  'use strict';

  const SCRIPT_VERSION = '0.10.48';
  const TARGET = 'catnap-announcements-keyboard';
  const PAGE = chrome.runtime.getURL('shoulder.html');
  const CONTROL_KEY = 'catnap-shoulder-control-v1';
  const HQ_LEASE = 'catnap-hq-discord-lease-v1';
  const attempts = new Set();
  const cancelled = new Set();
  let busy = false;

  function remember(set, key) {
    set.add(key);
    if (set.size > 500) set.delete(set.values().next().value);
  }

  function checkDeadline(message) {
    if (cancelled.has(message.runId) || Date.now() >= message.deadline)
      throw Error('Announcement stopped or expired.');
  }

  async function checkRun(message) {
    const key = message.manualHq ? HQ_LEASE : CONTROL_KEY;
    const data = await chrome.storage.local.get([key, CONTROL_KEY]);
    const run = data[key];
    if (message.manualHq) {
      const pinned = data[CONTROL_KEY];
      if (pinned?.enabled !== false || pinned.tabId !== run?.tabId || pinned.url !== run?.url ||
          pinned.showId !== run?.showId || pinned.sourceTabId !== run?.sourceTabId ||
          (pinned.sourceMode||'inbox')!==(run?.sourceMode||'inbox'))
        throw Error('The pinned Discord channel changed. Use Announcements to choose it again.');
    }
    checkDeadline(message);
    if (run?.enabled !== true || !(run.leaseUntil > Date.now()) ||
        run.runId !== message.runId || run.epoch !== message.epoch ||
        run.tabId !== message.tabId || run.url !== message.url ||
        !run.showId || !Number.isInteger(run.sourceTabId) || !message.deliveryId.startsWith(run.showId+'|'))
      throw Error('Select a text channel and start Announcements for the linked show.');

    if (!globalThis.CatnapAnnouncements) throw Error('Announcements setup is unavailable.');
    await CatnapAnnouncements.verifySource(run,message);

  }

  async function checkDraft(plan) {
    const tab = await chrome.tabs.get(plan.tabId);
    if (tab.url !== plan.url) throw Error('Discord changed channel. Draft preserved.');

    const result = await chrome.scripting.executeScript({
      target: {tabId: plan.tabId, frameIds: [0]},
      func: CatnapShoulderDiscord.operate,
      args: [plan]
    });
    if (result.length !== 1 || result[0].result?.ready !== true)
      throw Error(result[0]?.result?.error || 'Discord draft could not be verified.');
    checkDeadline(plan);
  }

  async function send(message) {
    if (busy) throw Error('Announcements is finishing a send.');
    const key = message.runId + '|' + message.deliveryId;
    if (attempts.has(key)) throw Error('This Enter was already attempted. Check Discord.');

    const now = Date.now();
    if (!Number.isInteger(message.tabId) || message.tabId <= 0 || !Number.isInteger(message.epoch) ||
        typeof message.deliveryId !== 'string' || message.deliveryId.length > 256 ||
        typeof message.text !== 'string' || !message.text || message.text.length > 1500 ||
        typeof message.mentionSignature !== 'string' || message.mentionSignature.length > 1000 ||
        !Number.isFinite(message.deadline) || message.deadline <= now || message.deadline > now + 12000)
      throw Error('Invalid or expired announcement.');
    const destination = CatnapShoulderCore.destination(message.url);
    if (destination.url !== message.url || /<@&|@(everyone|here)\b/i.test(message.text))
      throw Error('Choose a Discord text route and use individual mentions.');
    const mentionIds = [...message.text.matchAll(/<@!?(\d{17,20})>/g)].map(match => match[1]);
    const plan = {...message, ...destination, op: 'check-send', mentionIds};
    const target = {tabId: plan.tabId};
    const enter = {key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13};
    let attached = false;
    let attempted = false;
    busy = true;
    try {
      await checkRun(plan);
      await checkDraft(plan);
      try {
        await chrome.debugger.attach(target, '1.3');
        attached = true;
      } catch {
        throw Error('Discord refused keyboard access or is already being inspected. Draft preserved.');
      }

      await checkRun(plan);
      await checkDraft(plan);
      remember(attempts, key);
      attempted = true;
      await chrome.debugger.sendCommand(target, 'Input.dispatchKeyEvent', {
        ...enter, type: 'keyDown', text: '\r', unmodifiedText: '\r'
      });
      await chrome.debugger.sendCommand(target, 'Input.dispatchKeyEvent', {...enter, type: 'keyUp'});
      return {attempted: true};
    } catch (error) {
      return {error: error.message, attempted, uncertain: attempted};
    } finally {
      if (attached) await chrome.debugger.detach(target).catch(() => {});
      busy = false;
    }
  }

  globalThis.CatnapSendManualHQ = message => send({...message, manualHq: true});
  globalThis.CatnapSendSongAnnouncement = message => send({...message, manualHq: false});
  globalThis.CatnapCancelAnnouncement = runId => remember(cancelled, runId);

  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (message?.target !== TARGET) return;
    if (sender.id !== chrome.runtime.id || sender.url !== PAGE ||
        (sender.tab && sender.tab.url !== PAGE) || (sender.frameId ?? 0) !== 0) {
      reply({error: 'Use the Theatre Announcements window.'});
      return;
    }

    if (message.action === 'info') {
      reply({ready: typeof chrome.debugger?.attach === 'function', version: SCRIPT_VERSION});
      return;
    }
    if (!['send-enter', 'cancel'].includes(message.action) ||
        typeof message.runId !== 'string' || !message.runId || message.runId.length > 100) {
      reply({error: 'Invalid Announcements request.'});
      return;
    }
    if (message.action === 'cancel') {
      remember(cancelled, message.runId);
      reply({stopped: true});
      return;
    }

    send({...message, manualHq: false}).then(reply, error => reply({error: error.message}));
    return true;
  });
})();
