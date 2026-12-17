'use strict';
// Run with node tests/vision-bench.cjs. Only the CPU recognition kernels
// are measured; canvas/video decode, worker messaging and HUD are excluded.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const recognition=require('../recognition');
global.samplePatch=recognition.samplePatch;
const center=require('../center');
function load(name){
  const raw=fs.readFileSync(path.join(__dirname,name)),width=raw.readUInt32LE(0),height=raw.readUInt32LE(4);
  const data=new Uint8ClampedArray(width*height*4);
  for(let i=8,j=0;i<raw.length;i+=3,j+=4)data.set([raw[i],raw[i+1],raw[i+2],255],j);
  return {width,height,data};
}
function bench(label,fn,count){
  for(let i=0;i<20;i++)fn(i);
  const samples=[];
  for(let i=0;i<count;i++){
    const t=performance.now();fn(i);samples.push(performance.now()-t);
  }
  samples.sort((a,b)=>a-b);
  const ms=p=>samples[Math.floor(count*p)].toFixed(3);
  console.log(label,'median',ms(.5),'ms, p95',ms(.95),'ms');
}
const box=(x,y,w,h)=>[{x,y},{x:x+w,y},{x:x+w,y:y+h},{x,y:y+h}];
const tasks=['_digits.rgb','_digits3x.rgb','_digits_rot.rgb','_digits_rot_cw.rgb'].map((name,i)=>{
  const points=box(0,0,1,1),image=load(name),label=i<2?'101.0000':'3.8663';
  const glyphs=center.trainCenter(image,points,label,'auto');
  return {image,region:{points,glyphs,shift:glyphs.shift,kind:'中央百分比（自动）'},expected:Math.round(Number(label)*10000)};
});
const automatic=tasks.map(({image,region,expected})=>({
  image,region:{points:region.points,kind:region.kind,glyphs:[]},expected
}));
bench('Offline OCR (no training labels)',i=>{
  const {image,region,expected}=automatic[i%automatic.length];
  assert.equal(center.readCenter(image,region),expected);
},240);
const gold=load('_digits_gold.rgb'),goldRegion={kind:'中央百分比（自动）',points:box(0,0,1,1),glyphs:[]};
bench('Outlined gold OCR (no training labels)',()=>{
  assert.equal(center.readCenter(gold,goldRegion),1009456);
},240);
const angle=load('_digits_angle.rgb');
const angleRegion={...goldRegion,points:[[30,76],[199,24],[206,74],[39,127]]
  .map(([x,y])=>({x:x/angle.width,y:y/angle.height}))};
bench('Oblique pale gold OCR (no training labels)',()=>{
  assert.equal(center.readCenter(angle,angleRegion),1010000);
},240);
bench('OCR with calibration (4 crops, alternating orientation)',i=>{
  const {image,region,expected}=tasks[i%tasks.length];
  assert.equal(center.readCenter(image,region),expected);
},240);
const frame={width:960,height:540,data:Uint8ClampedArray.from({length:960*540*4},(_,i)=>i%251)};
const regions=Array.from({length:32},(_,i)=>{
  const points=box(.1+(i%8)*.1,.12+Math.floor(i/8)*.2,.08,.07);
  return {points,pixels:samplePatch(frame,points)};
});
bench('32 ROI perspective + template comparisons',()=>{
  for(const r of regions){
    const score=recognition.matchRegion?recognition.matchRegion(frame,r):recognition.appearance(samplePatch(frame,r.points),r.pixels);
    assert.equal(score,1);
  }
},500);
