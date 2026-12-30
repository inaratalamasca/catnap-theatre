/* Catnap Community 0.11.5. Use the archived poster until the host chooses another. */
(() => {
  'use strict';
  const labels = {pre:'Starting soon',break:'On a break',post:'Thanks for listening'};
  let card = null;
  const root = () => document.getElementById('catnap-theater-root');
  const clear = () => {card?.remove();card=null;};
  async function command({scene, title, note, poster}) {
    if (scene === 'clear') {clear();return {scene:''};}
    if (!Object.hasOwn(labels,scene) || !root()) throw Error('Open Theatre before choosing a show screen.');
    if (CatnapPlayback?.active && ['playing','starting'].includes(CatnapPlayback.snapshot()?.phase))
      await CatnapPlayback.command('pause');
    clear();
    card = document.createElement('section');
    card.className='ct-community-scene';
    card.dataset.scene=scene;
    card.setAttribute('aria-label',labels[scene]);
    const replay=CatnapPlayback?.replayInfo;
    const art=replay?.coverUrl || replay?.bannerUrl;
    if (typeof poster === 'string' && /^(?:data:image\/webp;base64,)[A-Za-z0-9+/=]{30,800000}$/.test(poster)) {
      const image=document.createElement('img');image.src=poster;image.alt='';card.append(image);
    } else if(art){
      const image=document.createElement('img');image.referrerPolicy='no-referrer';
      image.src=art;image.alt='';card.append(image);
    }
    const text=document.createElement('p');text.textContent=CatnapCommunityQueue.plain(title,100);card.append(text);
    const heading=document.createElement('h1');heading.textContent=labels[scene];card.append(heading);
    if (note) {const detail=document.createElement('p');detail.textContent=CatnapCommunityQueue.plain(note,160);card.append(detail);}
    root().append(card);
    return {scene};
  }
  globalThis.CatnapCommunityScenes = {command,clear};
})();
