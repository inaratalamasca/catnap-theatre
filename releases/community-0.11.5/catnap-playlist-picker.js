/* Catnap Theatre 0.11.5. Choose an archive entry or paste its public URL,
 * preview the mixed order, then explicitly open a local replay. */
(() => {
  'use strict';
  const VERSION = '0.11.5';
  function mount(container, {onLoad, onSuggest, buttonLabel = 'Open in Theatre'}) {
    const node = (type, cls, text = '') => {
      const el = document.createElement(type);
      el.className = cls;
      el.textContent = text;
      if (type === 'button') el.type = 'button';
      return el;
    };
    const panel = node('details', 'catnap-picker');
    panel.append(node('summary', '', 'Open a Catnap playlist'));
    const body = node('div', 'catnap-picker-body');
    const choice = node('select', 'catnap-list');
    choice.setAttribute('aria-label', 'Saved Catnap playlists');
    const preset = () => new Option('Choose a show from Catnap Radio…', '');
    choice.append(preset());
    const refresh = node('button', '', 'Refresh list');
    const url = node('input', 'catnap-url');
    url.type = 'url';
    url.autocomplete = 'off';
    url.placeholder = 'Or paste a catnapradio.com/shows/… link';
    url.setAttribute('aria-label', 'Public Catnap playlist link');
    const preview = node('button', 'catnap-preview-button', 'Preview');
    const status = node('p', 'catnap-picker-status');
    status.setAttribute('role','status');
    const summary = node('div', 'catnap-picker-summary');
    const load = node('button', 'primary catnap-load', buttonLabel);
    load.hidden = true;
    for (const [field, action] of [[choice,refresh],[url,preview]]) {
      const row = node('div', 'catnap-picker-row');
      row.append(field, action);
      body.append(row);
    }
    body.append(summary, status, load);
    panel.append(body);
    container.replaceChildren(panel);
    let selected = null, revision = 0, loading = false;
    function reset() {
      revision++;
      selected = null;
      summary.replaceChildren();
      load.hidden = true;
      status.textContent = '';
    }
    async function list() {
      if (refresh.disabled || loading) return;
      const before = revision;
      refresh.disabled = true;
      if (!url.value) status.textContent = 'Looking up Catnap playlists…';
      try {
        const items = await CatnapPlaylist.list();
        choice.replaceChildren(preset(), ...items.map(item => new Option(item.label, item.url)));
        choice.value = items.some(item => item.url === url.value) ? url.value : '';
        if (before === revision && !url.value) status.textContent = 'Select a show to preview its running order.';
      } catch (e) {
        if (before === revision && !selected) status.textContent = e.message + ' You can still paste a show link.';
      } finally { refresh.disabled = false; }
    }
    async function read() {
      if (loading) return;
      reset();
      const before = revision;
      status.textContent = 'Reading the saved running order…';
      try {
        const show = await CatnapPlaylist.read(url.value);
        if (before !== revision) return;
        selected = show;
        const credit = node('div','');
        const songs = show.tracks.filter(track => track.source === 'suno').length;
        const held = show.tracks.filter(track => track.state === 'held').length;
        const count = show.tracks.length;
        if (show.coverUrl || show.bannerUrl) {
          const image = node('img', '');
          image.alt = '';
          image.referrerPolicy = 'no-referrer';
          image.onerror = () => image.remove();
          image.src = show.coverUrl || show.bannerUrl;
          summary.append(image);
        }
        credit.append(node('strong','',show.title), node('span','',
          [show.mode.toUpperCase(), show.date, show.streamName, show.hosts].filter(Boolean).join(' · ')),
          node('span','', [count + (count === 1 ? ' track' : ' tracks'), songs + ' Suno',
            count - songs ? (count - songs) + ' other' : '', held ? held + ' held' : ''].filter(Boolean).join(' · ')));
        if (show.skipped) credit.append(node('span','catnap-skipped',
          show.skipped + ' unavailable or removed. Only playable public links will be loaded.'));
        summary.append(credit);
        status.textContent = 'Local replay in Catnap order. No Inbox or Suno MCP connection needed. ' +
          (songs && show.playlistId ? 'Theatre uses the linked Suno playlist for playback. ' : '') +
          'Original playlists stay unchanged. Press Play when ready.';
        load.hidden = false;
      } catch (e) { if (revision === before) status.textContent = e.message; }
    }
    panel.addEventListener('toggle', () => { if (panel.open && choice.length === 1) void list(); });
    refresh.onclick = list;
    choice.onchange = () => { url.value = choice.value; if (url.value) void read(); else reset(); };
    url.oninput = () => { choice.value = ''; reset(); };
    url.onkeydown = event => { if (event.key === 'Enter') { event.preventDefault(); void read(); } };
    preview.onclick = read;
    load.onclick = async () => {
      if (loading || !selected || selected.url !== CatnapPlaylist.normalizeURL(url.value)) return;
      loading = true;
      for (const item of [choice,url,preview,load,refresh]) item.disabled = true;
      status.textContent = 'Opening Theatre…';
      try {
        await onLoad(selected);
        reset();
        panel.open = false;
        url.value = choice.value = '';
      } catch (e) { status.textContent = e.message; }
      finally {
        loading = false;
        for (const item of [choice,url,preview,load,refresh]) item.disabled = false;
      }
    };
    // The controls may already be open, or still loading their initial state.
    const key = CatnapPlaylist.suggestionKey;
    const session = globalThis.chrome?.storage?.session;
    if (session?.get && chrome.storage.onChanged?.addListener) {
      let last = 0;
      const offer = value => {
        const link = CatnapPlaylist.normalizeURL(value?.url);
        if (!link || loading || !Number.isFinite(value.at) || value.at <= last || Date.now()-value.at > 60000) return;
        last = value.at;
        void session.remove(key);
        if (onSuggest?.() === false) return;
        panel.open = true;
        url.value = link;
        choice.value = link;
        void read();
        panel.scrollIntoView?.({block:'nearest'});
      };
      chrome.storage.onChanged.addListener((changes,area) => {
        if (area === 'session' && changes[key]) offer(changes[key].newValue);
      });
      void session.get(key).then(values => offer(values[key]));
    }
    return panel;
  }
  globalThis.CatnapPlaylistPicker = Object.freeze({VERSION, mount});
})();
