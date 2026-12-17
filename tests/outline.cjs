'use strict';
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const field=require('../playfield');
const slide=require('../slide-verdict');
const refs=require('./_judgements.json');
const {samplePatch}=require('../recognition');
const alpha=execFileSync('python',['-c',`
from PIL import Image
import sys
sys.stdout.buffer.write(Image.open('outline.png').getchannel('A').tobytes())
`],{cwd:__dirname});

// Render the supplied judgement line onto a simulated capture. Area sample
// its alpha channel to keep subpixel coverage at low video resolutions.
function capture(w,h,cx,cy,size,opacity=1,busy=false,covered=false){
  const data=new Uint8ClampedArray(4*w*h);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const i=(y*w+x)*4;
    const bg=busy?88+36*Math.sin(x/15+y/13)+30*Math.cos(x/11-y/16):20;
    let mix=0;
    for(let j=0;j<3;j++)for(let k=0;k<3;k++){
      const u=Math.floor(490+(x-cx+(j+.5)/3)*980/size),v=Math.floor(490+(y-cy+(k+.5)/3)*980/size);
      if(u>=0 && v>=0 && u<980 && v<980)mix+=alpha[980*v+u];
    }
    mix*=opacity/(9*255);
    if(covered && y<cy-size*.17 && x>=cx)mix=0;
    for(let c=0;c<3;c++)data[i+c]=(bg+c*10)*(1-mix)+255*mix;
    data[i+3]=255;
  }
  return {width:w,height:h,data};
}
const fixtures=[
  [960,960,480,480,960],
  [960,540,480,270,540],
  [640,360,320,180,348,.85,true],
  [960,540,259,271,478,.7,true,true],
  [540,960,270,493,524,.5,true],
  [480,270,262,135,244,.4,true],
  [960,540,480,270,588,.8,true],
  [960,540,480,270,500,.23,true],
];
for(const args of fixtures){
  const [w,h,cx,cy,size]=args;
  const image=capture(...args),e=field.detect(image);
  assert.ok(e?.direct && field.visible(image,e),args.join(' '));
  const keys=field.geometry(e),radius=size*480/980;
  assert.ok(keys.every(k=>!k.visible && !k.points.length),'internal video has no physical lamps');
  assert.equal(field.lampRadius(image,e,0,samplePatch),null);
  keys.forEach(({center},i)=>{
    const a=Math.PI*(i-1.5)/4;
    assert.ok(Math.hypot(center.x*w-cx+.5-radius*Math.cos(a),center.y*h-cy+.5-radius*Math.sin(a))<2);
  });
  const sampled=[0,0,0,0];
  const sample=(im,p,w,h,k,slot)=>{
    sampled[slot]++;
    return samplePatch(im,p,w,h,k,slot);
  };
  field.inspect(image,keys,sample);
  const paths=keys.map(k=>({key:k.key,type:'SLIDE',time:0,duration:1}));
  slide.tracker().scan(image,keys,paths,1,true,sample);
  assert.deepEqual(sampled.slice(1),[8,8,8],'all word, lane and slide regions sampled');
  assert.equal(field.visible({width:w,height:h,data:new Uint8ClampedArray(w*h*4)},e),false);
}
console.log('PASS',fixtures.length,'direct captures, eight dots, edge samples and screen changes');

for(const [name,background,ink,dash,thickness] of [
  ['plain',30,[220,220,220],false,1.5],
  ['blue',59,[15,42,167],false,2],
  ['dashed',40,[242,133,48],true,2],
  ['dark',180,[35,25,20],false,2],
  ['wide',30,[255,190,190],false,5]
]){
  const width=640,height=420,data=new Uint8ClampedArray(width*height*4);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const dx=x-307,dy=y-211,phase=Math.atan2(dy,dx);
    const on=Math.abs(Math.hypot(dx,dy)-182)<thickness && (!dash || Math.sin(phase*32)>-.56);
    const i=(y*width+x)*4;
    for(let j=0;j<3;j++)data[i+j]=on?ink[j]:background;
    data[i+3]=255;
  }
  const image={width,height,data};
  const ring=field.detect(image);
  assert.ok(ring?.direct && field.visible(image,ring),name+' skin '+JSON.stringify(ring));
  assert.ok(Math.hypot(ring.x-307,ring.y-211,ring.xx-182)<2,name+' geometry');
}
console.log('PASS plain, blue, dashed, dark and thick lines without dots');

const square=capture(540,540,270,270,540);
const hidden=capture(540,540,270,270,540,0);
const [,width,height,base]=refs.find(([name,w])=>name==='GREAT' && w===56);
const rgb=Buffer.from(base,'base64');
for(let y=0;y<540;y++)for(let x=0;x<540;x++){
  const angle=-3*Math.PI/8;
  const u=(x-269.5)/264.5,v=(y-269.5)/264.5;
  const col=Math.floor((-u*Math.sin(angle)+v*Math.cos(angle))*125+width/2);
  const row=Math.floor((.74-u*Math.cos(angle)-v*Math.sin(angle))*125+height/2);
  if(col<0 || col>=width || row<0 || row>=height)continue;
  const i=(row*width+col)*3;
  square.data.set(rgb.subarray(i,i+3),4*(540*y+x));
  hidden.data.set(rgb.subarray(i,i+3),4*(540*y+x));
}
const ring=field.detect(square);
const keys=field.geometry(ring);
assert.deepEqual(field.inspect(square,keys,samplePatch).events.map(t=>[t.key,t.name]),[['1','GREAT']]);
const touches=[];
field.inspectTouches(square,field.sensors(ring),[{type:'TOUCH',key:'D1',time:1}],1,
  (im,p,w,h,k,slot)=>{touches.push(slot);return samplePatch(im,p,w,h,k,slot);},{events:[],objects:[]});
assert.deepEqual(touches,[0,1]);
assert.equal(field.detect(capture(640,360,320,180,348,0,true)),null);
assert.equal(field.detect(square,{x:.05,y:.05}),null);
let seed=42;
const noise=new Uint8ClampedArray(640*360*4);
for(let i=0;i<noise.length;i+=4){
  seed=(1664525*seed+1013904223)>>>0;
  noise[i]=noise[i+1]=noise[i+2]=seed>>>24;
  noise[i+3]=255;
}
assert.equal(field.detect({width:640,height:360,data:noise}),null);
assert.equal(field.visible({width:640,height:360,data:noise},field.detect(capture(640,360,320,180,348))),false);
console.log('PASS projected GREAT on top edge, TOUCH at D1, background rejection and location hint');

// No ring or key lamps. Recover a judgement from the game frame alone.
const vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const ui={autoField:{checked:true},fieldMode:{value:'auto'},fieldRotation:{min:-180,max:180,value:'0'}};
const ctx=vm.createContext({playfield:field,slideVerdict:slide,...require('../recognition'),
  performance,el:id=>ui[id]??={},source:'recording',templates:[],offset:()=>0,
  chart:{title:'hidden',notes:[{key:'1',type:'TAP',time:1}]},
  gradeNames:['GREAT'],drawLiveRegions(){},refreshRegions(){}});
const monitor=vm.runInContext(fs.readFileSync(path.join(__dirname,'../field-monitor.js'),'utf8')+'\nfieldMonitor',ctx);
assert.equal(field.detect(hidden),null);
monitor.previewField(hidden);
assert.ok(monitor.direct() && monitor.located());
monitor.clear();
assert.equal(monitor.scan(hidden,1,0).hits.length,0);
const result=monitor.scan(hidden,1.03,0);
assert.equal(result.regions.length,0);
assert.equal(result.hits[0].t.kind,'GREAT');
assert.equal(result.hits[0].t.key,'1');
const empty=capture(540,540,270,270,540,0);
monitor.clear();
monitor.scan(empty,2,0);
assert.equal(monitor.located(),false,'no evidence on an empty frame');
ui.fieldMode.value='direct';
ui.slideHidden.checked=true;
const tail={type:'SLIDE',key:'1',time:2,duration:1};
ctx.chart.notes=[tail];
for(const time of [2.92,2.97,3.02,3.07,3.12]){
  const scan=monitor.scan(empty,time,0);
  assert.equal(scan.regions.length+scan.hits.length+scan.slideEvents.length,0);
}
assert.equal(monitor.blankSlide(tail),false,'no CP/MISS inference from unverified coverage');
console.log('PASS hidden line detection, two-frame judgement and no lamps or blank verdicts');
