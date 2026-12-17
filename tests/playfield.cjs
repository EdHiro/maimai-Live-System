'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const field=require('../playfield'),vision=require('../recognition');
const refs=require('./_judgements.json');
const slide=require('../slide-verdict');
const {openMaidata}=require('../simai');
function frame(index){
  const raw=fs.readFileSync(path.join(__dirname,'_screen'+index+'.rgb'));
  const width=raw.readUInt32LE(),height=raw.readUInt32LE(4);
  const data=Uint8ClampedArray.from({length:width*height*4},(_,i)=>i%4===3?255:raw[8+(i>>2)*3+i%4]);
  return {width,height,data};
}
const scenes=[frame(0),frame(1),frame(2)];
{
  const parsed=openMaidata('&title=SLIDE\n&inote_5=(120){4}1-5[4:1]*^8[4:1],2w6[4:1],E').parse('5');
  const paths=parsed.notes.filter(n=>n.type==='SLIDE');
  assert.deepEqual(paths.map(n=>n.slidePath),['-','^','w']);
  assert.deepEqual(paths.map(slide.variant),['str_r','curv_l','wifi_d']);
  const panel=field.detect(scenes[0]),keys=field.geometry(panel);
  const note={type:'SLIDE',time:.6,duration:.4,key:'2'};
  const arc=(color)=>{
    const buf=new Uint8Array(168*132*3);
    for(let x=33;x<135;x++)for(let j=0;j<19;j++){
      const y=47+j+Math.round((x-84)**2/230);
      const word=x>=58 && x<110 && x%11<7 && j>=5 && j<14;
      buf.set(word?[255,255,255]:color,3*(168*y+x));
    }
    return buf;
  };
  const empty=()=>new Uint8Array(168*132*3);
  for(const [color,expected] of [[[12,95,231],'FAST'],[[235,22,44],'LATE']]){
    const tracker=slide.tracker(),rgb=arc(color);
    const scan=(t,notes=[note])=>tracker.scan(null,keys,notes,t,true,()=>rgb);
    assert.equal(scan(.98).events.length,0);
    assert.equal(scan(.98).events.length,0,'duplicate timestamp must not confirm');
    const confirmed=scan(1.01);
    assert.equal(confirmed.endpoints[0].confirmed,true);
    const [hit]=confirmed.events;
    assert.equal(hit.timing,expected);assert.equal(hit.grade,undefined);
    assert.equal(hit.target,note);assert.equal(scan(1.05).events.length,0);
    assert.equal(tracker.blank(note),false);
    tracker.scan(null,keys,[note],1.07,true,empty);
    for(const t of [1.1,1.13])assert.equal(scan(t).events.length,0,'flicker must not re-emit');
    const pair=[note,{...note}];
    const ambiguous=slide.tracker();
    for(const t of [.98,1.01])assert.equal(ambiguous.scan(null,keys,pair,t,true,()=>rgb).events.length,0);
    const successive=slide.tracker(),next={...note,time:.72};
    const hits=[1,1.03,1.065,1.12,1.15].flatMap(t=>
      successive.scan(null,keys,[note,next],t,true,t===1.065?empty:()=>rgb).events);
    assert.deepEqual(hits.map(h=>h.target),[note,next]);
    const branches=slide.tracker();
    const events=[1,1.03].flatMap(t=>branches.scan(null,keys,paths,t,true,
      (im,p,w,h,k)=>k.key==='5'?rgb:empty()).events);
    assert.deepEqual(events.map(h=>h.target),[paths[0]]);
    for(const sign of [-1,1]){
      const delayed=slide.tracker(),onset=1+sign*.35;
      const found=[onset,onset+.03].flatMap(t=>delayed.scan(null,keys,[note],t,true,()=>rgb).events);
      assert.equal(found.length,sign===(expected==='FAST'?-1:1)?1:0,'direction must agree with offset');
    }
  }
  const adjacent=empty();
  for(let x=121;x<166;x++)for(let y=50;y<66;y++)
    adjacent.set(y>=54 && y<62 && x%8<4?[255,255,255]:[12,95,231],3*(y*168+x));
  assert.equal(slide.recognize(adjacent,168,132,true),null,'adjacent sector');
  for(const hidden of [true,false]){
    const tracker=slide.tracker();
    for(const t of [.94,.98,1.02,1.08,1.12])
      assert.equal(tracker.scan(null,keys,[note],t,hidden,empty).events.length,0);
    assert.equal(tracker.blank(note),hidden);
  }
  const interrupted=slide.tracker();
  for(const t of [.94,1.12])interrupted.scan(null,keys,[note],t,true,empty);
  assert.ok(!interrupted.blank(note));
  console.log('PASS slide families, direction-only rings, blank coverage, debounce, ambiguous endpoints');
}
const centres=[[395,248],[258,242],[390,192]];
const markers=[[416,142],[465,196],[481,272],[457,339],[398,362],[332,311],[311,211],[352,141]];
for(const [i,image] of scenes.entries()){
  const ring=field.detect(image);
  assert.ok(ring && field.visible(image,ring));
  assert.ok(Math.hypot(ring.x-centres[i][0],ring.y-centres[i][1])<4);
  const radius=field.lampRadius(image,ring,0,vision.samplePatch,vision.feedbackFractions);
  const keys=field.geometry(ring,0,radius);
  if(i===0)keys.forEach(({center},j)=>{
    assert.ok(Math.hypot(center.x*image.width-markers[j][0],center.y*image.height-markers[j][1])<5);
  });
  if(i===1)assert.ok(keys.filter(k=>k.visible).length<8);
  else assert.ok(keys.every(k=>k.visible));
  const result=field.inspect(image,keys,vision.samplePatch);
  assert.deepEqual(result.events,[],'An idle ring or notes are not text');
  assert.deepEqual(result.objects.map(o=>o.key),i===2?['2','3','4','5']:[]);
}
const blank={...scenes[0],data:new Uint8ClampedArray(scenes[0].data.length)};
assert.equal(field.detect(blank),null);
assert.equal(field.visible(blank,field.detect(scenes[0])),false);
assert.equal(field.detect(scenes[0],{x:.95,y:.05}),null);
console.log('PASS full, cropped and active playfields, perspective key positions, moving-note candidates');

function letters(name,width=56){
  const [,w,h,base]=refs.find(row=>row[0]===name && row[1]===width);
  const rgb=Buffer.from(base,'base64'),patch=new Uint8Array(90*65*3);
  for(let y=0;y<h;y++)patch.set(rgb.subarray(y*w*3,(y+1)*w*3),((20+y)*90+10)*3);
  return patch;
}
for(const [name,width] of refs){
  const colors=field.classifyPatch(letters(name,width));
  if(width===30 && ['FAST','LATE'].includes(name))continue;
  for(const pixels of [colors,colors.slice().reverse()]){
    const [best]=field.lettering(pixels,90,65);
    assert.ok(best?.name===name && best.score>=.92,name+' at '+width);
  }
}
assert.deepEqual(field.lettering(new Uint8Array(90*65).fill(3),90,65),[]);
console.log('PASS reference grade and direction masks, rotated lettering and solid fill rejection');

{
  const notes=[
    {type:'TAP',time:1,key:'1'},
    {type:'HOLD',time:.5,duration:.5,key:'2',brk:true},
    {type:'SLIDE',time:.5,duration:.5,key:'1',brk:true}
  ];
  const allow=vision.breakWindow(notes,1);
  assert.equal(allow(''),false,'mixed unkeyed gold is unsafe');
  assert.equal(allow('1','word'),false);
  assert.equal(allow('1','slide'),true);
  assert.equal(allow('2','word'),true);
  assert.equal(vision.breakWindow(notes,.5)('2'),false,'HOLD head is not its settlement');
  const panel=field.detect(scenes[0]),keys=field.geometry(panel);
  const sample=(im,p,w,h,k,slot)=>slot===1?letters(k.key==='3'?'GREAT':'PERFECT'):new Uint8Array(w*h*3);
  const seen=field.inspect(null,keys,sample,allow);
  assert.deepEqual(seen.events.map(e=>[e.key,e.name]),[['2','PERFECT'],['3','GREAT']]);
  const zones=field.sensors(panel);
  for(const type of ['TOUCH','TOUCH_HOLD'])for(const brk of [false,true]){
    const events=[],duration=type==='TOUCH'?0:.5;
    field.inspectTouches(null,zones,[{key:'C',type,time:1-duration,duration,brk}],1,sample,{events,objects:[]});
    assert.deepEqual(events.map(e=>e.name),brk?['PERFECT']:[]);
  }
  console.log('PASS per-key BREAK templates, mixed chords, star/tail isolation and touch grades');
}

// Test the projection as well as the classifier. Draw the references inside
// an independently generated ring at the tangent angle of key 2.
{
  const width=800,height=720,data=new Uint8ClampedArray(width*height*4);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const distance=Math.abs(Math.hypot(x-400,y-360)-247);
    const dot=Math.cos(8*Math.atan2(y-360,x-400))<-.98;
    const v=distance<1.5 || (distance<6 && dot)?215:25;
    data.set([v,v,v,255],4*(y*width+x));
  }
  const ring=field.detect({width,height,data}),keys=field.geometry(ring);
  const angle=-Math.PI/8;
  for(const [name,w,h,base] of refs){
    if(w!==56)continue;
    const rgb=Buffer.from(base,'base64'),copy=data.slice();
    for(let y=180;y<400;y++)for(let x=450;x<700;x++){
      const dx=x-400,dy=y-360;
      const lateral=(-dx*Math.sin(angle)+dy*Math.cos(angle))/247;
      const radial=(dx*Math.cos(angle)+dy*Math.sin(angle))/247;
      const col=Math.round(lateral*125+(w-1)/2),row=Math.round((.74-radial)*125+(h-1)/2);
      if(col<0 || col>=w || row<0 || row>=h)continue;
      const i=3*(row*w+col);
      copy.set(rgb.subarray(i,i+3),4*(y*width+x));
    }
    const {events}=field.inspect({width,height,data:copy},keys,vision.samplePatch);
    assert.deepEqual(events.map(e=>[e.key,e.name]),[['2',name]]);
  }
  console.log('PASS projected in-screen glyphs for all seven displays');
}

{
  const e=field.detect(scenes[0]),zones=field.sensors(e);
  const touchNotes=[{key:'C',time:1,type:'TOUCH_HOLD',duration:.5},{key:'B3',type:'TOUCH',time:1}];
  const result={objects:[],events:[]};
  const palette=[[25,188,236],[229,22,16],[247,201,22],[26,215,54]];
  const sample=(im,pts,w,h,key,slot)=>{
    const out=new Uint8Array(w*h*3);
    if(slot===1)return out;
    for(let y=2;y<30;y++)for(let x=2;x<30;x++){
      const distance=Math.abs(x-16)+Math.abs(y-16);
      if(distance<8 || distance>13)continue;
      const color=key===zones.get('C')?(y<16?(x<16?0:1):(x<16?3:2)):0;
      out.set(palette[color],3*(32*y+x));
    }
    return out;
  };
  field.inspectTouches(scenes[0],zones,touchNotes,1,sample,result);
  assert.deepEqual(result.objects.map(n=>n.type),['TOUCH_HOLD','TOUCH']);
  const quiet={objects:[],events:[]};
  field.inspectTouches(scenes[0],zones,touchNotes,1,()=>new Uint8Array(32*32*3),quiet);
  assert.equal(quiet.objects.length,0);
  const solid=new Uint8Array(32*32*3);
  for(let y=6;y<26;y++)for(let x=6;x<26;x++)solid.set(palette[0],3*(y*32+x));
  assert.equal(field.touchShape(solid,false),null,'solid cyan is not a touch');
  field.inspectTouches(scenes[0],zones,touchNotes,2,sample,quiet);
  assert.equal(quiet.objects.length,0);
  const keys=field.geometry(e);
  const sprites=field.inspect(scenes[0],keys,(im,pts,w,h,key,slot)=>{
    const rgb=new Uint8Array(w*h*3);
    if(slot===2 && ['1','2'].includes(key.key)){
      const hold=key.key==='1';
      for(let y=0;y<h;y++)for(let x=0;x<w;x++){
        const r=Math.hypot(x-26,Math.max(0,Math.abs(y-38)-(hold?12:0)));
        if(r>=6 && r<10)rgb.set(hold?[247,83,161]:[12,186,255],3*(y*w+x));
      }
    }
    return rgb;
  });
  assert.deepEqual(sprites.objects.map(n=>n.type),['HOLD'],'a blue circle is not a SLIDE endpoint');
  console.log('PASS elongated rings, blue ring rejection, chart-gated touch and multicolour touch hold');
}

// Exercise the real frame queue with controlled per-key samples in place
// of video decoding. These inputs have no manual templates or score OCR.
const controls=new Map();
function el(id){
  if(!controls.has(id))controls.set(id,{value:'0',children:[],replaceChildren(){},getContext(){return {};}});
  return controls.get(id);
}
el('autoField').checked=true;
el('guardHands').checked=true;
Object.assign(el('fieldRotation'),{min:-180,max:180});
Object.assign(el('fieldRadius'),{min:75,max:175,value:''});
const chart={title:'fixture',notes:[{id:'a',time:1,key:'2',type:'TAP'},{id:'b',time:1,key:'4',type:'TAP'},
  {id:'c',time:2,key:'3',type:'TAP'},{id:'d',time:3,key:'1',type:'TAP'}]};
let time=0;
const sandbox=vm.createContext({...vision,...require('../center'),...require('../reader'),...require('../achievement'),
  source:'video',chart,playfield:field,contacts:require('../contacts'),slideVerdict:slide,performance,el,gradeNames:['CRITICAL PERFECT','PERFECT','GREAT','GOOD','MISS','CP/P'],
  video:{requestVideoFrameCallback(){},addEventListener(){}},document:{createElement:()=>el('canvas')},
  offset:()=>0,counting:false,hasBeatLock:()=>false,refreshChart(){},refreshRegions(){},drawLiveRegions(){},
  image:scenes[0],samplePatch:(im,points,w,h,key,slot)=>{
    if(!key)return vision.samplePatch(im,points,w,h);
    if(slot===1 && time>=1 && time<1.08){
      if(key.key==='2')return letters('GREAT');
      if(key.key==='4')return letters('GOOD');
    }
    if(slot===1 && time>=2 && time<2.08 && key.key==='3')return letters('FAST');
    if(slot===1 && time>=4.5 && time<4.58 && key.key==='6')return letters('GREAT');
    const data=new Uint8Array(w*h*3);
    if(slot===3 && time>=4 && time<4.10 && key.key==='6'){
      for(let x=35;x<133;x++)for(let j=0;j<19;j++){
        const y=47+j+Math.round((x-84)**2/230);
        const word=x>=58 && x<110 && x%11<7 && j>=5 && j<14;
        data.set(word?[255,255,255]:[235,22,44],3*(w*y+x));
      }
    }
    if(!slot && time>=2 && time<2.08 && key.key==='3'){
      for(let i=0;i<data.length;i+=3){data[i]=245;data[i+1]=196;}
    }
    if(slot===2 && key.key==='1' && time>2.8 && time<3){
      const row=time<2.9?48:30;
      for(let y=0;y<h;y++)for(let x=0;x<w;x++){
        const dist=Math.hypot(x-26,y-row);
        if(dist>=6 && dist<10)data.set([250,90,170],3*(y*w+x));
      }
    }
    return data;
  }});
const run=js=>vm.runInContext(js,sandbox);
for(const file of ['vision.js','field-monitor.js'])run(fs.readFileSync(path.join(__dirname,'..',file),'utf8'));
run('frameImage=()=>image;resetSession();fieldMonitor.previewField(image)');
time=1;
run('el("vision").open=true;fieldMonitor.previewLive(1)');
assert.match(el('fieldEvents').textContent,/GREAT/);
assert.ok(chart.notes.every(n=>!n.judgement));
assert.equal(run('gradeQueue.length'),0);
// Before a chart is selected, the same raw motion must still reach the
// comparison, even when the visible key has no corresponding active note.
const observations=new (require('../chart-match').ChartComparison)([]);
sandbox.chartCheck={current:()=>observations,update(){}};
const savedNotes=chart.notes;
chart.notes=[];
el('vision').open=false;
for(time of [2.85,2.93,2.99])run('fieldMonitor.previewLive('+time+')');
assert.equal(observations.observations.length,1);
assert.equal(observations.observations[0].key,'1');
assert.ok(Math.abs(observations.observations[0].arrival-3)<.05);
assert.equal(run('gradeQueue.length'),0);
chart.notes=savedNotes;
el('vision').open=true;
delete sandbox.chartCheck;
run('resetEdges();enabled=calibrated=true');
function step(t){time=t;run('analyze('+time+')');}
for(const t of [.9,.95,1,1.03,1.2,1.95,2,2.03,2.21,2.85,2.93])step(t);
assert.deepEqual(chart.notes.map(n=>n.judgement),['GREAT','GOOD',undefined,undefined]);
assert.equal(chart.notes[2].timing,undefined,'ordinary gold + FAST is not a drop');
assert.match(el('fieldEvents').textContent,/TAP #d/);
el('slideHidden').checked=true;
const tail={id:'path',type:'SLIDE',key:'6',time:3.6,duration:.4};
chart.notes.push(tail);
for(const t of [3.9,3.96,4,4.03,4.06,4.12])step(t);
assert.equal(tail.judgement,undefined);
assert.equal(run('directionQueue.filter(d=>d.target===chart.notes.at(-1) && d.timing==="LATE").length'),1);
assert.match(el('slideStatus').textContent,/LATE/);
const hidden={...tail,id:'blank',time:4.1};
chart.notes.push(hidden);
for(const t of [4.4,4.45,4.5,4.53,4.58,4.63,4.73])step(t);
assert.equal(hidden.judgement,undefined,'a nearby TAP word cannot grade a hidden SLIDE');
assert.ok(run('fieldMonitor.blankSlide(chart.notes.at(-1))'));
el('slideHidden').checked=false;
run('resetEdges()');
for(const t of [4.4,4.45,4.5,4.53,4.58,4.63,4.73])step(t);
assert.equal(hidden.judgement,undefined,'a TAP word is not a SLIDE ribbon');
run('resetEdges();templates.push({kind:"反馈颜色",key:"2"})');
assert.equal(run('fieldMonitor.scan(image,4,0).regions.some(k=>k.key==="2")'),false);
run('fieldMonitor.scan({...image,data:new Uint8ClampedArray(image.data.length)},5,0);fieldMonitor.scan({...image,data:new Uint8ClampedArray(image.data.length)},5.3,0)');
assert.equal(run('fieldMonitor.located()'),false);
console.log('PASS template-free chords, gold + FAST, non-scoring note tracking, manual override, camera loss');

// Two touching rings on one lane at 80 ms spacing, with a missing frame.
const tap=(id,time,key='1')=>({type:'TAP',id,time,key});
chart.notes=[tap('outer',6.17),tap('inner',6.25),tap('flash',6.4),tap('repeat',6.5),tap('word',6.8)];
el('fieldMode').value='camera';
el('slideHidden').checked=false;
sandbox.image=scenes[0];
run('templates.length=0;resetSession();fieldMonitor.previewField(image)');
sandbox.samplePatch=(im,pts,w,h,key,slot=0)=>{
  const buf=new Uint8Array(w*h*3);
  if(key.key!=='1')return buf;
  if(slot===2 && (time===6 || time===6.08)){
    const row=time===6?46:28;
    for(let y=0;y<h;y++)for(let x=0;x<w;x++)for(const cy of [row,row+18]){
      const r=Math.hypot(x-26,y-cy);
      if(r>=6 && r<10)buf.set([250,90,170],3*(y*w+x));
    }
  }
  if(slot===0 && [6.4,6.43,6.5,6.53].includes(time))
    for(let i=0;i<buf.length;i+=3)buf.set([255,114,184],i);
  if(slot===1 && time===6.8)return letters('GOOD');
  return buf;
};
step(6);
sandbox.image=blank;
step(6.04);step(6.08);
assert.match(el('fieldEvents').textContent,/TAP #outer/);
assert.match(el('fieldEvents').textContent,/TAP #inner/);
sandbox.image=scenes[0];
for(const t of [6.32,6.35,6.4,6.43,6.46,6.5,6.53,6.56,6.6,6.7,6.8,6.83,7.02])step(t);
assert.deepEqual(chart.notes.map(n=>n.judgement),[undefined,undefined,'GREAT','GREAT','GOOD']);
console.log('PASS overlapping camera rings, brief occlusion, same-colour repeat and short keyed loss');

// Feed actual direction texture pixels to analyze(), with neither judgement
// lettering, lamps nor an OCR region. The word lies closer to the centre
// than the usual text ROI.
function timingFrame(name,key,radial){
  const [,w,h,base]=refs.find(r=>r[0]===name && r[1]===42);
  const pixels=Buffer.from(base,'base64'),data=new Uint8ClampedArray(540*540*4);
  const a=(Number(key)-2.5)*Math.PI/4;
  for(let y=0;y<540;y++)for(let x=0;x<540;x++){
    const u=(x-270)/264.6,v=(y-270)/264.6;
    const col=Math.floor((-u*Math.sin(a)+v*Math.cos(a))*200+w/2);
    const row=Math.floor((radial-u*Math.cos(a)-v*Math.sin(a))*200+h/2);
    if(col>=0 && col<w && row>=0 && row<h){
      const i=3*(row*w+col);
      data.set(pixels.subarray(i,i+3),4*(540*y+x));
    }
  }
  return {width:540,height:540,data};
}
el('fieldMode').value='direct';
el('slideHidden').checked=true;
sandbox.samplePatch=vision.samplePatch;
for(const [name,key] of [['FAST','1'],['LATE','6']]){
  const hit={...tap('break',1,key),brk:true};
  chart.notes=[hit,tap('ordinary',1,'3')];
  sandbox.image=timingFrame(name,key,.42);
  run('fieldMonitor.clear();resetSession()');
  for(const t of [1,1.033,1.066,1.24])step(t);
  assert.equal(hit.timing,name,el('fieldEvents').textContent);
  assert.equal(hit.judgement,'PERFECT');
  assert.ok(hit.directionOnly && hit.estimated && !hit.breakScore);
  assert.equal(chart.notes[1].judgement,undefined);
}
console.log('PASS direct BREAK FAST/LATE without judgement, ring, physical lamps or OCR');
chart.notes=[1,1.07].map((t,i)=>({...tap('pair'+i,t),brk:true}));
run('fieldMonitor.clear();resetSession()');
sandbox.image=timingFrame('FAST','1',.42);
step(1);step(1.03);
sandbox.image=timingFrame('LATE','1',.42);
step(1.07);step(1.10);step(1.3);
assert.deepEqual(chart.notes.map(n=>n.timing),['FAST','LATE']);
console.log('PASS separate directions on successive same-key BREAKs');

// A worn camera moves, rolls and changes distance. Hide part of the line
// behind a hand, then illuminate an outer button and two inner sensors.
function povFrame(i,lit=i>=4 && i<=6){
  const width=800,height=600,data=new Uint8ClampedArray(width*height*4);
  const x=340+i*11,y=278+Math.sin(i*.6)*14,xx=172+i*2,yy=158+i*2,phase=-7+2*i;
  const a=(phase-67.5)*Math.PI/180,ax=Math.cos(a),ay=Math.sin(a);
  const c=Math.cos(phase*Math.PI/180),s=Math.sin(phase*Math.PI/180);
  for(let row=0;row<height;row++)for(let col=0;col<width;col++){
    const u=(col-x)/xx,v=(row-y)/yy,dist=Math.abs(Math.hypot(u,v)-1);
    const covered=i>0 && v<-.5 && u<-.14;
    const dot=dist<.034 && Math.cos(8*(Math.atan2(v,u)-phase*Math.PI/180))<-.97;
    const value=!covered && (dist<.008 || dot)?232:24;
    const k=4*(row*width+col);
    data[k]=data[k+1]=data[k+2]=value;data[k+3]=255;
    if(!lit)continue;
    const px=c*u+s*v,py=c*v-s*u;
    if(Math.abs(u-ax*1.34)<.115 && Math.abs(v-ay*1.34)<.115)data.set([255,114,184],k);
    if(Math.abs(px-.108)<.078 && Math.abs(py)<.08)data.set([62,216,93],k);
    if(Math.abs(px)<.08 && Math.abs(py+.635)<.08)data.set([255,114,184],k);
  }
  return {width,height,data,x,y,xx,yy,phase};
}
el('fieldMode').value='pov';
chart.notes=[tap('button',1),...['C1','C2','E1','A1'].map(key=>({...tap(key,1,key),type:'TOUCH'}))];
sandbox.image=povFrame(0);
run('fieldMonitor.clear();resetSession();fieldMonitor.previewField(image)');
assert.match(el('fieldStatus').textContent,/第一人称/);
let model=field.detect(sandbox.image,undefined,'pov');
assert.ok(model.pov && !model.direct);
const layout=field.sensors({...model,phase:0,dx:0,dy:0,xy:0});
assert.equal([...layout.values()].filter(k=>k.polygon.length).length,34);
assert.ok(layout.get('C1').center.x>layout.get('C').center.x && layout.get('C2').center.x<layout.get('C').center.x);
assert.ok(layout.get('D1').center.y<layout.get('E1').center.y);
assert.ok(layout.get('A1').center.x>layout.get('B1').center.x);
for(let i=0;i<=11;i++){
  const im=sandbox.image=povFrame(i),at=.84+i*.04;
  const next=field.followPov(im,model,at);
  assert.ok(next && Math.hypot(next.x-im.x,next.y-im.y,next.xx-im.xx,next.yy-im.yy)<4,'POV frame '+i+' '+JSON.stringify(next));
  assert.ok(Math.abs(next.phase-im.phase)<3,'angle '+i+' '+next.phase);
  assert.ok(field.canHoldPov(next,at+.18),'brief POV occlusion should retain the lock');
  assert.equal(field.canHoldPov(next,at+.26),false,'POV lock hold must expire');
  model=next;
  step(at);
}
assert.deepEqual(chart.notes.map(n=>n.judgement),['GREAT','GOOD',undefined,'GREAT',undefined]);
assert.equal(field.followPov({...sandbox.image,data:new Uint8ClampedArray(800*600*4)},model,model.povTime+.04),null);
assert.ok(field.canHoldPov(model,model.povTime+.18),'one failed fit should bridge with the last stable geometry');
assert.equal(field.canHoldPov(model,model.povTime+.26),false,'stale POV geometry must not be held indefinitely');
console.log('PASS moving POV, adaptive edge fit, temporal smoothing, short occlusion hold, button 1, C1/C2 and E1 isolation');

const touch=(key,hold=false)=>({...tap(key,hold ? .5 : 1,key),type:hold?'TOUCH_HOLD':'TOUCH',duration:hold ? .5 : 0});
function startField(mode,notes,frame){
  chart.notes=notes;
  el('fieldMode').value=mode;
  sandbox.image=frame;
  run('templates.length=0;clearAutomatic();fieldMonitor.clear();resetSession();fieldMonitor.previewField(image)');
}
function flashFrames(idle,lit){
  sandbox.image=idle;
  step(.87);step(.93);step(.97);
  sandbox.image=lit;
  step(1);step(1.033);step(1.067);
  sandbox.image=idle;
  step(1.10);step(1.24);
}
const still=povFrame(0,false),lit=povFrame(0,true);
for(const mode of ['camera','auto']){
  startField(mode,[tap('physical',1),touch('C1',true),touch('C2'),touch('E1'),touch('A1')],still);
  assert.equal(run('fieldMonitor.direct()'),false);
  flashFrames(still,lit);
  assert.deepEqual(chart.notes.map(n=>n.judgement),['GREAT','GOOD',undefined,'GREAT',undefined],mode);
}
console.log('PASS fixed and automatic camera, TOUCH HOLD tail, separate physical and screen regions');
{
  const arm={...lit,data:lit.data.slice()};
  for(let y=270;y<550;y++)for(let x=333;x<373;x++)arm.data.set([205,143,103],4*(y*800+x));
  startField('camera',[touch('C1'),touch('E1')],still);
  flashFrames(still,arm);
  assert.deepEqual(chart.notes.map(n=>n.judgement),[undefined,'GREAT']);
  assert.equal(run('pendingCount'),0,'occlusion must not become a silent miss');
  console.log('PASS forearm over central zone does not suppress the separate E1 sensor');
}

const dark={width:540,height:540,data:new Uint8ClampedArray(540*540*4)};
const flashScreen={...dark,data:dark.data.slice()};
const touchGrid=field.sensors(field.directGrid(dark));
for(const key of ['C2','E3','D1','B6','A7']){
  const {center}=touchGrid.get(key);
  for(let j=-19;j<=19;j++)for(let i=-19;i<=19;i++){
    const x=Math.round(center.x*540)+i,y=Math.round(center.y*540)+j;
    flashScreen.data.set(key==='C2'?[62,216,93]:[255,114,184],4*(y*540+x));
  }
}
for(const mode of ['direct','auto']){
  startField(mode,[touch('C1'),touch('C2',true),touch('E3'),touch('D1'),touch('B6'),touch('A7'),tap('outer',1,'7')],dark);
  flashFrames(dark,flashScreen);
  assert.ok(run('fieldMonitor.direct()'),mode);
  assert.deepEqual(chart.notes.map(n=>n.judgement),[undefined,'GOOD','GREAT','GREAT','GREAT','GREAT',undefined],mode);
  assert.equal(run('pendingCount'),0);
}
const backdrop={...dark,data:dark.data.slice()};
for(let i=0;i<backdrop.data.length;i+=4)backdrop.data.set([255,114,184],i);
startField('direct',[touch('C2'),touch('A7')],dark);
flashFrames(dark,backdrop);
assert.ok(chart.notes.every(n=>!n.judgement),'full-screen pink is not a touch');
console.log('PASS hidden-line direct and automatic, all sensor groups, broad colour-change rejection');
{
  // A combo counter changes colour, or reappears after a note uncovers it.
  // Its digits cross the boundary between C1 and C2.
  function counter(rgb){
    const frame={...dark,data:dark.data.slice()};
    for(const cx of [242,270,298])for(let y=-16;y<=16;y++)for(let x=-11;x<=11;x++){
      if(Math.abs(x)>=6 || Math.abs(y)>=11 || Math.abs(y)<=2)
        frame.data.set(rgb,4*((270+y)*540+cx+x));
    }
    return frame;
  }
  const pink=counter([255,114,184]),green=counter([62,216,93]);
  const banner={...dark,data:dark.data.slice()};
  for(let y=255;y<=285;y++)for(let x=195;x<=345;x++)
    banner.data.set([62,216,93],4*(y*540+x));
  for(const key of ['C','C1','C2'])for(const hold of [false,true]){
    startField('direct',[touch(key,hold)],dark);
    flashFrames(hold?pink:dark,hold?green:pink);
    assert.equal(chart.notes[0].judgement,undefined,key+' '+chart.notes[0].type+' counter');
    assert.equal(run('pendingCount'),0);
    startField('direct',[touch(key,hold)],dark);
    flashFrames(dark,banner);
    assert.equal(chart.notes[0].judgement,undefined,key+' horizontal indicator');
  }
  startField('direct',[touch('C2',true)],dark);
  sandbox.counterPatch={kind:'反馈颜色',points:touchGrid.get('C2').points,key:'C2'};
  run('templates.push(counterPatch)');
  flashFrames(dark,green);
  assert.equal(chart.notes[0].judgement,undefined,'manual C2 counter');
  const litCounter={...pink,data:pink.data.slice()};
  for(let i=0;i<flashScreen.data.length;i+=4)if(flashScreen.data[i])
    litCounter.data.set(flashScreen.data.subarray(i,i+4),i);
  startField('direct',[touch('C',true),touch('A7')],pink);
  flashFrames(pink,litCounter);
  assert.deepEqual(chart.notes.map(n=>n.judgement),['GOOD','GREAT'],'local flashes over a visible counter');
  // The normal judgement glyph remains valid with or without a colour flash.
  for(const grade of ['GREAT','GOOD','MISS']){
    const events=[];
    field.inspectTouches(null,touchGrid,[touch('C')],1,
      (im,pts,w,h,k,slot)=>slot===1?letters(grade).subarray(0,w*h*3):new Uint8Array(w*h*3),
      {events,objects:[]});
    assert.deepEqual(events.map(e=>e.name),[grade]);
  }
  console.log('PASS centre combo changes ignored, centre judgement words retained');
}
for(const mode of ['direct','auto']){
  startField(mode,[touch('C'),touch('A7'),tap('outer',1,'7')],dark);
  for(const t of [.93,1,1.06,1.12,1.17])step(t);
  sandbox.image=flashScreen;
  step(1.24);step(1.273);
  sandbox.image=dark;
  step(1.31);step(1.47);
  assert.deepEqual(chart.notes.map(n=>n.judgement),['GOOD','GREAT',undefined],mode+' delayed TOUCH');
}
{
  const first=touch('E1'),next={...first,time:1.24};
  assert.equal(vision.resolveObservation([first],1.31,'E1',.97,'MISS').match,first);
  assert.equal(vision.resolveObservation([first],1.34,'E1',.97,'GREAT').match,null);
  assert.equal(vision.resolveObservation([first,next],1.24,'E1',.97,'GREAT').match,null);
  assert.equal(vision.resolveObservation([first],1.24,'',.97,'GREAT').match,null);
  assert.equal(vision.resolveObservation([touch('E1',true)],1.24,'E1',.97,'GREAT').match,null);
}
console.log('PASS delayed TOUCH, split centre, same-zone ambiguity and independent HOLD tail');
for(const automatic of [true,false]){
  startField('direct',[touch('C2'),touch('A7'),tap('physical',1,'7')],dark);
  sandbox.screenPatch={kind:'反馈颜色',points:touchGrid.get('C2').points,key:'C2'};
  sandbox.buttonPatch={kind:'反馈颜色',points:touchGrid.get('A7').points,key:'7'};
  run('templates.push(screenPatch,buttonPatch)');
  el('autoField').checked=automatic;
  assert.ok(run('hasGrades()'));
  assert.ok(!run('enabledColor(buttonPatch)'));
  if(automatic)assert.equal(run('fieldMonitor.scan(image,.84,0).regions.map(r=>r.key).join()'),'A7');
  flashFrames(dark,flashScreen);
  assert.deepEqual(chart.notes.map(n=>n.judgement),['GOOD',automatic?'GREAT':undefined,undefined]);
  assert.equal(run('pendingCount'),0);
  el('autoField').checked=true;
}
console.log('PASS direct manual touch template, per-zone override, automatic detection off and physical lamp suppression');
{
  // Sample every physical sensor independently of the source video aspect
  // ratio and test the combined C alias separately from C1 and C2.
  const grid=field.sensors(field.directGrid(dark,null,[.1,.1,.9,.9]),12);
  sandbox.bounds=[.1,.1,.9,.9];
  run('fieldMonitor.setBounds(bounds)');
  el('fieldRotation').value=12;
  for(const prefix of ['A','B','D','E','C','centre']){
    const keys=prefix==='centre'?['C']:[...grid.keys()].filter(k=>k.startsWith(prefix) && k!=='C');
    const frame={...dark,data:dark.data.slice()};
    for(const key of keys){
      const {center}=grid.get(key);
      for(let j=-15;j<=15;j++)for(let i=-15;i<=15;i++){
        const x=Math.round(center.x*540)+i,y=Math.round(center.y*540)+j;
        frame.data.set([62,216,93],4*(540*y+x));
      }
    }
    startField('direct',keys.map(k=>touch(k)),dark);
    flashFrames(dark,frame);
    assert.deepEqual(chart.notes.map(n=>n.judgement),keys.map(()=>'GOOD'),keys.join(' '));
  }
}
console.log('PASS 34 sensors and merged C, rotated calibration and fixed capture bounds');
