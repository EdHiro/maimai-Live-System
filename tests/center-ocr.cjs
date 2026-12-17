'use strict';
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert');
const recognition=require('../recognition.js');
global.samplePatch=recognition.samplePatch;
const center=require('../center.js');
function load(file){
  const buf=fs.readFileSync(path.join(__dirname,file));
  const width=buf.readUInt32LE(0),height=buf.readUInt32LE(4);
  const rgb=buf.subarray(8),data=new Uint8ClampedArray(width*height*4);
  for(let i=0,j=0;i<rgb.length;i+=3,j+=4){
    data[j]=rgb[i];data[j+1]=rgb[i+1];data[j+2]=rgb[i+2];data[j+3]=255;
  }
  return {width,height,data};
}
const points=[{x:0,y:0},{x:1,y:0},{x:1,y:1},{x:0,y:1}];
const unlabelled={kind:'中央百分比（自动）',points,glyphs:[]};
for(const file of ['_digits.rgb','_digits3x.rgb','_digits_margin.rgb','_digits_rot.rgb','_digits_rot_cw.rgb']){
  const value=center.readCenter(load(file),unlabelled);
  assert.equal(value,file.includes('rot')?38663:1010000,file+' without any labels');
  assert.equal(unlabelled.glyphs.length,0);
  console.log('PASS unlabelled',file,value);
}
{
  const gold=load('_digits_gold.rgb');
  const region={kind:'中央百分比（自动）',points,glyphs:[]};
  for(let i=0;i<4;i++){
    const order=points.slice(i).concat(points.slice(0,i));
    assert.equal(center.readCenter(gold,{...region,points:order}),1009456,'gold, corner '+i);
  }
  const inset=[{x:.09,y:0},{x:.93,y:0},{x:.93,y:.97},{x:.09,y:.97}];
  assert.equal(center.readCenter(gold,{...region,points:inset}),1009456,'gold without selection border');
  const glyphs=center.trainCenter(gold,points,'100.9456','auto');
  assert.equal(glyphs.length,7);
  const calibrated={...region,glyphs,shift:glyphs.shift};
  assert.equal(center.readCenter(gold,calibrated),1009456);
  // Reorder the four equal-width fractional cells to simulate score changes.
  for(const fraction of ['6549','4596','9954','4566','4444','5555','6666','9999']){
    const data=gold.data.slice(),stride=36*gold.width*4;
    for(let i=0;i<4;i++){
      const source=3-'9456'.indexOf(fraction[i]);
      data.set(gold.data.subarray(source*stride,(source+1)*stride),(3-i)*stride);
    }
    for(const profile of [region,calibrated])
      assert.equal(center.readCenter({...gold,data},profile),1000000+Number(fraction),'gold '+fraction);
  }
  for(const scale of [.66,.7,.75,.8,.85,.9,1.25,1.5]){
    const width=Math.round(gold.width*scale),height=Math.round(gold.height*scale);
    const data=Uint8ClampedArray.from({length:width*height*4},(_,i)=>{
      const x=Math.floor(((i>>2)%width+.5)*gold.width/width);
      const y=Math.floor((Math.floor(i/4/width)+.5)*gold.height/height);
      return gold.data[4*(y*gold.width+x)+i%4];
    });
    assert.equal(center.readCenter({width,height,data},region),1009456,'gold scale '+scale);
  }
  assert.equal(region.glyphs.length,0);
  console.log('PASS outlined gold OCR, four rotations, inset ROI, optional calibration, changed digits and scaling');
}
{
  const image=load('_digits_angle.rgb');
  const corners=[[30,76],[199,24],[206,74],[39,127]];
  const region=coords=>({kind:'中央达成率（倒扣）',glyphs:[],
    points:coords.map(([x,y])=>({x:x/image.width,y:y/image.height}))});
  const original=region(corners);
  for(let i=0;i<4;i++){
    const profile=region(corners.slice(i).concat(corners.slice(0,i)));
    assert.equal(center.readCenter(image,profile),1010000,'pale gold corner '+i);
    const glyphs=center.trainCenter(image,profile.points,'101.0000','loss');
    assert.equal(glyphs.length,7);
    assert.equal(center.readCenter(image,{...profile,glyphs,shift:glyphs.shift}),1010000);
  }
  const wide=region([[27,75],[215,18],[224,71],[39,130]]);
  assert.equal(center.readCenter(image,wide),1010000,'pale gold including %');
  let seed=5;
  for(let i=0;i<100;i++){
    const jitter=()=>Math.round(((seed=seed*16807%2147483647)/2147483647-.5)*10);
    const perturbed=region(corners.map(pair=>pair.map(v=>v+jitter())));
    assert.equal(center.readCenter(image,perturbed),1010000,'pale gold corner jitter '+i);
  }
  for(const gain of [.5,.7,.9,1.1,1.25]){
    const data=image.data.map((v,i)=>i%4===3?255:v*gain);
    assert.equal(center.readCenter({...image,data},original),1010000,'pale gold gain '+gain);
  }
  // Remove saturated yellow markup from the sample to check that the
  // detector does not rely on the overlay drawn in the selection preview.
  const clean=image.data.map((v,i)=>i%4!==3 && image.data[(i&~3)+2]<image.data[i&~3]*.4?45:v);
  assert.equal(center.readCenter({...image,data:clean},original),1010000);
  // Recombine the two real glyphs at both sizes to test changing scores,
  // including separated, partially touching and fully joined fractions.
  const width=352,height=96;
  const base=samplePatch(image,original.points,width,height);
  for(const [left,right] of [[0,60],[60,122],[123,177],[183,201],[203,239],[240,277],[278,314],[315,352]]){
    const data=Uint8ClampedArray.from({length:width*height*4},(_,i)=>{
      if(i%4===3)return 255;
      const x=(i>>2)%width;
      return x>=left && x<right?50:base[3*(i>>2)+i%4];
    });
    assert.equal(center.readCenter({width,height,data},unlabelled),null,'occlusion at '+left);
  }
  for(let n=0;n<16;n++){
    const fraction=n.toString(2).padStart(4,'0');
    const data=new Uint8ClampedArray(width*height*4);
    for(let y=0;y<height;y++)for(let x=0;x<width;x++){
      let sx=x,sy=y;
      if(x>=118 && x<174 && y>=4 && y<90)sx=64+Math.floor((x-118)*57/56);
      const cell=Math.floor((x-203)/37);
      if(fraction[cell]==='1' && y>=22 && y<83){
        sx=119+Math.floor((x-203-cell*37)*55/37);
        sy=4+Math.floor((y-22)*85/61);
      }
      const dst=4*(y*width+x),src=3*(sy*width+sx);
      for(let c=0;c<3;c++)data[dst+c]=base[src+c];
      data[dst+3]=255;
    }
    assert.equal(center.readCenter({width,height,data},unlabelled),1000000+Number(fraction),'100.'+fraction);
  }
  console.log('PASS oblique pale gold OCR, calibration, jitter, brightness, changing fractions');
}
for(const file of ['_digits.rgb','_digits3x.rgb']){
  const image=load(file);
  const glyphs=center.trainCenter(image,points,'101.0000','auto');
  assert.equal(glyphs.length,7,file+' glyph count');
  assert.equal(glyphs.map(g=>g.digit).join(''),'1010000',file+' glyph digits');
  for(const g of glyphs)assert.match(g.mask,/^[01]{216}$/,file+' mask format');
  const region={kind:'中央百分比（自动）',points,glyphs};
  const value=center.readCenter(image,region);
  assert.equal(value,1010000,file+' read value');
  console.log('PASS '+file+' train + read 101.0000');
}
// Confident multi-scale reads teach the glyph library: a cross-resolution read
// adds new glyph shapes, a self read dedupes, and a mismatched frame adds none.
{
  const a=load('_digits.rgb'),b=load('_digits3x.rgb');
  const glyphs=center.trainCenter(a,points,'101.0000','auto');
  const region={kind:'中央百分比（自动）',points,glyphs};
  assert.equal(center.readCenter(b,region),1010000,'harvest cross read value');
  assert.ok(glyphs.length>7,'harvest cross read grows library');
  assert.ok(glyphs.harvested>0,'harvest counter increments');
  const selfRegion={kind:'中央百分比（自动）',points,glyphs:center.trainCenter(a,points,'101.0000','auto')};
  assert.equal(center.readCenter(a,selfRegion),1010000,'harvest self read value');
  assert.equal(selfRegion.glyphs.length,7,'harvest self read dedupes');
  const badRegion={kind:'中央百分比（自动）',points,glyphs:center.trainCenter(a,points,'101.0000','auto')};
  assert.equal(center.readCenter(load('_digits_rot.rgb'),badRegion),38663,'model reads unseen digits without harvesting them');
  assert.equal(badRegion.glyphs.length,7,'harvest mismatch keeps library');
  console.log('PASS center harvest learning');
}
// A blink of unreadable pixels must not restart the reading streak: note
// effects often cover the digits while the value itself is unchanged.
{
  const state={};
  assert.equal(center.observeCenter(state,1010000,1,'auto'),null);
  assert.equal(center.observeCenter(state,null,1.05,'auto'),null);
  assert.equal(center.observeCenter(state,1010000,1.1,'auto'),null);
  assert.equal(state.frames,2,'unreadable frames do not reset the streak');
  center.observeCenter(state,1010000,1.15,'auto');
  assert.equal(state.frames,3,'streak survives a blink-out');
  assert.equal(state.anchor.value,1010000,'stable reading becomes the anchor');
  assert.equal(center.observeCenter(state,1010000,1.2,'auto'),null,'unchanged reading is not a step');
  center.observeCenter(state,1009920,1.3,'auto');
  assert.equal(state.frames,1,'a different reading restarts the streak');
  console.log('PASS center reading streak survives blink-outs');
}
// Internal recordings rotate the digits 90°: a portrait selection whose text
// runs along its long edge. Both the start corner and the reading direction
// (bottom-to-top vs top-to-bottom) vary, so training and reading must recover
// the orientation from the label and frames.
for(const [file,name,order] of [
  ['_digits_rot.rgb','identity',points],
  ['_digits_rot.rgb','start-at-TR',[...points.slice(1),...points.slice(0,1)]],
  ['_digits_rot_cw.rgb','identity',points],
  ['_digits_rot_cw.rgb','start-at-TR',[...points.slice(1),...points.slice(0,1)]]
]){
  const image=load(file);
  const glyphs=center.trainCenter(image,order,'3.8663','auto');
  assert.equal(glyphs.length,5,file+' '+name+' glyph count');
  assert.equal(glyphs.map(g=>g.digit).join(''),'38663',file+' '+name+' glyph digits');
  assert.ok(Number.isInteger(glyphs.shift),file+' '+name+' shift recorded');
  for(const g of glyphs)assert.match(g.mask,/^[01]{216}$/,file+' '+name+' mask format');
  assert.equal(center.readCenter(image,{kind:'中央百分比（自动）',points:order,glyphs,shift:glyphs.shift}),
    38663,file+' '+name+' read locked orientation');
  assert.equal(center.readCenter(image,{kind:'中央百分比（自动）',points:order,glyphs}),
    38663,file+' '+name+' read derived orientation');
  console.log('PASS '+file+' '+name+' train + read 3.8663');
}
console.log('PASS center OCR fixtures');
