'use strict';
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const field=require('../playfield');
const {ChartComparison}=require('../chart-match');
const rows=JSON.parse(execFileSync('python',['-B','-c',`
from tools.skin_features import rgb_samples,root
from PIL import Image
import json,base64
out=[]
for name in ('tap','tap_break','tap_each','star','star_break','star_each','slide','slide_break','slide_each'):
 for width in (16,22,26):
  for angle in (0,19,43,87):
   pic=rgb_samples(root/'recognition-skins'/(name+'.png'),width,angle)
   canvas=Image.new('RGB',(52,86),(25,25,36));canvas.paste(pic,((52-pic.width)//2,(86-pic.height)//2))
   out.append([name,base64.b64encode(canvas.tobytes()).decode()])
print(json.dumps(out))
`],{cwd:require('node:path').resolve(__dirname,'..'),maxBuffer:8000000}));
for(const factor of [.30,.38,1]){
 let total=0,raw=0,correct=0,arrows=0;
 for(const [name,b64] of rows){
  const rgb=Buffer.from(b64,'base64').map(v=>Math.round(v*factor));
  const actual=field.laneNotes(rgb,52,86);
  if(name.startsWith('slide')){assert.equal(actual.length,0,name+' arrow is not a note');arrows++;continue;}
  const expected=name.startsWith('tap')?'tap':'star';
  const ok=o=>o[expected]&&o.brk===name.endsWith('break')&&o.each===name.endsWith('each');
  total++;raw+=field.spritesIn(rgb,52,86).some(ok);correct+=actual.some(ok);
 }
 assert.ok(correct>=(factor===1?72:65));
 console.log(`PASS brightness ${factor}: ${raw}/${total} native, ${correct}/${total} after fusion; ${arrows} chevrons not emitted as notes`);
}
const rgb=new Uint8Array(52*86*3);
for(let y=0;y<86;y++)for(let x=0;x<52;x++){
 const r=Math.hypot(x-26,Math.max(0,Math.abs(y-38)-12));
 if(r>=6&&r<10)rgb.set([247,83,161],3*(y*52+x));
}
const hold=field.laneNotes(rgb,52,86).find(o=>o.type==='HOLD');
assert.ok(hold&&hold.headRadial>hold.radial,'HOLD head leads its centre');
assert.equal(field.laneNotes(new Uint8Array(52*86*3).fill(72),52,86).length,0);
const plane={x:250,y:250,xx:200,yy:200,xy:0,width:500,height:500,phase:0,dx:0,dy:0};
const [name,b64]=rows.find(([name])=>name==='slide');
const src=Buffer.from(b64,'base64'),disk=new Uint8Array(192*192*3);
for(let y=0;y<86;y++)disk.set(src.subarray(y*52*3,(y+1)*52*3),((y+53)*192+70)*3);
const segments=field.inspectSlideSegments(null,plane,()=>disk);
assert.equal(segments.length,1);assert.ok(Number.isFinite(segments[0].center.x));assert.ok(segments[0].area.length===4);assert.equal(segments[0].grade,undefined);
assert.equal(field.inspectSlideSegments(null,plane,()=>new Uint8Array(disk.length)).length,0);
// An @-style round slide start is not a star even though it is slideHead.
const c=new ChartComparison([{offset:0,chart:{notes:[{key:'1',type:'TAP',time:1,slideHead:true,star:false}]}}]);
c.observe({key:'1',type:'TAP',star:true},1);assert.equal(c.compare(1).best.hits,0);
console.log('PASS HOLD head, neutral frame rejection, independent arrow candidates and star/round-head distinction');
const zones=field.sensors(plane),palette=[[25,188,236],[229,22,16],[247,201,22],[26,215,54]];
const touchNotes=[{key:'C',type:'TOUCH_HOLD',time:.5,duration:.5},{key:'B3',type:'TOUCH',time:1}];
const result={objects:[],events:[]};
field.inspectTouches(null,zones,touchNotes,1,(im,p,w,h,key,slot)=>{
 const out=new Uint8Array(w*h*3);if(slot!==0)return out;
 for(let y=2;y<30;y++)for(let x=2;x<30;x++){
  const d=Math.abs(x-16)+Math.abs(y-16);if(d<8||d>13)continue;
  const color=key.key==='C'?(y<16?(x<16?0:1):(x<16?3:2)):0;
  out.set(palette[color].map(v=>Math.round(v*.38)),3*(32*y+x));
 }
 return out;
},result);
assert.deepEqual(result.objects.map(o=>o.type),['TOUCH_HOLD','TOUCH']);
assert.ok(result.objects.every(o=>o.enhanced));assert.equal(result.events.length,0);
console.log('PASS dim TOUCH and TOUCH HOLD recovered, no verdict emitted');
