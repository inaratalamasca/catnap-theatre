/* Catnap Media Board, Host 0.13.6 and Community 0.11.5.
 * Reuse the live board's controls and media handlers, changing only their layout.
 * The worker decides whether this is a linked tab or the original popup. */
(() => {
  'use strict';
  const SCRIPT_VERSION = '1.0.0';
  const request = action => chrome.runtime.sendMessage({target:'catnap-control-tabs',action});
  const byId = id => document.getElementById(id);
  async function mount() {
    const nonce = new URLSearchParams(location.search).get('control');
    if (!nonce || window !== window.top) return;
    const binding = await request('status').catch(() => null);
    if (binding?.view !== 'media' || (binding.control !== nonce && binding.stageId !== null)) return;

    const header = document.querySelector('.board-controls > header');
    const controls = document.querySelector('.board-controls');
    const banner = byId('media-tab-heading').content.cloneNode(true);
    const focus = byId('focus-theatre');
    const title = header.querySelector('h1');
    const source = byId('source');
    // Keep exactly one live source, one Show Theatre button and one stage map.
    focus.textContent = 'Show Theatre ↗';
    if (binding.stageId === null) source.textContent = 'Connect Theatre from Controls.';
    const edition = byId('review-controls') ? 'Host' : 'Community';
    const version = document.createElement('small');
    version.textContent = edition + ' ' + chrome.runtime.getManifest().version;
    banner.querySelector('.media-brand strong').append(version);
    banner.querySelector('.media-brand').append(source);
    banner.querySelector('.media-nav').append(title,focus);
    header.replaceChildren(banner);
    document.body.prepend(header);
    document.body.classList.add('media-tab');
    document.body.dataset.mediaTabVersion = SCRIPT_VERSION;

    const toolbar = document.querySelector('.library-toolbar');
    controls.append(toolbar, ...document.querySelectorAll('.deck-shortcuts'));
    controls.after(document.querySelector('.board-filters'));

    // At narrow widths the files area sits below the stage map. Keep a
    // jump in the layout row so nobody needs to guess that this pane scrolls.
    const jump = document.createElement('button');
    jump.type = 'button';
    jump.id = 'media-tab-jump';
    const layout = controls.querySelector('.board-layout');
    layout.append(jump);
    const fileOffset = () => Math.min(controls.scrollHeight - controls.clientHeight,
      toolbar.offsetTop - controls.offsetTop - layout.offsetHeight - 10);
    const nearFiles = () => controls.scrollTop > 0 && controls.scrollTop >= fileOffset() * .75;
    function labelJump() {
      const files = nearFiles();
      jump.textContent = files ? 'Stages ↑' : 'Files ↓';
      jump.title = files ? 'Show visual stages' : 'Add files and manage shortcuts';
      jump.setAttribute('aria-label',jump.title);
    }
    jump.onclick = () => {
      controls.scrollTop = nearFiles() ? 0 : fileOffset();
      labelJump();
    };
    controls.addEventListener('scroll', labelJump, {passive:true});
    labelJump();
    const switcher = byId('media-tab-controls');
    switcher.onclick = async () => {
      const notice = byId('media-tab-notice');
      notice.hidden = true;
      switcher.disabled = true;
      try {
        const reply = await request('controls');
        if (!reply?.ok) throw Error(reply?.error || 'Open Controls from Theatre again.');
      } catch (error) {
        notice.textContent = error.message || 'Could not open Controls.';
        notice.hidden = false;
      } finally {
        switcher.disabled = false;
      }
    };
  }
  void mount();
})();
