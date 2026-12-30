/* Catnap's six-position stage picker, version 0.10.36. */
(() => {
  'use strict';
  const {ids, names} = CatnapStageLayout;
  const descriptions = {'playlist-top': 'Playlist', playlist: 'Playlist', 'lyrics-top': 'Lyrics',
    lyrics: 'Lyrics', 'lyrics-full': 'Full lyrics box', 'full-stage': 'Over the Theatre'};

  function mount(container, select, {toggle = false} = {}) {
    container.classList.add('stage-map');
    const buttons = new Map();
    for (const slot of ids) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.slot = slot;
      const label = document.createElement('span');
      label.className = 'stage-map-name';
      label.textContent = names[slot];
      const summary = document.createElement('small');
      summary.className = 'stage-map-state';
      button.append(label, summary);
      button.addEventListener('click', () => select(slot));
      container.append(button);
      buttons.set(slot, {button, summary});
    }
    return {
      paint(state, disabled) {
        const enabled = state?.available ?? [];
        for (const [slot, {button, summary}] of buttons) {
          const visual = state?.slots?.[slot];
          const on = enabled.includes(slot);
          const label = [names[slot], descriptions[slot]].filter(Boolean).join(' · ');
          const details = visual
            ? [visual.name, visual.state, visual.error].filter(Boolean).join(' · ')
            : on ? 'Empty' : 'Off';
          button.disabled = disabled;
          button.dataset.on = String(on);
          button.dataset.playing = String(Boolean(visual && on));
          if (visual?.state === 'error') button.dataset.error = 'true';
          else delete button.dataset.error;
          if (toggle) button.setAttribute('aria-pressed', String(on));
          button.title = label + ' · ' + details;
          button.setAttribute('aria-label', toggle ? label + (visual ? ' · ' + details : '') : 'Show on ' + label);
          const visible = !on ? 'Off' : visual?.name ? (visual.state === 'error' ? 'Could not open' : visual.name) : details;
          if (summary.textContent !== visible) summary.textContent = visible;
        }
      },
      focus(slot) { buttons.get(slot)?.button.focus(); }
    };
  }

  globalThis.CatnapStageMap = Object.freeze({mount});
})();
