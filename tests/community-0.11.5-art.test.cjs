// Art palette v1.0.0 · no network, audio, filesystem images or browser required.
'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const api=require('../releases/community-0.11.5/art-palette.js');
const teal=[4,40,37,255], copper=[238,115,40,255], violet=[138,73,225,255];
const clear=[0,0,0,0], dark=[0,0,0,255];
const pixels=(...runs)=>Uint8ClampedArray.from(runs.flatMap(([length,pixel])=>Array(length).fill(pixel).flat()));

test('small copper subjects survive dark teal and exclude transparent pixels, black bars and noise',()=>{
  const data=pixels([12,clear],[60,teal],[4,copper],[2,teal],[1,[0,0,255,255]],[10,dark]);
  const result=api.extract(data,89);
  assert.equal(result.length,2);
  assert.match(result[0],/^#28d2/i);
  assert.equal(result[1],'#ee7328');
  assert.deepEqual(api.extract(pixels([20,clear],[15,dark])),[]);
  assert.deepEqual(api.extract(pixels([50,[93,93,93,255]])),['#828282','#e8e8e8']);
  assert.deepEqual(api.extract(pixels([80,teal],[1,copper]),81),api.extract(pixels([80,teal]),80));
});
test('gradient follows spatial colour order and combines nearby hues including red across the hue boundary',()=>{
  const left=pixels([4,copper],[4,teal]);
  assert.deepEqual(api.extract(left,8),api.extract(pixels([4,teal],[4,copper]),8).reverse());
  const reds=pixels([20,[245,24,43,255]],[22,[240,43,24,255]],[17,teal],[1,violet]);
  assert.equal(api.extract(reds,60).length,2);
});
