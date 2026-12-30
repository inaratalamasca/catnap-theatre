/* Catnap 1.0.0 · Open normal browser tabs from any of the existing popups. */
(async()=>{
  'use strict';
  if(window!==window.top||!chrome.windows?.getCurrent)return;
  const win=await chrome.windows.getCurrent().catch(()=>null);
  if(win?.type!=='popup')return;
  const board=location.pathname==='/media-board.html',radio=location.pathname==='/broadcast.html';
  const mount=document.querySelector(board?'.board-heading':radio?'.radio-control-launchers':'header');
  if(!mount||globalThis.CatnapPackage?.radioOnly||globalThis.CatnapPackage?.inboxOnly)return;
  const button=document.createElement('button');
  button.type='button';
  button.className='catnap-open-tabs';
  button.dataset.catnapOpenTabs=board?'media':'controls';
  button.textContent=board?'Media tab ↗':'Open control tabs ↗';
  button.title='Open Show controls and Media Board in one tabbed window, separate from Theatre';
  const error=document.createElement('small');
  error.className='catnap-open-error';
  error.setAttribute('role','alert');
  button.onclick=async()=>{
    error.textContent='';button.disabled=true;
    try{
      const result=await chrome.runtime.sendMessage({target:'catnap-control-tabs',action:button.dataset.catnapOpenTabs});
      if(!result?.ok)throw Error(result?.error||'Reopen the controls from Theatre.');
    }catch(e){error.textContent=e.message;}
    finally{button.disabled=false;}
  };
  if(board||radio||mount.classList.contains('masthead'))mount.append(button);
  else{
    const h=mount.querySelector('h1');
    if(h){h.parentElement.insertBefore(button,h);button.classList.add('catnap-float');}
    else mount.append(button);
  }
  mount.after(error);
})();
