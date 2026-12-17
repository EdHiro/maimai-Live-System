'use strict';
const assert=require('node:assert/strict');
const field=require('../playfield'),contacts=require('../contacts');
const image={width:400,height:400,data:new Uint8ClampedArray(400*400*4)};
const ring={...field.directGrid(image),direct:false,xx:156,yy:156};
const zones=field.sensors(ring);
const box=(l,t,r,b)=>[{x:l,y:t},{x:r,y:t},{x:r,y:b},{x:l,y:b}];
const meter=box(.39,.46,.61,.54);
function paint(x,y,w,h,rgb){
  for(let j=y;j<y+h;j++)for(let i=x;i<x+w;i++)image.data.set(rgb,4*(j*400+i));
}
function hand(s=1){
  const points=[{x:.54,y:.77}];
  for(let i=0;i<5;i++)for(let j=0;j<4;j++)
    points.push({x:.54+(i-2)*.036*s,y:.65-.05*j});
  return points;
}
for(const z of zones.values())if(z.polygon.length)assert.equal(contacts.zoneAt(z.center,zones),z.key);
for(const [rgb,tag] of [[[182,124,89],'手部'],[[208,210,220],'手套'],[[32,32,33],'手套']]){
  const tracking=contacts.tracker();
  paint(0,0,400,400,[12,95,154]);
  tracking.update(image,ring,zones,0,null);
  paint(167,188,98,125,rgb);
  function frame(t,points,stamp=t){
    return tracking.update(image,ring,zones,t,{time:stamp,hands:points?[points]:[]});
  }
  const first=frame(.04,hand());
  assert.ok(first.types.has(tag));
  assert.ok(first.covered(meter,.1));
  assert.ok(!first.covered(zones.get('A1').points));
  assert.equal(first.touches.size,0);
  assert.equal(frame(.06,hand(),.04).touches.size,0,'repeated pose');
  assert.equal(frame(.08,hand()).touches.get('C'),'finger');
  const resized=frame(.12,hand(1.4));
  assert.equal(resized.diagnostics.hands,1,'palm scale change keeps hand tracking alive');
  frame(.16,hand());frame(.20,hand());
  assert.equal(frame(.28,null).touches.size,0,'withdrawal');
  assert.equal(frame(.50,hand(),.18).touches.size,0,'stale worker result');
}
// Reordering the two hands and changing projected palm scale should preserve both identities.
const pair=contacts.tracker();
const left=hand().map(p=>({...p,x:1-p.x-.08}));
const right=scale=>hand(scale).map(p=>({...p,x:p.x+.21}));
const both=(time,...hands)=>pair.update(image,ring,zones,time,{time,hands}).touches;
both(0,left,right(1));
assert.ok(both(.04,right(1),left).has('E3'));
const remaining=both(.08,left,right(1.4));
assert.ok(remaining.has('C') && remaining.has('E3'),'scale change alone is not proof of a lift');
// One open finger, all others curled back. Keep the same palm identity
// while the fingers exchange places or the tip moves between sensors.
function point(x=.54,z=0,end=12,scale=1){
  const points=hand(scale).map(p=>({...p,z:0}));
  for(const tip of [4,8,12,16,20]){
    if(tip!==end)points[tip].y=.69;
    else points[tip]={x,y:.5,z};
  }
  return points;
}
const digits=contacts.tracker();
const touch=(time,h,grid=zones)=>[...digits.update(image,ring,zones,time,
  {time,hands:h?[h]:[],zones:grid}).touches.keys()];
assert.deepEqual(touch(0,point()),[]);
assert.deepEqual(touch(.04,point(.54,0,8)),[],'different finger does not finish a press');
assert.deepEqual(touch(.08,point(.54,0,8)),['C']);
assert.deepEqual(touch(.12,point(.54,0,0)),[],'curled tips release immediately');
assert.deepEqual(touch(.16,point(.51)),[]);
assert.deepEqual(touch(.20,point(.51)),['C']);
assert.deepEqual(touch(.24,point(.50)),['C'],'centre seam');
assert.deepEqual(touch(.28,point(.494)),['C']);
assert.deepEqual(touch(.32,point(.46)),['C'],'C is always one contact');
assert.deepEqual(touch(.36,null),['C'],'one dropped pose');
assert.deepEqual(touch(.40,point(.46)),['C']);
assert.deepEqual(touch(.44,point(.46,-.04)),['C'],'one relative-depth spike is held as a release candidate');
assert.deepEqual(touch(.48,point(.46,-.03)),[],'two consecutive lift observations release the hold');
assert.deepEqual(touch(.52,point(.46)),['C'],'fast return to the surface');
assert.deepEqual(touch(.56,point(.46)),['C']);
assert.deepEqual(touch(.60,null),['C']);
assert.deepEqual(touch(.64,null),[],'sustained disappearance');
// Close camera / wide projected palms used to be rejected above 24 playfield
// pixels, even though their fingertip landmarks were valid.
digits.reset();
touch(0,point(.54,0,8,2.8));
assert.deepEqual(touch(.04,point(.54,0,8,2.8)),['C'],'large projected palm still tracks fingertips');
// A moderately flexed finger can still contact with its pad. The old logic
// discarded every bent finger before checking its sensor location.
digits.reset();
const bent=point(.54,0,8);
bent[6]={x:.46,y:.60,z:0};bent[7]={x:.61,y:.57,z:0};
touch(0,bent);
assert.deepEqual(touch(.04,bent),['C'],'bent finger pad remains a contact candidate');
// A more tightly flexed finger is still eligible when the distal pad is
// stably inside the sensor; extension is a cue, not a hard hand filter.
digits.reset();
const curled=point(.54,0,8);
curled[6]={x:.45,y:.60};curled[7]={x:.62,y:.54};
assert.deepEqual(touch(0,curled),[],'curled pad begins as a candidate');
assert.deepEqual(touch(.04,curled),['C'],'stable curled pad can confirm contact');
// A confirmed hold survives one marginal zone miss, then releases if the
// fingertip remains outside on the next pose.
digits.reset();
touch(0,point());
assert.deepEqual(touch(.04,point()),['C']);
const gapZones=new Map([
  ['C1',{key:'C1',polygon:box(.50,.42,.58,.58),points:[],center:{x:.54,y:.50}}],
  ['C2',{key:'C2',polygon:box(.42,.42,.50,.58),points:[],center:{x:.46,y:.50}}]
]);
const gapTracker=contacts.tracker();
const gapTouch=(time,h)=>[...gapTracker.update(image,ring,gapZones,time,
  {time,hands:h?[h]:[]}).touches.keys()];
gapTouch(0,point());
assert.deepEqual(gapTouch(.04,point()),['C']);
const outside=point();outside[10].y=.61;outside[11].y=.61;outside[12].y=.61;
assert.deepEqual(gapTouch(.08,outside),['C'],'single zone miss does not flicker a held touch');
assert.deepEqual(gapTouch(.12,outside),[],'repeated zone miss releases the touch');
// A broad palm/hand mask can contribute a chart-gated touch estimate when it
// covers a sensor for consecutive poses, without treating a single frame as
// physical contact.
const palmTracker=contacts.tracker();
const broad=hand().map(p=>({...p,y:p.y-.20}));
const duePalm=[{type:'TOUCH',key:'C',time:.04}];
const palmFirst=palmTracker.update(image,ring,zones,0,{time:0,hands:[broad]},duePalm,0);
assert.ok(palmFirst.regionCandidates.some(c=>c.key==='C' && c.ratio>.5));
assert.notEqual(palmFirst.touches.get('C'),'palm','one pose is only a candidate');
const palmSecond=palmTracker.update(image,ring,zones,.04,{time:.04,hands:[broad]},duePalm,.04);
assert.equal(palmSecond.touches.get('C'),'palm','stable broad coverage can confirm a chart-aligned palm touch');
const delayedPose=contacts.tracker().update(image,ring,zones,.20,
  {time:0,hands:[point()],inferenceMs:180});
assert.equal(delayedPose.diagnostics.poseValid,true,'bounded slow-CPU pose age is retained');
// A 300ms inference interval must not erase the previous hand identity and
// finger state. The main loop still updates between model results.
const slowTracker=contacts.tracker();
const slowHand=point();
slowTracker.update(image,ring,zones,0,{time:0,hands:[slowHand],inferenceMs:260});
for(const t of [.10,.20,.28])
  slowTracker.update(image,ring,zones,t,{time:0,hands:[slowHand],inferenceMs:260});
const slowResult=slowTracker.update(image,ring,zones,.30,
  {time:.30,hands:[slowHand],inferenceMs:260});
assert.equal(slowResult.touches.get('C'),'finger','hand identity survives a 300ms model interval');
// A slow inference cadence can produce a valid empty pose after a hand was
// tracked. Keep a confirmed contact for one measured model interval, not just
// the old fixed 65ms bridge, then expire it instead of holding forever.
const sparseTracker=contacts.tracker();
sparseTracker.update(image,ring,zones,0,{time:0,hands:[slowHand],inferenceMs:260,resultIntervalMs:300});
sparseTracker.update(image,ring,zones,.04,{time:.04,hands:[slowHand],inferenceMs:260,resultIntervalMs:300});
for(const t of [.10,.18,.26])
  sparseTracker.update(image,ring,zones,t,{time:.04,hands:[slowHand],inferenceMs:260,resultIntervalMs:300});
const sparseMiss=sparseTracker.update(image,ring,zones,.34,
  {time:.34,hands:[],inferenceMs:260,resultIntervalMs:300});
assert.equal(sparseMiss.touches.get('C'),'finger','slow model cadence bridges one missing hand result');
const sparseExpired=sparseTracker.update(image,ring,zones,.39,
  {time:.34,hands:[],inferenceMs:260,resultIntervalMs:300});
assert.equal(sparseExpired.touches.size,0,'bridged contact expires after the bounded hold window');
const delayed=field.sensors({...ring,x:116});
touch(.68,point(),delayed);
assert.deepEqual(touch(.72,point(),delayed),['E3'],'use grid from the captured POV frame');
digits.reset();
touch(0,point(.51));
assert.deepEqual(touch(.04,point(.58)),[],'fast flyover within a single zone');
touch(.08,point(.54,-.08));
assert.deepEqual(touch(.12,point(.54,-.08)),[],'raised tip cannot start a new press');
digits.reset();
const two=point(.75);
two[8]={x:.54,y:.5,z:0};
touch(0,two);
assert.deepEqual(touch(.04,two).sort(),['C','E3']);
two[8].z=-.045;
assert.deepEqual(touch(.08,two).sort(),['C','E3'],'one noisy lift frame does not release either contact');
assert.deepEqual(touch(.12,two),['E3'],'confirmed lift releases only the affected finger');
digits.reset();
touch(0,point());
touch(.04,null);
assert.deepEqual(touch(.08,point()),[],'loss of an unconfirmed pose cancels the press');
assert.deepEqual(touch(.12,point()),['C']);
digits.reset();
touch(0,point(.79));
assert.deepEqual(touch(.04,point(.80)),['E3']);
assert.deepEqual(touch(.08,point(.81)),['E3'],'sensor gap');
assert.deepEqual(touch(.12,point(.82)),['E3'],'edge jitter');
assert.deepEqual(touch(.16,point(.85)),['D3'],'slide switches without leaving stale E3');
digits.reset();
// Adjacent judgement-region jitter: hold the previous zone for one frame,
// then accept a stable new zone on the second consecutive pose.
const debounceBox=(l,t,r,b)=>[{x:l,y:t},{x:r,y:t},{x:r,y:b},{x:l,y:b}];
const debounceZones=new Map([
  ['Z1',{key:'Z1',polygon:debounceBox(.40,.40,.55,.60),points:[],center:{x:.475,y:.5}}],
  ['Z2',{key:'Z2',polygon:debounceBox(.55,.40,.70,.60),points:[],center:{x:.625,y:.5}}]
]);
const debounceTracker=contacts.tracker();
function debounceAt(time,x){
  const h=point(x,0,12);
  return debounceTracker.update(image,ring,debounceZones,time,{time,hands:[h],zones:debounceZones});
}
assert.equal(debounceAt(0,.54).candidates.find(c=>c.finger==='中指').key,'Z1');
const jitter=debounceAt(.04,.575).candidates.find(c=>c.finger==='中指');
assert.equal(jitter.key,'Z1','first boundary crossing retains the previous region');
assert.equal(jitter.reason,'判定区域切换去抖');
const stableSwitch=debounceAt(.08,.575);
assert.equal(stableSwitch.candidates.find(c=>c.finger==='中指').key,'Z2');
assert.equal(stableSwitch.touches.get('Z2'),'finger','stable new region confirms after debounce');
digits.reset();
const shift=(points,dx)=>points.map(p=>({...p,x:p.x+dx}));
touch(0,point(.46));
assert.deepEqual(touch(.02,shift(point(.46),.10)),['C'],'moving single-finger tap');
assert.deepEqual(touch(.04,shift(point(.46),.29)),['E3'],'moving fingertip transfers on the first frame');
assert.deepEqual(touch(.06,shift(point(.46,-.06),.29)),[],'fast lift');
digits.reset();
touch(0,hand());
assert.deepEqual(touch(.02,shift(hand(),.10)),[],'broad low-depth flyover');
digits.reset();
touch(0,point(.52,-.025));
assert.deepEqual(touch(.02,point(.56,.001)),['C'],'depth strike under one frame of motion');
const due=[{type:'TOUCH',key:'C',time:1}];
digits.reset();
const tap=(time,h,notes)=>digits.update(image,ring,zones,time,
  h ? {time,hands:[h]} : null,notes).touches;
assert.equal(tap(1,point(),due).get('C'),'finger','one-frame chart-aligned point');
assert.equal(tap(1.02,point(.54,-.07),due).size,0,'aligned chart cannot override lift');
digits.reset();
assert.equal(tap(1,point(.75),due).size,0,'unrelated target');
for(const color of [[216,208,211],[184,120,84],[34,33,32]]){
  digits.reset();
  paint(0,0,400,400,[12,95,154]);
  assert.equal(tap(.96,null,due).size,0,'chart alone does not create contact');
  paint(177,232,46,85,color);
  paint(194,198,12,42,color);
  assert.equal(tap(1,null,due).get('C'),'finger','moving tip and palm with no pose');
  assert.equal(tap(1.075,null,due).size,0,'static silhouette expires');
  digits.reset();
  paint(0,0,400,400,[12,95,154]);
  tap(.96,null,due);
  paint(171,190,58,210,color);
  assert.equal(tap(1,null,due).size,0,'broad arm over due sensor');
}
const tracking=contacts.tracker();
paint(0,0,400,400,[12,95,154]);
tracking.update(image,ring,zones,0,null);
paint(180,182,40,218,[189,140,100]);
const arm=tracking.update(image,ring,zones,.05,null);
assert.ok(arm.types.has('前臂遮挡') && arm.covered(meter,.1));
assert.equal(arm.touches.size,0,'arm is not a tap');
tracking.reset();
assert.ok(arm.covered(meter,.1),'ring loss preserves current mask through OCR');
paint(0,0,400,400,[12,95,154]);
assert.ok(!tracking.update(image,ring,zones,.08,null).covered(meter,.1),'new frame clears mask');
const direct={...ring,direct:true};
const sensor=zones.get('B1');
sensor.context=new Uint8Array(3072);
function pulse(time){
  const state=tracking.update(image,direct,zones,time,null);
  state.feedback([sensor],[]);
  assert.equal(state.covered(meter),false);
  return state.touches;
}
pulse(.1);
for(let y=9;y<23;y++)for(let x=9;x<23;x++)sensor.context.set([255,213,30],3*(32*y+x));
assert.equal(pulse(.14).size,0);
assert.equal(pulse(.18).get('B1'),'feedback');
assert.equal(pulse(.31).size,0,'persistent colour fades');
const center=zones.get('C');
center.splitCenter=true;
center.context=new Uint8Array(3072);
function feedback(time,events=[]){
  const state=tracking.update(image,direct,zones,time,null);
  state.feedback([center],events);
  return [...state.touches.keys()];
}
function side(x0,rgb){
  center.context.fill(0);
  for(let y=10;y<22;y++)for(let x=x0;x<x0+9;x++)center.context.set(rgb,3*(32*y+x));
}
feedback(.4);
side(22,[255,213,30]);
assert.deepEqual(feedback(.44),[]);
assert.deepEqual(feedback(.48),['C'],'right half lights full C');
side(1,[255,213,30]);
assert.deepEqual(feedback(.54),['C'],'left half of same flash');
assert.deepEqual(feedback(.62),[],'swapping sides does not retrigger C');
center.context.fill(0);
feedback(.74);
side(1,[240,99,150]);
center.flash={sent:true,index:1,onset:.76,last:.78};
assert.deepEqual(feedback(.78),['C'],'pink left half');
assert.equal(center.key,'C');
center.context.fill(0);
const word={key:'B1',name:'GREAT',center:sensor.center};
assert.deepEqual(feedback(.92,[word,word]),[],'same-frame duplicates');
assert.deepEqual(feedback(.96),[],'one frame of text');
assert.deepEqual(feedback(1,[word]),[]);
assert.deepEqual(feedback(1.04,[word]),['B1']);
assert.deepEqual(feedback(1.16),[]);
// Worker coordinates are relative to the cropped square; z follows x.
let worker;
global.Worker=class {
  constructor(){worker=this;}
  postMessage(frame){this.frame=frame;}
};
const stream=contacts.stream();
const zoom={...ring,xx:100,yy:100};
stream.sample(image,zoom,0,zones);
worker.onmessage({data:{ready:true}});
stream.sample(image,zoom,.033,zones);
const reply=()=>{
  const {time,id}=worker.frame;
  worker.onmessage({data:{time,id,hands:[point(.54,-.04)]}});
};
reply();
const sample=stream.sample(image,zoom,.066,delayed);
assert.equal(sample.zones,zones);
assert.equal(sample.hands[0][12].z,-.04*286/400);
assert.equal(worker.frame.time,.033,'one inference remains in flight');
reply();
assert.equal(worker.frame.time,.066,'latest 30 fps frame replaces stale pending work');
reply();
stream.sample(image,zoom,.083,zones);
assert.equal(worker.frame.time,.083,'sample adjacent 60 fps frame when idle');
stream.reset();reply();
assert.equal(stream.sample(image,zoom,.099,zones),null,'discard pending pose after seek');
// Full-HD crops are downsampled before worker transfer while landmark mapping
// still uses the original crop bounds.
const largeStream=contacts.stream();
const largeImage={width:1920,height:1080,data:new Uint8ClampedArray(1920*1080*4)};
const largeRing={x:960,y:540,xx:400,yy:400,direct:false};
largeStream.sample(largeImage,largeRing,0,zones);
worker.onmessage({data:{ready:true}});
largeStream.sample(largeImage,largeRing,.033,zones);
assert.equal(worker.frame.width,448,'worker crop width is capped for lower latency');
assert.ok(worker.frame.height<=448,'worker crop height is capped');
const largeFrame=worker.frame;
worker.onmessage({data:{time:largeFrame.time,id:largeFrame.id,hands:[point()],handedness:['Right'],inferenceMs:180}});
const largePose=largeStream.sample(largeImage,largeRing,.066,zones);
assert.equal(largePose.handedness[0],'Right');
assert.equal(largePose.inferenceMs,180);
// First-person portrait footage places fingertips near both horizontal
// edges. The POV crop must include the full 640px width rather than clipping
// the hands at the old 1.43-radius crop boundary.
const povStream=contacts.stream();
const povImage={width:640,height:1280,data:new Uint8ClampedArray(640*1280*4)};
const povRing={x:320,y:600,xx:175,yy:175,direct:false,pov:true};
povStream.sample(povImage,povRing,0,zones);
worker.onmessage({data:{ready:true,delegate:'GPU'}});
povStream.sample(povImage,povRing,.033,zones);
const povFrame=worker.frame;
assert.ok(povFrame.width>=500 && povFrame.height>=500,'POV crop retains useful model resolution');
worker.onmessage({data:{time:povFrame.time,id:povFrame.id,hands:[],inferenceMs:30}});
const povMetrics=povStream.metrics();
assert.equal(povMetrics.sourceCropWidth,640,'POV crop spans the full portrait video width');
assert.ok(povMetrics.sourceCropHeight>=630,'POV crop includes the outer hand-entry area');
const povCpuStream=contacts.stream();
povCpuStream.sample(povImage,povRing,0,zones);
worker.onmessage({data:{ready:true,delegate:'CPU'}});
povCpuStream.sample(povImage,povRing,.033,zones);
assert.equal(worker.frame.width,448,'CPU POV path keeps the lower-latency model input size');
assert.equal(worker.frame.height,448,'CPU POV path preserves the bounded input size');
// Green gloves, red/magenta sleeves and desaturated grey gloves must contribute
// to the moving forearm occlusion mask instead of being classified as unknown.
function coloredOcclusion(rgb){
  const im={width:640,height:1280,data:new Uint8ClampedArray(640*1280*4)};
  for(let i=0;i<im.data.length;i+=4){im.data[i]=12;im.data[i+1]=12;im.data[i+2]=12;im.data[i+3]=255;}
  const tracker=contacts.tracker();
  tracker.update(im,povRing,field.sensors(povRing),0,null);
  for(let y=580;y<630;y++)for(let x=0;x<150;x++)
    im.data.set([rgb[0],rgb[1],rgb[2],255],4*(y*640+x));
  return tracker.update(im,povRing,field.sensors(povRing),.033,null);
}
const greenGlove=coloredOcclusion([65,95,48]);
assert.ok(greenGlove.types.has('前臂遮挡'),'green glove silhouette is included in occlusion mask');
assert.ok(greenGlove.types.has('彩色手套/袖口遮挡'),'chromatic glove diagnostic is exposed');
const greyGlove=coloredOcclusion([125,134,127]);
assert.ok(greyGlove.types.has('前臂遮挡'),'desaturated glove silhouette is included in occlusion mask');
// Motion prediction keeps the overlay closer to the current frame while the
// next asynchronous model result is being calculated. Event timestamps remain
// anchored to the original capture timestamp.
const predictStream=contacts.stream();
predictStream.sample(image,zoom,0,zones);
worker.onmessage({data:{ready:true,delegate:'CPU'}});
const shifted=dx=>point().map(p=>({...p,x:p.x+dx}));
predictStream.sample(image,zoom,.10,zones);
let firstFrame=worker.frame;
worker.onmessage({data:{time:firstFrame.time,id:firstFrame.id,hands:[shifted(.45)]}});
predictStream.sample(image,zoom,.20,zones);
let secondFrame=worker.frame;
worker.onmessage({data:{time:secondFrame.time,id:secondFrame.id,hands:[shifted(.55)]}});
const predicted=predictStream.sample(image,zoom,.26,zones);
assert.ok(predicted.predictedMs>=50 && predicted.predictedMs<=120);
const mappedCurrentX=.1425+shifted(.55)[12].x*.715;
assert.ok(predicted.hands[0][12].x>mappedCurrentX,'predicted landmark advances toward current video time');
assert.equal(predicted.time,.10,'prediction does not rewrite source event time');
// Adaptive landmark smoothing damps small jitter while retaining fast movement.
const smoothStream=contacts.stream();
smoothStream.sample(image,zoom,0,zones);
worker.onmessage({data:{ready:true,delegate:'CPU'}});
const shiftHand=dx=>point().map(p=>({...p,x:p.x+dx}));
smoothStream.sample(image,zoom,.10,zones);
let smoothFrame=worker.frame;
worker.onmessage({data:{time:smoothFrame.time,id:smoothFrame.id,hands:[shiftHand(.50)],handedness:['Right']}});
smoothStream.sample(image,zoom,.20,zones);
smoothFrame=worker.frame;
worker.onmessage({data:{time:smoothFrame.time,id:smoothFrame.id,hands:[shiftHand(.52)],handedness:['Right']}});
smoothFrame=worker.frame;
worker.onmessage({data:{time:smoothFrame.time,id:smoothFrame.id,hands:[shiftHand(.54)],handedness:['Right']}});
const smoothPose=smoothStream.sample(image,zoom,.201,zones);
const rawSecondX=.1425+shiftHand(.54)[12].x*.715;
assert.ok(smoothPose.hands[0][12].x<rawSecondX,'causal smoothing damps low-frequency landmark jitter');
assert.ok(smoothPose.hands[0][12].x>.1425+shiftHand(.52)[12].x*.715,'smoothing still follows movement');
// Prediction must never generate a new touch in an unmeasured zone.
assert.ok(predicted.measuredHands?.length,'raw model landmarks retained independently');
assert.equal(predicted.measuredHands[0][12].x,mappedCurrentX);
const measuredTracker=contacts.tracker();
const raw=point(.54),future=shift(raw,.21);
const capturePose=t=>({time:t,hands:[future],measuredHands:[raw],predictedMs:100,captureRing:ring,zones});
measuredTracker.update(image,ring,zones,0,capturePose(0));
const observation=measuredTracker.update(image,ring,zones,.04,capturePose(.04));
assert.equal(observation.touches.get('C'),'finger');
assert.equal(observation.touches.has('E3'),false,'predicted crossing cannot generate a touch');
const observed=observation.candidates.find(c=>c.finger==='中指');
assert.equal(observed.measuredPoint.x,raw[12].x);
assert.equal(observed.point.x,future[12].x);
// Re-render the same source time: do not enqueue a duplicate inference.
const duplicate=contacts.stream();
duplicate.sample(image,zoom,0,zones);worker.onmessage({data:{ready:true}});
const sent=worker.frame;duplicate.sample(image,zoom,0,zones);
worker.onmessage({data:{time:sent.time,id:sent.id,hands:[]}});
assert.equal(worker.frame,sent,'identical source timestamps are not enqueued');
delete global.Worker;
console.log('PASS hand motion, short finger taps, partial silhouettes, occlusion, moving camera, unified C, release hysteresis and adaptive smoothing');
