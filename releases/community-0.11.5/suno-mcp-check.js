/* Catnap Community 0.10.45. Read-only Suno OAuth and MCP connection check. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CatnapSunoMcpCheck = api.create();
})(globalThis, function () {
  'use strict';
  const VERSION = '0.10.45';
  const RESOURCE = 'https://api.suno.com/mcp';
  const DISCOVERY = 'https://api.suno.com/.well-known/oauth-protected-resource/mcp';
  const ISSUER = 'https://studio-api-prod.suno.com/api/v2/external/oauth/';
  const PROTOCOL = '2025-06-18';
  // Suno requires library:write even for its playlist list tool.
  const SCOPES = 'api:v0 library:read library:write profile:read';
  const STATUS = 'catnap-community-mcp-check';
  const CLIENT = 'catnap-community-mcp-check-client-v2';
  const MAX_REPLY = 900000;
  const idle = {running: false, text: 'Ready to check. Suno may ask you to approve read access.'};
  const base64url = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const validString = (value, max) => typeof value === 'string' && value.length > 0 && value.length <= max && !/[\r\n]/.test(value);

  function playlistArray(result) {
    if (!result || result.isError === true) return null;
    const find = data => Array.isArray(data?.playlists) ? data.playlists : Array.isArray(data?.items) ? data.items : null;
    const structured = find(result.structuredContent);
    if (structured) return structured;
    for (const block of Array.isArray(result.content) ? result.content : []) {
      if (block?.type !== 'text' || typeof block.text !== 'string') continue;
      try {
        const list = find(JSON.parse(block.text));
        if (list) return list;
      } catch { /* Text without playlist data is not a successful read. */ }
    }
    return null;
  }

  async function rpcFrame(response, id) {
    if (!response.body) return null;
    const reader = response.body.getReader(), decoder = new TextDecoder();
    const sse = response.headers.get('content-type')?.includes('text/event-stream');
    const parse = value => {
      try { return JSON.parse(value); } catch { return null; }
    };
    const event = value => parse(value.split(/\r?\n/).filter(line => line.startsWith('data:'))
      .map(line => line.slice(5).trimStart()).join('\n'));
    let text = '', bytes = 0;
    try {
      while (true) {
        const {done, value} = await reader.read();
        if (done) return sse ? event(text + decoder.decode()) : parse(text + decoder.decode());
        bytes += value.length;
        if (bytes > MAX_REPLY) return null;
        text += decoder.decode(value, {stream: true});
        if (!sse) continue;
        const events = text.split(/\r?\n\r?\n/);
        text = events.pop();
        for (const data of events) {
          const frame = event(data);
          if (frame?.id === id) return frame;
        }
      }
    } finally {
      void reader.cancel().catch(() => {});
    }
  }

  function create({browser = globalThis.chrome, request = globalThis.fetch, cryptoApi = globalThis.crypto} = {}) {
    let running = null;
    async function verifyDiscovery() {
      const permitted = await browser.permissions.contains({
        origins: ['https://api.suno.com/*', 'https://studio-api-prod.suno.com/*'],
      });
      if (!permitted) throw Error('The browser has not granted this extension access to Suno’s API sites.');
      const response = await request(DISCOVERY, {credentials:'omit', redirect:'error',
        cache:'no-store', signal:AbortSignal.timeout(10000)});
      if (!response.ok) throw Error('Suno’s OAuth discovery returned HTTP ' + response.status + '.');
      const data = await response.json();
      if (data.resource !== RESOURCE ||
          !data.authorization_servers?.some(value => value === ISSUER || value + '/' === ISSUER)) {
        throw Error('Suno’s OAuth discovery did not confirm the expected issuer.');
      }
    }
    async function status() {
      const latest = (await browser.storage.session.get(STATUS))[STATUS] || idle;
      return latest.running && !running ?
        {running: false, text: 'The check was interrupted. Run it again to retry.'} : latest;
    }
    async function set(running, text, passed = false) {
      const result = {running, text, passed};
      await browser.storage.session.set({[STATUS]: result});
      return result;
    }
    async function call(url, options) {
      let response;
      try {
        response = await request(url, {...options, method: 'POST', credentials: 'omit', redirect: 'error',
          cache: 'no-store', signal: AbortSignal.timeout(15000)});
      } catch (error) {
        throw Error(error?.name === 'TimeoutError' ? 'The request timed out.' : 'The browser could not complete the request.');
      }
      if (!response.ok) {
        void response.body?.cancel().catch(() => {});
        const rejected = Error('Suno returned HTTP ' + response.status + '.');
        rejected.status = response.status;
        rejected.challenge = response.headers.has('www-authenticate');
        throw rejected;
      }
      return response;
    }
    async function oauthJSON(path, headers, body) {
      const response = await call(ISSUER + path, {headers, body});
      try { return await response.json(); } catch { throw Error('Suno returned unreadable authorization data.'); }
    }
    async function client(redirect) {
      const saved = (await browser.storage.local.get(CLIENT))[CLIENT];
      if (saved?.redirect === redirect && validString(saved.id, 1000)) return saved.id;
      const data = await oauthJSON('register/', {'Content-Type': 'application/json'}, JSON.stringify({
        client_name: 'Catnap Theatre Community Browser Test',
        redirect_uris: [redirect],
        response_types: ['code'],
        grant_types: ['authorization_code'],
        token_endpoint_auth_method: 'none',
        scope: SCOPES,
      }));
      if (!validString(data?.client_id, 1000)) throw Error('Suno did not return a client ID.');
      if (data.redirect_uris && !data.redirect_uris.includes(redirect)) throw Error('Suno registered a different callback.');
      await browser.storage.local.set({[CLIENT]: {id: data.client_id, redirect}});
      return data.client_id;
    }
    async function authorize(clientId, redirect, verifier) {
      const state = base64url(cryptoApi.getRandomValues(new Uint8Array(24)));
      const hash = await cryptoApi.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
      const url = new URL(ISSUER + 'authorize/');
      url.search = new URLSearchParams({client_id: clientId, redirect_uri: redirect, response_type: 'code',
        resource: RESOURCE, scope: SCOPES, state,
        code_challenge: base64url(new Uint8Array(hash)), code_challenge_method: 'S256'});
      let returned;
      try { returned = new URL(await browser.identity.launchWebAuthFlow({url: url.href, interactive: true})); }
      catch { throw Error('No approval was returned. Open the check again in your Suno profile.'); }
      const expected = new URL(redirect);
      if (returned.origin !== expected.origin || returned.pathname !== expected.pathname || returned.hash ||
          returned.searchParams.getAll('state').length !== 1 || returned.searchParams.get('state') !== state) {
        throw Error('Suno returned an unexpected sign-in callback.');
      }
      const code = returned.searchParams.get('code');
      if (returned.searchParams.has('error') || returned.searchParams.getAll('code').length !== 1 || !validString(code, 4096)) {
        throw Error('Suno did not grant read access.');
      }
      return code;
    }
    async function check() {
      let step = 'Browser access and OAuth discovery';
      const completed = [];
      async function advance(label, next) {
        completed.push(label);
        step = next;
        await set(true, [...completed, step + '…'].join(' · '));
      }
      try {
        await set(true, step + '…');
        await verifyDiscovery();
        await advance('OAuth discovery verified', 'Client registration');
        const redirect = browser.identity.getRedirectURL('suno');
        const id = await client(redirect);
        await advance('Client registered', 'Suno approval');
        const verifier = base64url(cryptoApi.getRandomValues(new Uint8Array(32)));
        const code = await authorize(id, redirect, verifier);
        await advance('Suno approved', 'Token exchange');
        const token = await oauthJSON('token/', {'Content-Type': 'application/x-www-form-urlencoded'}, new URLSearchParams({
          grant_type: 'authorization_code', client_id: id, redirect_uri: redirect,
          code, code_verifier: verifier, resource: RESOURCE,
        }));
        if (!validString(token?.access_token, 24000)) throw Error('Suno did not issue an access token.');
        const granted = Array.isArray(token.scope) ? token.scope : typeof token.scope === 'string' ? token.scope.split(/\s+/) : null;
        if (granted && !SCOPES.split(' ').every(scope => granted.includes(scope))) {
          throw Error('Suno granted fewer permissions than the playlist read requires.');
        }
        await advance('Token issued', 'MCP initialization');
        const headers = {'Authorization': 'Bearer ' + token.access_token,
          'Content-Type': 'application/json', 'Accept': 'application/json, text/event-stream'};
        async function rpc(method, requestId, params) {
          const response = await call(RESOURCE, {headers, body: JSON.stringify({jsonrpc: '2.0', method, id: requestId, params})});
          if (requestId === undefined) {
            void response.body?.cancel().catch(() => {});
            return null;
          }
          const frame = await rpcFrame(response, requestId);
          if (frame?.jsonrpc !== '2.0' || frame.id !== requestId || frame.error || !Object.hasOwn(frame, 'result')) {
            throw Error('Suno did not confirm this MCP request.');
          }
          const session = response.headers.get('mcp-session-id');
          if (validString(session, 1000)) headers['Mcp-Session-Id'] = session;
          return frame.result;
        }
        const initialize = {
          protocolVersion: PROTOCOL, capabilities: {},
          clientInfo: {name: 'Catnap Theatre Community Browser Test', version: VERSION},
        };
        let initialized;
        try {
          initialized = await rpc('initialize', 1, initialize);
        } catch (plain) {
          if (plain.status !== 403) throw plain;
          headers['MCP-Protocol-Version'] = PROTOCOL;
          try {
            initialized = await rpc('initialize', 1, initialize);
          } catch (versioned) {
            if (versioned.status !== 403) throw versioned;
            const challenge = plain.challenge || versioned.challenge ? 'OAuth challenge present' : 'no OAuth challenge';
            throw Error('HTTP 403 with and without the version header (' + challenge + ').');
          }
        }
        if (!/^\d{4}-\d{2}-\d{2}$/.test(initialized?.protocolVersion || '')) throw Error('Suno did not identify its MCP protocol.');
        headers['MCP-Protocol-Version'] = initialized.protocolVersion;
        await advance('MCP initialized', 'MCP ready notification');
        await rpc('notifications/initialized', undefined, {});
        step = 'MCP tool discovery';
        const catalog = await rpc('tools/list', 2, {});
        if (!Array.isArray(catalog?.tools) || !catalog.tools.some(tool => tool?.name === 'playlists-list')) {
          throw Error('Suno did not offer the playlist list tool on this grant.');
        }
        step = 'Playlist read';
        const list = await rpc('tools/call', 3, {name: 'playlists-list', arguments: {limit: 1}});
        const playlists = playlistArray(list);
        if (!playlists) throw Error('Suno did not confirm playlist access.');
        return await set(false, [...completed, 'Playlist read passed (' + playlists.length + ' returned)'].join(' · '), true);
      } catch (error) {
        return set(false, [...completed, step + ' — ' + error.message].join(' · '));
      }
    }
    function run() {
      if (!running) running = check().finally(() => { running = null; });
      return running;
    }
    return {run, status};
  }
  return {create};
});
