// Catnap Theatre helpers, version 0.11.5.
// Pure validation and display logic shared by content scripts and Node tests.
((scope) => {
  'use strict';
  const SCRIPT_VERSION = '0.11.5';
  const visualizerStyles = Object.freeze(['bars','fine-bars','wave','rings','stars']);
  const visualizerPalettes = Object.freeze(['catnap','artwork','rainbow','multispectral','green-red','sunset','ice-blue','custom']);
  const defaults = Object.freeze({schemaVersion:1,layout:'lineup',fontSize:21,stripTags:false,hideTrackCredits:false,hideArtwork:false,background:'#090b14',brand:'Catnap Radio',visualizerEnabled:true,visualizerOpacity:0.20,
    visualizerStyle:'bars',visualizerTint:'',visualizerStrength:1,
    visualizerBarCount:48,visualizerFineBarCount:120,visualizerPalette:'catnap',
    playlistColor:'#0d0e19',artworkColor:'#22132d',lyricsColor:'#0a111c',
    logoScale:100,brandScale:100,brandColor:'#f3f0fb',playbackBarOpacity:45});
  const hexColor = (value,fallback) => typeof value==='string'&&/^#[0-9a-f]{6}$/i.test(value)?
    value.toLowerCase():fallback;
  const boundedInteger = (value,min,max,fallback) => Number.isFinite(value)?
    Math.max(min,Math.min(max,Math.round(value))):fallback;
  function settings(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Choose a Catnap settings JSON file.');
    if (input.schemaVersion !== 1) throw new Error('Unsupported settings format.');
    const tint = hexColor(input.visualizerTint, '');
    const palette = visualizerPalettes.includes(input.visualizerPalette) ? input.visualizerPalette :
      tint ? 'custom' : defaults.visualizerPalette;
    return {
      schemaVersion:1,
      layout:['duet','lineup','art','art-showcase','details','lyrics-stage','playlist-stage','dual-stage'].includes(input.layout)?input.layout:'duet',
      fontSize:Math.max(14,Math.min(40,Number.isFinite(input.fontSize)?Math.round(input.fontSize):21)),
      stripTags:input.stripTags===true,
      hideTrackCredits:input.hideTrackCredits===true,
      hideArtwork:input.hideArtwork===true,
      background:/^#[0-9a-f]{6}$/i.test(input.background)?input.background:'#090b14',
      brand:typeof input.brand==='string'?input.brand.trim().slice(0,50):'Catnap Radio',
      visualizerEnabled:input.visualizerEnabled!==false,
      visualizerOpacity:Number.isFinite(input.visualizerOpacity)?Math.max(0.05,Math.min(0.40,input.visualizerOpacity)):0.20,
      visualizerStyle:visualizerStyles.includes(input.visualizerStyle)?input.visualizerStyle:defaults.visualizerStyle,
      visualizerTint:tint,
      visualizerPalette:palette,
      visualizerBarCount:boundedInteger(input.visualizerBarCount,12,192,defaults.visualizerBarCount),
      visualizerFineBarCount:boundedInteger(input.visualizerFineBarCount,12,192,defaults.visualizerFineBarCount),
      visualizerStrength:Number.isFinite(input.visualizerStrength)?Math.max(.25,Math.min(2,input.visualizerStrength)):1,
      playlistColor:hexColor(input.playlistColor,defaults.playlistColor),
      artworkColor:hexColor(input.artworkColor,defaults.artworkColor),
      lyricsColor:hexColor(input.lyricsColor,defaults.lyricsColor),
      logoScale:boundedInteger(input.logoScale,50,200,defaults.logoScale),
      brandScale:boundedInteger(input.brandScale,75,225,defaults.brandScale),
      brandColor:hexColor(input.brandColor,defaults.brandColor),
      playbackBarOpacity:boundedInteger(input.playbackBarOpacity,0,100,defaults.playbackBarOpacity)
    };
  }
  function isCue(line) { return /^\s*\[[^\]\n]{1,300}\]\s*$/.test(String(line||'')); }
  function songId(href) {
    try { const u=new URL(href,'https://suno.com');return ['suno.com','www.suno.com'].includes(u.hostname)&&u.protocol==='https:'?u.pathname.match(/^\/song\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\/|$)/i)?.[1]?.toLowerCase()||'':''; } catch { return ''; }
  }
  const api={SCRIPT_VERSION,defaults,settings,isCue,songId};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
  else scope.CatnapTheatre=api;
})(globalThis);
