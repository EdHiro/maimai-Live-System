'use strict';
// Offline regression only. Python/Pillow decodes the original supplied PNGs.
const assert=require('node:assert/strict');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const field=require('../playfield');
const rows=JSON.parse(execFileSync('python',['-B','-c',`
from tools.skin_features import rgb_samples,root
from PIL import Image
import json,base64
out=[]
for file in sorted((root/'recognition-skins').glob('*.png')):
    name=file.stem
    text=name.startswith('judge_text_') or name in ('fast','late')
    turn=name.startswith(('star','slide','tap'))
    for width in ((42,56,68) if text else (16,22,26)):
        for angle in ((0,19,43,87) if turn else (0,)):
            pic=rgb_samples(file,width,angle)
            size=(90,65) if text else (52,86) if turn else (32,32)
            canvas=Image.new('RGB',size,(25,25,36))
            canvas.paste(pic,((size[0]-pic.width)//2,(size[1]-pic.height)//2))
            out.append([name,width,angle,base64.b64encode(canvas.tobytes()).decode()])
for prefix in ('touchhold_', 'touchhold_break_', 'touchhold_mine_', 'touch', 'touch_each'):
    for distance in (6,8):
        canvas=Image.new('RGB',(32,32),(25,25,36))
        for i,(dx,dy) in enumerate([(1,-1),(1,1),(-1,1),(-1,-1)]):
            name=prefix+str(i) if prefix.endswith('_') else prefix
            pic=Image.open(root/'recognition-skins'/(name+'.png')).convert('RGBA')
            pic=pic.resize((14,10)).rotate(135-90*i,expand=True)
            canvas.paste(pic,(16+dx*distance-pic.width//2,16+dy*distance-pic.height//2),pic.getchannel('A'))
        out.append([prefix+'-assembled',distance,0,base64.b64encode(canvas.tobytes()).decode()])
print(json.dumps(out))
`],{cwd:path.resolve(__dirname,'..'),maxBuffer:8000000}));
const errors=[],counts={};
const plane={x:250,y:250,xx:170,yy:170,xy:0,width:500,height:500,dx:0,dy:0,phase:0};
const lane=field.geometry(plane)[0];
for(const [name,width,angle,data] of rows){
  const rgb=Buffer.from(data,'base64');
  let ok,actual;
  if(name.startsWith('star') || name.startsWith('slide') || name.startsWith('tap')){
    actual=field.spritesIn(rgb,52,86);
    const read=field.inspect(null,[lane],(im,p,w,h,k,slot)=>slot===2?rgb:new Uint8Array(w*h*3));
    const expected=name.startsWith('tap')?'tap':name.startsWith('star')?'star':'segment';
    ok=actual.some(n=>n[expected] && n.brk===name.endsWith('break') && n.each===name.endsWith('each'));
    if(expected==='segment')ok=ok && read.objects.length===0;
    else ok=ok && read.objects.length===1 && read.objects[0][expected] && read.objects[0].type==='TAP';
    if(!ok)actual={raw:actual,live:read.objects};
  }else if(name.startsWith('touch')){
    actual=[field.touchShape(rgb,false),field.touchShape(rgb,true)];
    if(name==='touch' || name==='touch_each' || name.startsWith('touch-') || name.startsWith('touch_each-'))
      ok=actual[0]?.each===name.includes('each') && !actual[1];
    else if(name.endsWith('border') || name.endsWith('assembled') && !name.includes('mine'))ok=actual[1] && !actual[0];
    else ok=!actual[0] && !actual[1];
  }else{
    actual=field.readWords(rgb,90,65);
    const grade=name.includes('cPerfect')?'CRITICAL PERFECT':name.replace('judge_text_','').toUpperCase();
    ok=actual.length===1 && actual[0].name===grade && actual[0].score>=.92;
    const ordinary=field.readWords(rgb,90,65,false);
    assert.deepEqual(ordinary.map(h=>h.name),grade.includes('PERFECT')?[]:[grade],name+' ordinary '+width);
  }
  counts[name]=(counts[name]||0)+Number(!!ok);
  if(!ok)errors.push([name,width,angle,actual]);
}
if(errors.length)console.log(counts,JSON.stringify(errors.slice(0,5)));
assert.equal(errors.length,0);
console.log('PASS',rows.length,'scaled and rotated skin samples');
for(let d=8;d<=28;d+=2){
  const tap=new Uint8Array(52*86*3);
  for(let y=0;y<86;y++)for(let x=0;x<52;x++){
    const r=Math.hypot(x-26,y-40);
    if(r<d*.5 && r>d*.26)tap.set([255,217,55],3*(y*52+x));
  }
  assert.ok(field.spritesIn(tap,52,86).every(o=>o.tap && !o.star && !o.segment),'ordinary ring '+d);
}
console.log('PASS ordinary rings, stars and non-scoring slide arrows');
