/* Catnap pinned Discord UI adapter, version 0.1.9.
 * One paste/Enter at most. No navigation, voice controls, token extraction,
 * draft clearing, message retries, request intake or Discord API calls. */
(function(root){
 async function operate(plan){
  'use strict';const SCRIPT_VERSION='0.1.9',MARK='⟦catnap-user-mention⟧';
  const norm=s=>String(s||'').replace(/[\u200b-\u200d\ufeff]/g,'').replace(/\s+/g,' ').trim();
  const allowed=(plan.mentionIds||[]).map(String);
  const expectedLinks = new Set(String(plan.text || '').match(/https:\/\/[^\s<>]+/g) || []);
  const channelPrefix = 'chat-messages-' + plan.channelId + '-';

  function chatRows() {
   return [...document.querySelectorAll('li[id^="'+channelPrefix+'"],[role="listitem"][id^="'+channelPrefix+'"]')];
  }

  function nativeStar(image) {
   if(!image?.matches('img.emoji[alt=":star:"]'))return '';
   const type=image.getAttribute('data-type'),name=image.getAttribute('data-name');
   if((type&&type!=='emoji')||(name&&name!==':star:'))return '';
   const src=image.getAttribute('src')||'';
   if(!/^(?:https:\/\/discord\.com)?\/assets\/[a-f0-9]+\.svg$/i.test(src))return '';
   return '⭐';
  }

  function slateStar(node) {
   if(node.getAttribute('data-slate-inline')!=='true'||norm(node.textContent)!==':star:')return '';
   if(node.querySelector('a,audio,video,iframe,[data-user-id],[data-role-id]'))return '';
   const images=node.querySelectorAll('img');
   return images.length===1&&images[0].matches('[data-type="emoji"][data-name=":star:"]')?nativeStar(images[0]):'';
  }

  function receipt(node,ids=[]){
   if(node.nodeType!==1)return node.nodeType===3?node.textContent:'';
   if(node.getAttribute('role')==='tooltip'||/hiddenVisually|userTooltip/.test(String(node.className||'')))return '';
   const text=(node.textContent||'').trim(),id=node.getAttribute('data-user-id')||/\/users\/(\d{17,20})(?:[/?#]|$)/.exec(node.getAttribute('href')||'')?.[1];
   const mention=(node.getAttribute('role')==='button'||/\bmention(?:_|\s|$)/.test(String(node.className||'')))&&/^@/.test(text)&&!/^@(everyone|here)$/.test(text)&&!node.hasAttribute('data-role-id');
   if(/^\d{17,20}$/.test(id||'')||mention){ids.push(id||null);return MARK;}
   const href = node.tagName === 'A' ? node.getAttribute('href') : null;
   if(expectedLinks.has(href))return href;
   if(node.tagName==='BR')return '\n';if(node.tagName==='IMG')return nativeStar(node)||node.getAttribute('alt')||'';
   const children = [...node.childNodes].map(n=>receipt(n,ids)).join('');
   return ['DIV','P'].includes(node.tagName) ? '\n'+children+'\n' : children;
  }
  function userMention(v){const candidates=[...v.querySelectorAll('[data-user-id],a[href*="/users/"],[role="button"],[class*="mention"]')];const n=candidates.find(e=>e.hasAttribute('data-user-id')||/\/users\/\d{17,20}/.test(e.getAttribute('href')||'')||/^@[^@]/.test(norm(e.textContent)))||v;const id=n.getAttribute('data-user-id')||/\/users\/(\d{17,20})/.exec(n.getAttribute('href')||'')?.[1]||null;const label=norm(n.textContent);if(v.querySelector('[data-role-id],[class*="roleMention"]')||n.hasAttribute('data-role-id')||/^@(everyone|here)$/i.test(label))return null;if(id||(/^@[^@]/.test(label)&&label.length<=100&&!(n===v&&n.querySelector('img,video,audio'))))return {label,id};return null;}
  function slate(node){if(node.nodeType===3)return node.textContent;if(node.nodeType!==1)return '';if(node.tagName==='BR')return '\n';if(node.hasAttribute('data-slate-zero-width'))return '';if(node.getAttribute('data-slate-void')==='true'){const m=userMention(node);return m?(m.id?'<@'+m.id+'>':MARK):(slateStar(node)||'[unknown inline content]');}return [...node.childNodes].map(slate).join('')+(node.getAttribute('data-slate-node')==='element'?'\n':'');}
  const canonical=text=>norm(String(text||'').replace(/<@!?\d{17,20}>/g,MARK));
  function signatures(box){return [...box.querySelectorAll('[data-slate-void="true"]')].map(userMention).filter(Boolean);}
  function exact(box){const value=slate(box),ids=[...value.matchAll(/<@!?(\d{17,20})>/g)].map(m=>m[1]);const sig=signatures(box);return canonical(value)===canonical(plan.text)&&ids.every(id=>allowed.includes(id))&&sig.every(x=>!x.id||allowed.includes(x.id));}
  const dialogOpen=()=>!!document.querySelector('[class*="replyBar"],[role="dialog"],[role="menu"]');
  function checkedEditor(){
   if(location.href!==plan.url)throw Error('Discord changed channel. Announcements stopped.');
   const voice=[...document.querySelectorAll('button,[role="button"],a')].some(e=>/^(?:Voice Details\s+)?Voice Connected(?:\b|$)|^Stop Streaming$|^Disconnect(?:\s|$)/i.test((e.getAttribute('aria-label')||e.getAttribute('title')||e.textContent||'').trim()));
   if(voice)throw Error('Choose a text-only Discord tab for Announcements.');
   const boxes=[...document.querySelectorAll('[role="textbox"][contenteditable="true"][data-slate-editor="true"]')];
   if(boxes.length!==1)throw Error('Discord text editor is not uniquely available.');
   return boxes[0];
  }
  function inspect(){
   const box=checkedEditor();
   if(dialogOpen())return {blocked:'Waiting for your Discord reply, dialog or menu to close.'};
   if(norm(slate(box))||box.querySelector('[data-slate-void="true"]'))return {blocked:'Waiting for your existing Discord draft; nothing was changed.'};
   const rows=chatRows();
   if(!rows.length)throw Error('Keep the selected text chat history visible.');
   return {box,rows};
  }
  async function permitted(){const key=plan.manualHq?'catnap-hq-discord-lease-v1':'catnap-shoulder-control-v1';const v=(await chrome.storage.local.get(key))[key];return v?.enabled&&v.runId===plan.runId&&v.tabId===plan.tabId&&v.url===plan.url&&v.epoch===plan.epoch&&v.leaseUntil>Date.now();}
  let attempted=false;
  try{
   if(!/^\d{17,20}$/.test(plan.channelId))throw Error('Invalid pinned channel.');
   if(allowed.some(id=>!/^[1-9]\d{16,19}$/.test(id)))throw Error('Invalid uploader identity.');
   const tokens=[...String(plan.text||'').matchAll(/<@!?(\d{17,20})>/g)].map(m=>m[1]);
   if(tokens.some(id=>!allowed.includes(id))||/<@&|@(everyone|here)\b/i.test(plan.text||'')||/<@/.test(String(plan.text||'').replace(/<@!?\d{17,20}>/g,'')))throw Error('Unapproved mention.');
   if(plan.op==='verify'){
    const before=BigInt(plan.before);
    // Compare the rendered receipt, keeping the actual link, channel and mention IDs.
    const expected=norm(plan.text.replace(/\\([*_`~\\])/g,'$1').replace(/<@!?\d{17,20}>/g,MARK));
    const deadline=Date.now()+8000;
    while(Date.now()<deadline){
     if(location.href!==plan.url)return {uncertain:true,message:'The Discord tab changed. Check the original chat for the announcement.'};
     for(const row of chatRows()){
      const id=row.id.slice(channelPrefix.length);
      if(!/^\d{17,20}$/.test(id)||BigInt(id)<=before)continue;
      const body=document.getElementById('message-content-'+id);
      if(!body||!row.contains(body))continue;
      const ids=[],text=norm(receipt(body,ids));
      if(text===expected&&ids.length===tokens.length&&ids.every((id,n)=>!id||id===tokens[n]))
       return {sent:true,messageId:id,version:SCRIPT_VERSION};
     }
     await new Promise(r=>setTimeout(r,200));
    }
    const draft=document.querySelector('[role="textbox"][contenteditable="true"][data-slate-editor="true"]');
    const message=draft&&exact(draft)?
     'The prepared announcement is still in the Discord editor. Check the chat before sending it.' :
     'Discord did not confirm the announcement. Check the selected chat for the post.';
    return {uncertain:true,message};
   }
   if(plan.op==='check-send'){
    const box=checkedEditor();
    if(dialogOpen())throw Error('Discord reply, menu or dialog is open.');
    if(!exact(box)||JSON.stringify(signatures(box))!==plan.mentionSignature)
     throw Error('The prepared Discord draft changed.');
    box.focus();
    if(document.activeElement!==box)throw Error('The verified Discord editor could not take focus.');
    if(dialogOpen())throw Error('Discord reply, menu or dialog is open.');
    return {ready:true};
   }
   const initial=inspect();if(initial.blocked)return {deferred:true,message:initial.blocked};
   if(plan.op==='inspect')return {ready:true,version:SCRIPT_VERSION};
   if(plan.op!=='prepare'||!plan.text||plan.text.length>1500||Date.now()>plan.expiresAt||!await permitted())throw Error('Announcement is no longer authorized.');
   const {box,rows}=initial;const before=rows.reduce((v,row)=>{const id=row.id.split('-').at(-1);return /^\d+$/.test(id)&&BigInt(id)>v?BigInt(id):v;},0n);
   box.focus();const data=new DataTransfer();data.setData('text/plain',plan.text);box.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:data}));
   await new Promise(r=>setTimeout(r,300));
   const end=Date.now()+1500;while(!exact(box)&&Date.now()<end)await new Promise(r=>setTimeout(r,100));
   if(!exact(box))return {paused:true,message:'Discord paste differed. Draft preserved; nothing was submitted.',diagnostic:{expected:canonical(plan.text),actual:canonical(slate(box)),mentions:signatures(box),inlineNodes:[...box.querySelectorAll('[data-slate-void="true"]')].map(v=>({label:norm(v.textContent),attributes:[...v.attributes].map(a=>[a.name,a.value.slice(0,120)]),children:[...v.querySelectorAll('*')].slice(0,8).map(e=>({tag:e.tagName,attributes:[...e.attributes].map(a=>[a.name,a.value.slice(0,120)]),text:norm(e.textContent)}))}))}};
   if(!await permitted()||Date.now()>plan.expiresAt) return {paused:true,message:'Stopped before sending. Draft preserved.'};
   if(location.href!==plan.url||!box.isConnected||!exact(box))return {paused:true,message:'Discord changed before send. Draft preserved.'};
   // Recheck voice without treating our newly pasted text as a pre-existing draft.
   const live=[...document.querySelectorAll('button,[role="button"],a')].some(e=>/^(?:Voice Details\s+)?Voice Connected(?:\b|$)|^Stop Streaming$|^Disconnect(?:\s|$)/i.test((e.getAttribute('aria-label')||e.getAttribute('title')||e.textContent||'').trim()));
   if(live)return {paused:true,message:'Voice/stream appeared. Draft preserved; nothing submitted.'};
   return {prepared:true,before:before.toString(),mentionSignature:JSON.stringify(signatures(box)),version:SCRIPT_VERSION};

  }catch(error){return {error:error.message,uncertain:attempted};}
 }
 if(typeof module==='object'&&module.exports)module.exports={operate};else root.CatnapShoulderDiscord={operate};
})(globalThis);
