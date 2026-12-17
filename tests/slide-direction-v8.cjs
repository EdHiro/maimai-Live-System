'use strict';
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const field=require('../playfield');
const rows=JSON.parse(execFileSync('python',['-B','-c',`
from tools.skin_features import rgb_samples,root
from PIL import Image
import json,base64
out=[]
for name in ('slide','slide_each','slide_break'):
 for width in (16,22,26):
  for angle in range(0,360,19):
   pic=rgb_samples(root/'recognition-skins'/(name+'.png'),width,angle)
   canvas=Image.new('RGB',(64,64),(25,25,36));canvas.paste(pic,((64-pic.width)//2,(64-pic.height)//2))
   out.append([name,width,angle,base64.b64encode(canvas.tobytes()).decode()])
print(json.dumps(out))
`],{cwd:require('node:path').resolve(__dirname,'..'),maxBuffer:16000000}));
let detected=0,oriented=0,correct=0,reverse=0;
const angleDiff=(a,b)=>Math.abs(Math.atan2(Math.sin(a-b),Math.cos(a-b)));
for(const [name,width,angle,b64] of rows){
 const o=field.spritesIn(Buffer.from(b64,'base64'),64,64).find(o=>o.segment);
 if(!o)continue;detected++;
 if(!o.tip||o.directionMargin<.015)continue;oriented++;
 const error=angleDiff(o.direction,Math.PI-angle*Math.PI/180);
 if(error<=30*Math.PI/180)correct++;
 if(error>Math.PI/2)reverse++;
 assert.ok(Math.hypot(o.tip.x-o.notch.x,o.tip.y-o.notch.y)>1);
 assert.ok(angleDiff(Math.atan2(o.tip.y-o.notch.y,o.tip.x-o.notch.x),o.direction)<1e-8);
}
console.log(`direction templates: ${rows.length} total; ${detected} detected; ${oriented} oriented; ${correct} within 30deg; ${reverse} reversed`);
assert.ok(oriented>=rows.length*.8);assert.ok(correct>=oriented*.98);assert.equal(reverse,0);
// A synthetic geometry fixture in the rectified disc; span is the distance
// from the central notch to the tip, not the full bounding box.
function seg(x,y,a=0,brk=false,each=false){
 const d=.1,c=Math.cos(a),s=Math.sin(a);
 return {local:{x,y},localTip:{x:x+d*c/2,y:y+d*s/2},localNotch:{x:x-d*c/2,y:y-d*s/2},direction:a,span:d,oriented:true,brk,each};
}
const link=field.linkSlideSegments;
const pairs=g=>g.edges.map(e=>[e.from,e.to]).sort((a,b)=>a[0]-b[0]);
assert.deepEqual(pairs(link([seg(.3,0),seg(.06,0),seg(.18,0)])),[[1,2],[2,0]]);
assert.deepEqual(pairs(link([seg(0,0),seg(.12,0,Math.PI)])),[],'opposing arrows cannot link');
assert.deepEqual(pairs(link([seg(0,0),seg(.12,0,0,true)])),[],'different break types');
assert.deepEqual(pairs(link([seg(0,0),seg(.5,0)])),[],'large gap is not guessed');
assert.deepEqual(pairs(link([seg(0,0),{...seg(.12,0),oriented:false}])),[],'uncertain direction is not linked');
const curved=[seg(0,0),seg(.115,.025,Math.PI/6),seg(.195,.11,Math.PI/3)];
assert.deepEqual(pairs(link(curved)),[[0,1],[1,2]]);
const cross=[seg(-.06,0),seg(.06,0),seg(0,-.06,Math.PI/2),seg(0,.06,Math.PI/2)];
assert.deepEqual(pairs(link(cross)),[[0,1],[2,3]]);
const branch=link([seg(0,0),seg(.11,.045,.55),seg(.11,-.045,-.55)]);
assert.equal(branch.edges.length,0);assert.equal(branch.branches.length,2);
assert.deepEqual(link([]),{edges:[],branches:[],paths:[]});
// Real supplied sprite artwork composited into the full-disc sample.
const data=execFileSync('python',['-B','-c',`
from tools.skin_features import rgb_samples,root
from PIL import Image
canvas=Image.new('RGB',(192,192),(25,25,36))
pic=rgb_samples(root/'recognition-skins'/'slide.png',18,0)
for x in (72,86,100): canvas.paste(pic,(x-pic.width//2,96-pic.height//2))
import sys
sys.stdout.buffer.write(canvas.tobytes())
`],{cwd:require('node:path').resolve(__dirname,'..')});
const plane={x:250,y:250,xx:200,yy:200,xy:0,width:500,height:500,phase:0,dx:0,dy:0};
const found=field.inspectSlideSegments(null,plane,()=>data);
assert.equal(found.length,3);assert.ok(found.every(s=>s.oriented&&s.tip.x<s.notch.x));
assert.equal(link(found).edges.length,2);
console.log('PASS straight, curve, crossing, branching candidates, gap rejection, direction uncertainty, real sprite chain');
