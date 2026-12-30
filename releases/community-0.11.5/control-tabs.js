/* Host 0.13.6 · Community 0.11.5. Optional two-pane show controls.
 * Keep the original forms, upload grants and Presentation document alive when
 * switching panels. The worker alone decides which Theatre they can address.
 */
(() => {
  'use strict';
  if (window !== top || typeof window.matchMedia!=='function') return;
  const SCRIPT_VERSION = '1.0.0';
  const ask = action => chrome.runtime.sendMessage({target:'catnap-control-tabs',action});
  const make = (tag, id, text) => {
    const node = document.createElement(tag);
    if (id) node.id = id;
    if (text) node.textContent = text;
    return node;
  };
  const host = location.pathname === '/show.html';
  const showName = host ? 'Inbox & show' : 'Show queue';
  let initialView;
  function remember(event) { initialView = event.detail; }
  window.addEventListener('catnap-control-view', remember);

  function setup(initial) {
    const wide = window.matchMedia('(min-width:1060px)');
    const bar = make('nav','control-tabs');
    bar.setAttribute('aria-label','Theatre controls');
    const logo = make('img');
    logo.src = chrome.runtime.getURL('assets/icons/theatre-48.png');
    logo.alt = '';
    const title = make('div','control-identity');
    const source = make('span','control-source');
    const product = make('strong',null,'Catnap Theatre');
    const version = chrome.runtime.getManifest().version;
    product.append(make('small',null,(host?'Host ':'Community ')+version));
    title.append(product,source);

    const show = make('div','control-show-pane');
    const settings = make('div','control-presentation-pane');
    const content = make('div','control-content');
    const notice = make('div','control-warning');
    notice.setAttribute('role','alert');
    notice.hidden = true;
    const toolbar = make('div','control-jumps');
    const jump = make('select','control-jump');
    jump.setAttribute('aria-label','Jump to a Presentation setting');
    jump.hidden = true;
    toolbar.append(make('strong',null,'Presentation'),jump);
    const empty = make('p','control-wait');
    settings.append(toolbar,empty);
    show.setAttribute('role','region');
    show.setAttribute('aria-label',showName);
    content.append(show,settings);

    const button = (name,label,handler) => {
      const node = make('button','control-'+name,label);
      node.type = 'button';
      node.onclick = handler;
      return node;
    };
    const tabs = make('div','control-views');
    const modes = {show:showName,presentation:'Presentation',split:'Split'};
    const selectors = {};
    for (const [mode,label] of Object.entries(modes)) {
      const item = button(mode,label,()=>select(mode));
      item.setAttribute('aria-controls',mode==='split'?show.id+' '+settings.id:mode==='show'?show.id:settings.id);
      tabs.append(item);
      selectors[mode] = item;
    }
    selectors.split.title = 'Keep both panels visible side by side';
    const media = button('media','Media Board ↗',()=>open('media'));
    const focus = button('focus','Show Theatre ↗',()=>open('focus'));
    bar.append(logo,title,tabs,media,focus);

    // Never reparent scripts, modal dialogs or the floating delivery warning.
    const prior = document.activeElement;
    for (const child of [...document.body.children]) {
      if (!child.matches('script,dialog,.announcement-floating-alert')) show.append(child);
    }
    document.body.prepend(bar,notice,content);
    document.body.classList.add('control-workspace');
    document.body.dataset.controlsVersion = SCRIPT_VERSION;
    document.body.dataset.edition = host?'host':'community';
    document.title = 'Catnap · '+showName+' + Presentation';
    let pane = initialView==='presentation' ? 'presentation' : 'show';
    let preferred = initialView===pane ? pane : 'split';
    function render() {
      const mode = wide.matches ? preferred : pane;
      content.dataset.mode = mode;
      show.hidden = mode==='presentation';
      settings.hidden = mode==='show';
      selectors.split.hidden = !wide.matches;
      for (const [id,btn] of Object.entries(selectors)) btn.setAttribute('aria-pressed',String(mode===id));
    }
    function select(mode) {
      if (!Object.hasOwn(modes,mode)) return;
      if (mode!=='split') pane = mode;
      if (wide.matches) preferred = mode;
      render();
      selectors[content.dataset.mode].focus({preventScroll:true});
    }
    // On a narrow display keep whichever pane the host was working in.
    for (const section of [show,settings]) section.addEventListener('focusin',()=>{
      pane = section===show ? 'show' : 'presentation';
    });
    wide.addEventListener('change',()=>{
      if (document.activeElement?.id==='control-frame') pane='presentation';
      render();
    });
    window.addEventListener('catnap-control-view',e=>select(e.detail));
    render();
    if (prior && show.contains(prior) && !show.hidden) prior.focus({preventScroll:true});

    function warn(message) {
      notice.textContent = message || '';
      notice.hidden = !message;
    }
    async function open(action) {
      try {
        const result = await ask(action);
        warn(result?.ok ? '' : result?.error || 'Reopen controls from the linked Theatre.');
      } catch { warn('Check the Theatre connection and reopen controls.'); }
    }
    // Override popup shortcuts only for the two dedicated control tabs.
    function shortcuts(event) {
      const node = event.target.closest('button,a');
      if (!node) return;
      const id = node.id;
      if (id!=='media-controls' && id!=='presentation' && id!=='show-controls' &&
          !node.matches('a[href="queue.html"]')) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (id==='media-controls') void open('media');
      else select(id==='presentation'?'presentation':'show');
    }
    show.addEventListener('click',shortcuts,true);

    // Same-origin frame. Build the menu from the real sections in this edition.
    function attach(frame) {
      const doc = frame.contentDocument;
      if (!doc?.getElementById('source')) {
        warn('Presentation could not open. Reopen controls from Theatre.');
        return;
      }
      const link = doc.createElement('link');
      link.rel = 'stylesheet';
      link.href = chrome.runtime.getURL('control-tabs.css');
      doc.head.append(link);
      doc.body.classList.add('control-embedded');
      doc.body.dataset.edition = document.body.dataset.edition;
      doc.addEventListener('click',shortcuts,true);
      const points = [...doc.querySelectorAll('main > section > h2, main > section > header > h2, main > details > summary, #song-scenes-panel > summary, #word-sync-panel > summary')];
      jump.replaceChildren(new Option('Jump to setting…',''),new Option('Top of panel','top'));
      points.forEach((point,index)=>jump.add(new Option(point.firstChild.textContent.trim(),String(index))));
      jump.hidden = false;
      jump.onchange = () => {
        const choice = jump.value;
        jump.value = '';
        if (choice==='top') return doc.scrollingElement.scrollTop=0;
        const point = points[Number(choice)];
        if (!point) return;
        if (point.closest('#show-screens[hidden]')) doc.getElementById('show-screens-shortcut')?.click();
        if (point.parentElement.matches('details')) point.parentElement.open = true;
        if (point.matches('h2')) point.tabIndex = -1;
        point.focus({preventScroll:true});
        point.scrollIntoView({block:'start'});
      };
    }

    let bound = null, frame, checking = false, disconnected = false;
    function update(info) {
      const key = typeof info?.control==='string' ? info.control : '';
      const linked = !!key && Number.isInteger(info.stageId);
      const label = linked ? info.stageTitle || 'Linked Theatre' : 'Waiting for Theatre';
      if (source.textContent!==label) source.textContent = source.title = label;
      source.dataset.linked = String(linked);
      media.disabled = focus.disabled = !linked;
      const next = linked ? key : '';
      if (bound===next) return;
      bound = next;
      frame?.remove();
      jump.hidden = true;
      jump.onchange = null;
      warn('');
      empty.hidden = linked;
      if (!linked) {
        empty.textContent = host ?
          'Connect Theatre under Setup → Theatre in Inbox & show. Presentation and the Media Board will be available here.' :
          'Start or reconnect your show in Show queue. Presentation and the Media Board will be available here.';
        return;
      }
      frame = make('iframe','control-frame');
      frame.title = 'Presentation controls';
      frame.src = chrome.runtime.getURL('presentation-panel.html')+'?control='+encodeURIComponent(bound);
      frame.addEventListener('load',event=>attach(event.currentTarget));
      settings.append(frame);
    }
    async function refresh() {
      if (checking || document.hidden) return;
      checking = true;
      try {
        const info = await ask('status');
        if (info?.error || info?.view!=='controls') {
          disconnected = true;
          update(null);
          warn(info?.error || 'This tab was disconnected. Reopen controls from Theatre.');
        } else {
          if (disconnected) warn('');
          disconnected = false;
          update(info);
        }
      } catch {
        disconnected = true;
        warn('Could not reach Theatre. Checking again…');
      }
      finally { checking = false; }
    }
    update(initial);
    if (initial.error) warn(initial.error);
    document.addEventListener('visibilitychange',refresh);
    window.addEventListener('focus',refresh);
    setInterval(refresh,2500);
  }

  ask('status').then(info=>{
    window.removeEventListener('catnap-control-view',remember);
    if (info?.view==='controls' || info?.error) setup(info);
  }).catch(()=>window.removeEventListener('catnap-control-view',remember));
})();
