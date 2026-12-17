const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const vision=require('./recognition');

// Same call path as decoded-frame callbacks, with controlled video pixels and times.
const image={width:64,height:32,data:new Uint8ClampedArray(64*32*4)};
for(let i=0;i<image.data.length;i+=4) image.data.fill((i/4%7)*40,i,i+3);
const corners=[{x:.1,y:.12},{x:.85,y:.05},{x:.92,y:.84},{x:.18,y:.95}];
const sample=vision.samplePatch(image,corners);
assert.equal(vision.appearance(sample,sample),1);
assert.throws(()=>vision.samplePatch(image,corners.toReversed()));
const nodes=new Map();
function element(){
  return {style:{},children:[],append(...items){this.children.push(...items)},prepend(e){e.parent=this;this.children.unshift(e);},
    remove(){if(this.parent)this.parent.children=this.parent.children.filter(child=>child!==this);},replaceChildren(...items){this.children=items;},
    getContext:()=>({
      drawImage(_,x,y){this.left=-x;this.top=-y;},
      getImageData(x,y,width,height){
        const data=new Uint8ClampedArray(width*height*4);
        for(let row=0;row<height;row++){
          const start=4*((row+y+this.top)*image.width+x+this.left);
          data.set(image.data.subarray(start,start+4*width),row*width*4);
        }
        return {width,height,data};
      }
    })};
}
const el=id=>{if(!nodes.has(id))nodes.set(id,element());return nodes.get(id);};
const chart={title:'fixture',notes:[{id:'a',type:'TAP',time:1},{id:'b',type:'TAP',time:2},{id:'c',type:'TAP',time:2}]};
el('displayLag').value=0;
const sandbox=vm.createContext({...vision,...require('./center'),...require('./achievement'),...require('./reader'),chart,el,counting:false,hasBeatLock:()=>false,gradeNames:['GREAT'],source:'fixture.mp4',offset:()=>0,refreshChart(){},
  stamp:String,video:{videoWidth:64,videoHeight:32,requestVideoFrameCallback(){},addEventListener(){}},document:{createElement:element}});
vm.runInContext(fs.readFileSync(__dirname+'/vision.js','utf8'),sandbox);
const run=s=>vm.runInContext(s,sandbox);
sandbox.template={kind:'GREAT',points:corners,pixels:sample,key:''};
run('templates.push(template);resetSession();calibrated=true;enabled=true;analyze(1);analyze(1.03);analyze(1.06)');
assert.equal(run('matchRegion(frameImage(false,true),template)'),1);
assert.ok(run('frameImage(false,true).data.length')<image.data.length);
assert.equal(chart.notes[0].judgement,'GREAT'); assert.equal(chart.notes[0].videoTime,1);
assert.equal(run('automatic.size'),1);assert.equal(run('pendingCount'),0);
const original=image.data.slice();
image.data.fill(0);run('analyze(1.5);analyze(1.55)');
image.data.set(original);run('analyze(2);analyze(2.03)');
assert.equal(run('pendingCount'),1);assert.equal(chart.notes[1].judgement,undefined);
assert.equal(vision.resolveObservation([{key:'3',time:1,duration:1}],2,'3',.95).match.key,'3');
run('clearAutomatic()');assert.equal(chart.notes[0].judgement,undefined);
console.log('PASS perspective sampling, multi-frame debounce, commit, ambiguous chord, hold end, round reset');

// Feed separate decoder frames for the grade and its early/late badge. Exercise
// automatic mode via the normal video callback, without pressing the manual arm button.
const {achievementTimeline}=require('./achievement');
const left=corners.map(p=>({...p,x:p.x/2}));
const right=corners.map(p=>({...p,x:.5+p.x/2}));
function paint(grade,direction){
  for(let y=0;y<32;y++)for(let x=0;x<64;x++){
    const k=(y*64+x)*4, value=x<32?grade:direction;
    image.data.fill(value?original[k]:0,k,k+3);
  }
}
sandbox.video.readyState=4;
sandbox.musicSync={on:true,locked:false};
let currentScore;
sandbox.refreshChart=()=>{currentScore=achievementTimeline(chart.notes,chart.notes.filter(n=>n.judgement)).at(-1);};
for(const timing of ['FAST','LATE']){
  paint(true,true);
  sandbox.gradeTemplate={kind:'GREAT',points:left,pixels:vision.samplePatch(image,left),key:''};
  sandbox.dirTemplate={kind:timing,points:right,pixels:vision.samplePatch(image,right),key:''};
  run('templates.splice(0,templates.length,gradeTemplate,dirTemplate);resetSession();enabled=false;autoPaused=false;');
  const frame=t=>run('tick(0,{mediaTime:'+t+'})');
  sandbox.musicSync.locked=false;frame(.9);frame(.94);
  assert.equal(chart.notes[0].judgement,undefined);
  sandbox.musicSync.locked=true;
  paint(true,false);frame(1);frame(1.025);
  paint(true,true);frame(1.05);frame(1.075);
  frame(1.20);
  assert.equal(chart.notes[0].timing,timing);
  assert.equal(chart.notes[0].judgementTime,1);
  assert.deepEqual(currentScore,{earned:'26.6666%',ceiling:'93.3333%'});
  paint(false,false);frame(1.85);frame(1.9);
  chart.notes[1].key='2';chart.notes[2].key='3';
  sandbox.gradeTemplate.key='2';sandbox.dirTemplate.key='2';
  paint(true,false);frame(2);frame(2.025);
  sandbox.musicSync.locked=false;frame(2.05);frame(2.21);
  assert.equal(chart.notes[1].judgement,undefined);
  assert.deepEqual(currentScore,{earned:'26.6666%',ceiling:'93.3333%'});
  run('clearAutomatic()');
}
console.log('PASS audio-lock activation, delayed FAST/LATE, live achievement and lock-loss cancellation');

// Two independent feedback regions and a separate lettering patch.
const gold=[255,202,47],pink=[255,114,184],green=[62,216,93],black=[0,0,0];
function colorFrame(t,first=black,second=black,letters=false){
  for(let y=0;y<32;y++)for(let x=0;x<64;x++){
    const k=(y*64+x)*4;
    if(x>=32 && letters)image.data.set(original.subarray(k,k+3),k);
    else image.data.set(x<32?first:second,k);
  }
  run('tick(0,{mediaTime:'+t+'})');
}
const colorRegion=(key,points)=>({kind:'反馈颜色',key,points,pixels:sample});
sandbox.region=colorRegion('1',left);
sandbox.otherRegion=colorRegion('2',right);
sandbox.dirTemplate.key='1';
sandbox.musicSync.locked=true;
function setupColors(notes,regions='region'){
  chart.notes=notes;
  run('templates.splice(0,templates.length,'+regions+');resetSession();enabled=false;autoPaused=false;clearAutomatic()');
}
const tap=(id,time,key='1')=>({id,time,key,type:'TAP'});
const brk={...tap('gold',1),brk:true};
let goldReads=0;
sandbox.gradeNames.push('PERFECT','CRITICAL PERFECT');
for(const kind of ['PERFECT','CRITICAL PERFECT']){
  sandbox.onlyGold={kind,points:corners,key:'1',get pixels(){goldReads++;return sample;}};
  setupColors([tap('ordinary',1)],'onlyGold');
  sandbox.onlyGold.frames=7;sandbox.onlyGold.active=true;
  colorFrame(.96);colorFrame(1,gold);colorFrame(1.03,gold);
  assert.equal(sandbox.onlyGold.frames,0);
  assert.equal(sandbox.onlyGold.active,false);
  assert.equal(goldReads,0,'ordinary note should bypass manual gold templates');
}
setupColors([brk],'onlyGold');
colorFrame(1,gold);
assert.ok(goldReads>0,'BREAK still samples the gold template');
setupColors([tap('ordinary',1)]);
colorFrame(.96);colorFrame(1,gold);colorFrame(1.03,gold);
assert.equal(run('gradeQueue.length+pendingCount'),0);
assert.ok(sandbox.region.flash.activity>=1,'lamp activity still rules out silence');
setupColors([brk]);
for(const t of [.84,.88,.92,.96,1,1.04,1.08,1.12,1.16,1.20,1.24])colorFrame(t,gold);
assert.equal(brk.judgement,undefined,'constant gold background');
setupColors([brk]);
colorFrame(.9);colorFrame(1,gold);colorFrame(1.03);colorFrame(1.07);colorFrame(1.11);colorFrame(1.21);
assert.equal(brk.judgement,undefined,'single frame flash');
setupColors([brk]);
colorFrame(.96);colorFrame(1,gold);colorFrame(1.03,gold);colorFrame(1.08);colorFrame(1.14);colorFrame(1.21);
assert.equal(brk.judgement,'CP/P');
assert.equal(currentScore.earned,'100.5000–101.0000%');
assert.equal(achievementTimeline([tap('n',1)],[{...tap('n',1),judgement:'CP/P'}]).at(-1).earned,'100.0000%');
for(const [rgb,expected] of [[gold,'PERFECT'],[pink,'GREAT'],[green,'GOOD']]){
  for(const timing of ['FAST','LATE']){
    sandbox.dirTemplate.kind=timing;
    setupColors([brk],'region,dirTemplate');
    colorFrame(.95);colorFrame(1,rgb);colorFrame(1.025,rgb);
    colorFrame(1.05,rgb,black,true);colorFrame(1.075,rgb,black,true);
    colorFrame(1.12);colorFrame(1.2);
    assert.equal(brk.judgement,expected);
    assert.equal(brk.timing,timing);
    if(rgb===gold)assert.equal(currentScore.earned,'100.5000–100.7500%');
  }
}
const chord=[tap('pink',1),tap('green',1,'2'),tap('silent',1.6),tap('gap',2.4)];
setupColors(chord,'region,otherRegion');
const pendingBefore=el('pendingEvents').children.length;
for(let i=0;i<=32;i++){
  const t=.8+i*.04,lit=t>=1 && t<1.12;
  colorFrame(t,lit?pink:black,lit?green:black);
}
assert.equal(chord[0].judgement,'GREAT');assert.equal(chord[1].judgement,'GOOD');
assert.equal(chord[2].judgement,undefined);
assert.equal(el('pendingEvents').children.length,pendingBefore+1);
const suspect=el('pendingEvents').children[0];
assert.match(suspect.children[0],/疑似 MISS/);
colorFrame(2.23);colorFrame(2.28);colorFrame(2.55);colorFrame(2.6);colorFrame(2.69);colorFrame(2.78);
assert.equal(el('pendingEvents').children.length,pendingBefore+1,'frame gap suppresses missing prompt');
assert.equal(chord[3].judgement,undefined);
console.log('PASS color-only mode, static background, flash debounce, CP/P ranges, direction pairing, chord, silence review and dropped frames');

const {scoreDeltaSolver}=require('./achievement');
const solo=tap('solo',1),single=scoreDeltaSolver([solo]);
assert.equal(single([solo],200000,'loss')[0].grade,'GREAT');
assert.equal(single([solo],499999,'earned')[0].grade,'GOOD');
assert.equal(single([solo],0,'loss')[0].grade,'CP/P');
assert.equal(single([solo],0,'dx')[0],null);
for(const delta of [2,3])assert.equal(single([solo],delta,'dx')[0].grade,'CP/P');
assert.deepEqual(single.analyze([solo],0,'loss').options[0].map(o=>o.grade),['CP/P']);
const pair=[tap('a',1),tap('b',1)];
assert.deepEqual(scoreDeltaSolver(pair)(pair,100000,'loss'),[null,null]);
const scoreRegion={kind:'中央达成率（倒扣）'};
sandbox.scoreRegion=scoreRegion;
el('centerLag').value=0;
function scoreStep(before,after){
  for(let i=0;i<=16;i++){
    sandbox.reading=i<6?before:after;
    run('processMeter('+(0.8+i/30)+',scoreRegion,reading)');
  }
}
{
  const tail=()=>({id:'tail',type:'SLIDE',time:.6,duration:.4,key:'1',startKey:'6'});
  const delayed=tail();
  setupColors([delayed]);
  colorFrame(.95);colorFrame(1,pink);colorFrame(1.03,pink);colorFrame(1.22);
  assert.equal(delayed.judgement,undefined,'lamp cannot settle an endpoint');
  run("queueVerdict({target:chart.notes[0],key:'1',time:1.11,detected:1.14,chartTime:1.11,grade:'GOOD',lag:0,score:.97});flushGrades(1.32,.16)");
  assert.equal(delayed.judgement,'GOOD');
  for(const [direction,after,grade] of [['FAST',1000000,undefined],['LATE',800000,'GREAT'],['FAST',500000,'GOOD']]){
    const n=tail();
    setupColors([n],'scoreRegion');
    sandbox.ringEvent={target:n,time:1,detected:1.03,key:'1',timing:direction};
    run('directionQueue.push(ringEvent)');
    scoreStep(1000000,after);
    assert.equal(n.judgement,grade);assert.equal(n.timing,grade && direction);
  }
  const n=tail(),same=tap('tap',1);
  setupColors([n,same],'scoreRegion');
  run("queueVerdict({target:chart.notes[0],key:'1',time:1,detected:1.03,chartTime:1,grade:'MISS',timing:'FAST',lag:0,score:.97});flushGrades(1.2,.16)");
  assert.equal(n.judgement,'MISS');assert.equal(n.timing,'FAST');assert.equal(same.judgement,undefined);
  const blank={...tail(),slideBlank:true};
  const solve=scoreDeltaSolver([blank]);
  assert.equal(solve([blank],0,'loss')[0].grade,'CP/P');
  assert.equal(solve([blank],1000000,'loss')[0].grade,'MISS');
  assert.equal(solve([blank],200000,'loss').length,0);
  console.log('PASS SLIDE timing rings, blank constraints and same-key TAP isolation');
}
setupColors([solo],'scoreRegion');
scoreStep(1000000,800000);
assert.equal(solo.judgement,'GREAT');assert.equal(solo.estimated,true);
assert.equal(currentScore.ceiling,'80.0000%');
const estimateText=()=>el('centerEstimate').children.map(c=>c.textContent).join('|');
assert.match(estimateText(),/达成率估算/,'estimate feedback labels the rate source');
assert.match(estimateText(),/GREAT/,'estimate feedback names the inferred grade');
assert.match(estimateText(),/solo/,'estimate feedback names the note');
assert.match(estimateText(),/Δ−20\.0000%/,'estimate feedback shows the recognised drop');
assert.ok(el('estimateFeed').children.length>0,'estimate history keeps recent results');
setupColors(pair,'scoreRegion');scoreStep(1000000,900000);
assert.ok(pair.every(n=>!n.judgement));
assert.match(estimateText(),/扣分已知，音符待定.*TAP GREAT ×1.* · a · 可能 GREAT.* · b · 可能 GREAT/);
const hold=(id,time,key)=>({...tap(id,time,key),type:'HOLD',duration:.4});
// TAP MISS and HOLD GOOD both lose 500 base points. A grade without a key
// is useful here even though it could not be committed on its own.
function observedDrop(grade,score=.98){
  sandbox.flash={grade,time:1,detected:1.02,chartTime:1,lag:0,key:'',score,color:grade==='GOOD'};
  run('queueVerdict(flash);flushGrades(1.21,.16)');
}
const equalLoss=()=>[tap('button',1),hold('tail',.6,'6')];
setupColors(equalLoss(),'scoreRegion');scoreStep(1000000,666667);
assert.ok(chart.notes.every(n=>!n.judgement),'equal base losses cannot identify the type on their own');
for(const [grade,index] of [['GOOD',1],['MISS',0]]){
  setupColors(equalLoss(),'scoreRegion');observedDrop(grade);
  assert.equal(run('pendingCount'),1);
  scoreStep(1000000,666667);
  assert.equal(chart.notes[index].judgement,grade);
  assert.equal(chart.notes[1-index].judgement,undefined);
  assert.equal(run('pendingCount'),0,'matched evidence removed from the review queue');
  assert.match(estimateText(),/画面判定匹配/);
}
setupColors(equalLoss(),'scoreRegion');observedDrop('GOOD',.81);
scoreStep(1000000,666667);
assert.ok(chart.notes.every(n=>!n.judgement),'weak lettering cannot decide between types');
setupColors(equalLoss(),'scoreRegion');observedDrop('GREAT');
scoreStep(1000000,666667);
assert.match(estimateText(),/无法同时匹配/);
assert.ok(chart.notes.every(n=>!n.judgement),'contradictory evidence stays pending');
// The closer TAP cannot lose 200 points. The nearby HOLD can.
setupColors([tap('near',1),hold('late',.685,'5')],'scoreRegion');
scoreStep(1000000,866667);
assert.equal(chart.notes[1].judgement,'GREAT');
assert.match(estimateText(),/扩展窗口.*HOLD · 键 5/);
setupColors([tap('near',1),hold('observed',.68,'6')],'scoreRegion');
el('displayLag').value=40;
run("commit(chart.notes[1],{grade:'GOOD',timing:'FAST',time:1.04,chartTime:1.04})");
scoreStep(1000000,666667);
assert.equal(chart.notes[0].judgement,undefined,'observed HOLD loss prevents double-counting TAP MISS');
assert.equal(chart.notes[1].judgement,'GOOD');
assert.match(estimateText(),/HOLD · 键 6.*GOOD.*FAST.*已核对/);
el('displayLag').value=0;
setupColors([tap('left',1,'1'),tap('right',1,'2')],'scoreRegion');
run("directionQueue.push({time:1,detected:1.01,key:'2',timing:'LATE'})");
observedDrop('GREAT');
scoreStep(1000000,900000);
assert.equal(chart.notes[1].judgement,'GREAT');
assert.equal(chart.notes[1].timing,'LATE');
assert.equal(chart.notes[0].judgement,undefined);
setupColors(equalLoss(),'scoreRegion');
run("directionQueue.push({time:1,detected:1.01,key:'1',timing:'FAST'})");
observedDrop('GOOD');
scoreStep(1000000,666667);
assert.ok(chart.notes.every(n=>!n.judgement),'FAST on TAP cannot force GOOD against the HOLD-sized loss');
assert.equal(run('pendingCount'),1);
setupColors([tap('near',1),{...tap('next',1.05,'A1'),type:'TOUCH'}],'scoreRegion');
scoreStep(1000000,900000);
assert.equal(chart.notes[0].judgement,'GREAT');
assert.notEqual(chart.notes[1].judgement,'GREAT');
assert.match(estimateText(),/结算时间匹配/);
setupColors([tap('near',1),{...tap('next',1.02,'A1'),type:'TOUCH'}],'scoreRegion');
scoreStep(1000000,900000);
assert.ok(chart.notes.every(n=>!n.judgement),'small timing differences do not force a key');
console.log('PASS equal-loss type matching, visual evidence, fallback window and dense timing ties');
const mixed=[tap('tapA',1),hold('holdB',.70,'4')];
setupColors(mixed,'scoreRegion');
for(let i=0;i<=28;i++){
  sandbox.reading=i<7?1000000:i<13?null:800000;
  run('processMeter('+(.8+i*.025)+',scoreRegion,reading)');
}
assert.deepEqual(mixed.map(n=>n.judgement),['GREAT','GREAT']);
assert.equal(mixed[1].judgementTime,1.1);
assert.equal(currentScore.ceiling,'80.0000%');
assert.match(estimateText(),/连续音符.*TAP.*tapA.*−6\.6667%.*HOLD · 键 4.*holdB.*−13\.3333%/);
const same=[tap('t1',1),tap('t2',1),hold('h',.60,'3')];
setupColors(same,'scoreRegion');scoreStep(1000000,900000);
assert.ok(same.every(n=>!n.judgement),'one HOLD GREAT or two TAP GREAT');
assert.match(estimateText(),/多种判定均可解释/);
const many=[tap('only',1),...Array.from({length:5},(_,i)=>hold('h'+i,.60,String(i+2)))];
setupColors(many,'scoreRegion');scoreStep(1000000,981818);
assert.equal(many[0].judgement,'GREAT');
assert.ok(many.slice(1).every(n=>!n.judgement));
assert.doesNotMatch(estimateText(),/默认 CP|CRITICAL PERFECT|HOLD/);
setupColors([tap('early',1.09)],'scoreRegion');scoreStep(1000000,800000);
assert.equal(chart.notes[0].judgement,'GREAT');
assert.match(estimateText(),/扩展窗口/);
setupColors([tap('earlyA',1.09),tap('earlyB',1.09,'2')],'scoreRegion');
scoreStep(1000000,900000);
run('processMeter(1.42,scoreRegion,900000)');
assert.ok(chart.notes.every(n=>!n.judgement),'an early ambiguous drop prevents later flat defaults');
const consecutive=[tap('first',1),tap('second',1.08)];
setupColors(consecutive,'scoreRegion');
run("processMeter(.8,scoreRegion,1000000);applyStep(meter,{mode:'loss',delta:100000,from:.97,to:1});applyStep(meter,{mode:'loss',delta:250000,from:1.04,to:1.08})");
assert.deepEqual(consecutive.map(n=>n.judgement),['GREAT','GOOD']);
const breaks=[{...tap('left',1),brk:true},{...tap('right',1,'2'),brk:true}];
setupColors(breaks,'scoreRegion');
run("directionQueue.push({time:1,key:'2',timing:'FAST'})");
scoreStep(1010000,1008750);
assert.deepEqual(breaks.map(n=>n.breakScore),[2600,2550]);
assert.equal(breaks[1].timing,'FAST');
console.log('PASS merged drops, equivalent keys, alternative types, large chords, overlap, early feedback and keyed BREAK direction');
const goldBreak={...tap('brk',1),brk:true};
for(const [reading,tier] of [[1010000,2600],[1007500,2550],[1005000,2500]]){
  setupColors([goldBreak],'scoreRegion');
  run("commit(chart.notes[0],{grade:'CP/P',time:1,chartTime:1})");
  scoreStep(1010000,reading);
  assert.equal(goldBreak.breakScore,tier);
  assert.equal(goldBreak.judgement,tier===2600?'CRITICAL PERFECT':'PERFECT');
}
setupColors([solo],'scoreRegion');
scoreStep(1000000,1000000);
assert.equal(solo.judgement,undefined);
assert.equal(run('automatic.size'),0);
const {scoreEvents}=require('./achievement');
assert.equal(achievementTimeline([solo],scoreEvents([solo])).at(-1).earned,'100.0000%');
for(const grade of ['CRITICAL PERFECT','PERFECT','CP/P']){
  sandbox.goldEvent={grade,score:.99,key:'1',lag:0,time:1,chartTime:1,detected:1};
  run('queueVerdict(goldEvent);flushGrades(1.25,0);commit(chart.notes[0],goldEvent)');
  assert.equal(run('pendingCount+automatic.size+gradeQueue.length'),0);
  assert.equal(solo.judgement,undefined);
}
assert.equal(vision.resolveObservation([solo],1,'1',.99).match,solo);
run("queueVerdict({grade:'GREAT',score:.99,key:'1',lag:0,time:1,chartTime:1,detected:1});flushGrades(1.5,0)");
assert.equal(solo.judgement,'GREAT','direct feedback replaces provisional CP');
assert.equal(solo.assumedCritical,undefined);
assert.equal(solo.estimated,undefined);
setupColors([solo],'scoreRegion');
scoreStep(1000000,1000000);
run("applyStep(meter,{mode:'loss',from:.98,to:1.02,delta:500000})");
assert.equal(solo.judgement,'GOOD','a subsequent loss can replace provisional CP');
assert.equal(solo.assumedCritical,undefined);
setupColors([goldBreak],'scoreRegion');
scoreStep(1010000,1010000);
assert.ok(goldBreak.assumedCritical && goldBreak.breakScore===2600);
assert.equal(currentScore.earned,'101.0000%');
run("commit(chart.notes[0],{grade:'GOOD',time:1,chartTime:1})");
assert.equal(goldBreak.breakScore,undefined,'direct grade clears default BREAK tier');
run('clearAutomatic()');
assert.equal(goldBreak.judgement,undefined);
assert.equal(goldBreak.assumedCritical,undefined);
const tails=[hold('long',1,'3'),{...tap('slide',1,'4'),type:'SLIDE',duration:.4}];
setupColors(tails,'scoreRegion');scoreStep(1000000,1000000);
assert.ok(tails.every(n=>!n.judgement));
for(let i=0;i<=12;i++)run('processMeter('+(1.36+i/30)+',scoreRegion,1000000)');
assert.ok(tails.every(n=>!n.judgement));
assert.ok(scoreEvents(tails).every(n=>n.assumedCritical && n.time===1.4));
setupColors([solo],'scoreRegion');
run('reviewed.add(chart.notes[0])');
scoreStep(1000000,1000000);
assert.equal(solo.judgement,undefined,'manual erase prevents defaults');
console.log('PASS provisional CP, BREAK points, tail timing, direct correction, reread, erase and reset');
setupColors([goldBreak,solo],'scoreRegion');
run("commit(chart.notes[0],{grade:'CP/P',time:1,chartTime:1})");
scoreStep(1010000,1010000);
assert.equal(goldBreak.breakScore,2600);
assert.equal(solo.judgement,undefined,'unobserved neighbour stays available for a loss');
setupColors([solo],'scoreRegion');
scoreStep(1000000,771111);assert.equal(solo.judgement,undefined);
assert.match(estimateText(),/变化与候选分值不符/,'rejected delta is surfaced');
for(const [kind,prior,next,grade] of [['中央达成率（累加）',0,500000,'GOOD'],['中央 DX 分（累加）',0,3,undefined],['中央 DX 分（累加）',0,2,undefined],['中央达成率（倒扣）',1000000,0,'MISS']]){
  scoreRegion.kind=kind;setupColors([solo],'scoreRegion');scoreStep(prior,next);
  assert.equal(solo.judgement,grade);
}
run('clearAutomatic()');
console.log('PASS central score deltas, DX points, BREAK tier refinement, flat score and ambiguous chord rejection');
setupColors([solo],'scoreRegion');
for(let i=0;i<=18;i++){
  sandbox.reading=i>=6 && i<=9?800000:1000000;
  run('processMeter('+(0.8+i/30)+',scoreRegion,reading)');
}
assert.equal(solo.judgement,undefined,'a transient OCR dip followed by recovery must not be scored');
setupColors([goldBreak],'scoreRegion');
run("commit(chart.notes[0],{grade:'PERFECT',time:1,chartTime:1});reviewed.add(chart.notes[0]);resetEdges()");
scoreStep(1010000,1007500);
assert.equal(goldBreak.judgement,'PERFECT');
assert.equal(goldBreak.breakScore,undefined,'replaying must not refine a manual grade');
assert.equal(goldBreak.estimated,undefined);
run('clearAutomatic()');
console.log('PASS OCR rebound cancellation and manual review protection');
const {inferRank,borderRanks,centerDigits}=require('./center');
for(const [rank,goal] of borderRanks)assert.equal(inferRank(1010000-goal,1010000),rank);
assert.equal(centerDigits('−0.2500%','border'),'02500');
scoreRegion.kind='中央百分比（自动）';
setupColors([goldBreak],'scoreRegion');
scoreStep(10000,7500);
assert.equal(run('meter.rank'),'SSS');
assert.equal(goldBreak.breakScore,2550);
assert.match(el('centerReading').textContent,/100\.7500/);
scoreRegion.kind='中央目标差值（倒扣）';
setupColors([goldBreak],'scoreRegion');scoreStep(1000,-1500);
assert.equal(goldBreak.breakScore,2550);
setupColors([goldBreak],'scoreRegion');scoreStep(1000,null);
assert.equal(goldBreak.judgement,undefined);
scoreRegion.kind='中央百分比（自动）';
setupColors([solo],'scoreRegion');scoreStep(0,800000);
assert.equal(solo.judgement,'GREAT');
console.log('PASS border inference, crossing zero, lost reading and automatic earned mode');
// Slow video sources leave long gaps between frame callbacks. The streak must
// span those gaps, otherwise the meter display never stabilises.
scoreRegion.kind='中央达成率（倒扣）';
setupColors([{id:'slow',time:99,key:'1',type:'TAP'}],'scoreRegion');
for(let i=0;i<4;i++)run('processMeter('+(1+i*.3)+',scoreRegion,1000000)');
assert.ok(run('meter.frames')>=3,'reading streak spans callback gaps');
assert.match(el('centerReading').textContent,/中央 100\.0000%/);
console.log('PASS low frame rate readings stabilise');
// A note effect can hide the centre digits for a few tenths of a second. The
// change before and after the blind window must still be attributed to the
// single note that settled in between.
const occluded=tap('hidden',1);
setupColors([occluded],'scoreRegion');
for(let i=0;i<=56;i++){
  const t=.8+i*.025;
  sandbox.reading=t<1?1000000:t<1.45?null:800000;
  run('processMeter('+t.toFixed(3)+',scoreRegion,reading)');
}
assert.equal(occluded.judgement,'GREAT','a ~0.5s blind window still attributes the drop');
assert.equal(occluded.estimated,true);
// Beyond the attribution window the same readings must not be joined together:
// the gap could span more than one settled chord.
const blind=tap('blind',1);
setupColors([blind],'scoreRegion');
for(let i=0;i<=56;i++){
  const t=.8+i*.025;
  sandbox.reading=t<1?1000000:t<2?null:800000;
  run('processMeter('+t.toFixed(3)+',scoreRegion,reading)');
}
assert.equal(blind.judgement,undefined,'a >1s blind window is not attributed');
// The display holds the last stable reading through the same blind spots.
setupColors([tap('display',99)],'scoreRegion');
run('processMeter(.8,scoreRegion,1000000);processMeter(.9,scoreRegion,1000000);processMeter(.95,scoreRegion,1000000)');
assert.match(el('centerReading').textContent,/中央 100\.0000%/);
run('processMeter(1.2,scoreRegion,null);processMeter(1.3,scoreRegion,null)');
assert.match(el('centerReading').textContent,/保持读数/,'short occlusion keeps the last stable reading');
run('processMeter(2.5,scoreRegion,null)');
assert.equal(el('centerReading').textContent,'中央读数待稳定','long occlusion drops back to the pending state');
console.log('PASS occlusion attribution window and reading hold');
setupColors([tap('noise',1)],'scoreRegion');
for(let i=0;i<6;i++)run('processMeter('+(i*.04)+',scoreRegion,1000000)');
for(let i=6;i<13;i++)run('processMeter('+(i*.04)+',scoreRegion,999999)');
assert.equal(run('meter.anchor.value'),1000000,'sub-quantum changes cannot rebase OCR');
assert.doesNotMatch(el('centerReading').textContent,/99\.9999/);
for(let i=13;i<18;i++)run('processMeter('+(i*.04)+',scoreRegion,1005000)');
assert.equal(run('meter.anchor.value'),1000000,'countdown cannot increase');
for(let i=18;i<23;i++)run('processMeter('+(i*.04)+',scoreRegion,1000000)');
for(let i=23;i<26;i++)run('processMeter('+(i*.04)+',scoreRegion,800000)');
for(let i=26;i<36;i++)run('processMeter('+(i*.04)+',scoreRegion,1000000)');
assert.equal(run('meter.anchor.value'),1000000);
assert.equal(chart.notes[0].judgement,undefined,'rebound cannot commit');
run('obscureMeter(scoreRegion,1.5)');
assert.match(el('centerReading').textContent,/保持读数/);
console.log('PASS chart minimum, countdown reversal, transient recovery and occlusion hold');
// The feedback colour lingers ~0.5s. A note whose arrival happens while the
// colour is still lit must take that grade, even when no fresh flash starts.
const stream=[tap('s1',1),tap('s2',1.3),tap('s3',1.9)];
setupColors(stream,'region');
for(let i=0;i<=32;i++){
  const t=.8+i*.04;
  colorFrame(t,t>=.92 && t<=1.7?pink:black);
}
assert.equal(stream[0].judgement,'GREAT');
assert.equal(stream[1].judgement,'GREAT','lingering colour judges the next note');
assert.equal(stream[2].judgement,undefined,'colour has faded before the distant note');
const late=tap('late-note',1);
setupColors([late],'region');
for(let i=0;i<=17;i++){
  const t=.72+i*.04;
  colorFrame(t,t>=.84?pink:black);
}
assert.equal(late.judgement,'GREAT','colour lit before arrival still settles the note');
console.log('PASS lingering feedback colour at note arrival');

// An isolated direction is evidence of a BREAK loss even without lamps.
// A long HOLD has only one PERFECT tier, but OCR may still show a GREAT.
for(const [kind,type] of [['FAST','TAP'],['LATE','HOLD']]){
  const note={...tap('direction',type==='TAP'?1:.5),duration:type==='TAP'?0:.5,type,brk:true};
  sandbox.dirTemplate.kind=kind;
  setupColors([note],'dirTemplate');
  colorFrame(.96);colorFrame(1,black,black,true);colorFrame(1.03,black,black,true);colorFrame(1.22);
  assert.equal(note.timing,kind);
  assert.ok(note.directionOnly && note.estimated);
  assert.equal(currentScore.earned,type==='HOLD'?'100.7500%':'100.5000–100.7500%');
  scoreStep(1010000,kind==='FAST'?1007500:804000);
  assert.equal(note.breakScore,kind==='FAST'?2550:2000);
  assert.equal(note.judgement,kind==='FAST'?'PERFECT':'GREAT');
  assert.equal(note.timing,kind);
  assert.equal(note.directionOnly,undefined);
}
for(const group of [
  [tap('normal',1)],
  [{...tap('close',.98),brk:true},tap('other',1.02)],
  [{...tap('first',1),brk:true},{...tap('second',1),brk:true}]
]){
  setupColors(group,'dirTemplate');
  colorFrame(.95);colorFrame(1,black,black,true);colorFrame(1.03,black,black,true);colorFrame(1.22);
  assert.ok(group.every(n=>!n.judgement && !n.timing));
}
console.log('PASS timing-only BREAK estimates, delayed tier/grade correction and ambiguous-key rejection');
{
  const tail={...tap('path',.6),type:'SLIDE',duration:.4,brk:true};
  setupColors([tail],'dirTemplate');
  sandbox.arc={target:tail,time:1.11,key:'1',lag:0,detected:1.14,score:.95,timing:'LATE'};
  run('directionQueue.push(arc);flushGrades(1.32,.16)');
  assert.equal(tail.judgement,undefined,'direction alone cannot be a BREAK SLIDE PERFECT');
  run("queueVerdict({target:arc.target,time:1.11,detected:1.14,chartTime:1.11,lag:0,key:'1',grade:'GOOD',score:.97});flushGrades(1.34,.16)");
  assert.equal(tail.judgement,'GOOD');
  assert.equal(tail.timing,'LATE');
  assert.ok(!tail.directionOnly && !tail.estimated);
}
console.log('PASS BREAK SLIDE waits for grade after direction ring');
{
  const tail={...tap('lateSlide',.6),type:'SLIDE',duration:.4,brk:true};
  setupColors([tail],'scoreRegion');
  sandbox.arc={target:tail,time:1.35,key:'1',lag:0,detected:1.38,score:.95,timing:'LATE'};
  run('directionQueue.push(arc);flushGrades(1.6,.16)');
  run("applyStep({ends:[{note:arc.target,at:1}],scoreCandidates:new Set(),solve:scoreDeltaSolver(chart.notes),directionLag:0,lag:0,shift:0},{from:1.34,to:1.37,mode:'loss',delta:406000})");
  assert.equal(tail.judgement,'GREAT');
  assert.equal(tail.breakScore,1500);
  assert.equal(tail.timing,'LATE');
  assert.equal(tail.videoTime,1.35);
}
{
  const note=tap('cropped',1);
  setupColors([note],'region,otherRegion');
  run('watchSilence(.7,[region,otherRegion],0);watch.proven.add("1")');
  for(let i=1;i<=14;i++){
    const frameTime=.7+i*.05;
    const visible=i===6?'[otherRegion]':'[region,otherRegion]';
    run('watchSilence('+frameTime+','+visible+',0)');
  }
  assert.equal(run('pendingCount'),0,'a button outside the POV frame cannot be a silent MISS');
}
