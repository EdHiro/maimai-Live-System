'use strict';
const assert=require('node:assert/strict');
const {scoreDeltaSolver}=require('../achievement');
const weights={TAP:500,TOUCH:500,HOLD:1000,TOUCH_HOLD:1000,SLIDE:1500};
const cp='CRITICAL PERFECT';
const recognized=(n,g)=>!n.brk && (g===cp || g==='PERFECT')?'CP/P':g;
function outcomes(n){
  const max=weights[n.type];
  const rows=n.brk ? [[cp,2600,0,0],['PERFECT',2550,0,25],['PERFECT',2500,0,50],
    ['GREAT',2000,500,60],['GREAT',1500,1000,60],['GREAT',1250,1250,60],
    ['GOOD',1000,1500,70],['MISS',0,2500,100]]
    : [[cp,undefined,0,0],['PERFECT',undefined,0,0],['GREAT',undefined,max/5,0],
       ['GOOD',undefined,max/2,0],['MISS',undefined,max,0]];
  if(n.ex && (n.brk || n.type==='TAP'))return [rows[0],rows.at(-1)];
  if(n.type==='SLIDE')return rows.filter(([grade])=>grade!=='PERFECT');
  if(n.brk && n.type==='HOLD' && n.duration>.300001)return [rows[0],rows[1],rows[3],rows[6],rows[7]];
  return rows;
}
let tested=0;
function compare(group){
  const chart=[...group,...Array.from({length:794},(_,i)=>({type:'TAP',brk:i%19===0}))];
  const base=chart.reduce((sum,n)=>sum+(n.brk?2500:weights[n.type]),0);
  const breaks=chart.filter(n=>n.brk).length;
  const solve=scoreDeltaSolver(chart);
  const all=[];
  function visit(path,points,bonus,labels){
    const n=group[path.length];
    if(!n){
      all.push({path,delta:points*1e6/base+bonus*100/breaks,summary:labels.slice().sort().join(',')});
      return;
    }
    for(const [grade,tier,p,b] of outcomes(n)){
      const label=[(n.brk?'BREAK ':'')+n.type,grade,tier].join('/');
      visit([...path,[recognized(n,grade),tier].join('/')],points+p,bonus+b,p||b?[...labels,label]:labels);
    }
  }
  visit([],0,0,[]);
  const targets=new Set(all.flatMap(r=>[Math.floor(r.delta),Math.ceil(r.delta)]));
  for(const delta of targets){
    const expected=all.filter(row=>Math.abs(row.delta-delta)<=1+1e-9);
    const {options,losses}=solve.analyze(group,delta,'loss');
    assert.equal(options.length,group.length);
    for(const [i,items] of options.entries()){
      assert.deepEqual(new Set(items.map(x=>[x.grade,x.tier].join('/'))),new Set(expected.map(r=>r.path[i])));
    }
    const totals=new Set(expected.map(r=>r.summary));
    const actual=losses?.flatMap(l=>Array(l.count).fill([l.type,l.grade,l.tier].join('/'))).sort().join(',')??null;
    assert.equal(actual,totals.size===1?expected[0].summary:null);
    tested++;
  }
}
compare([{type:'TAP'},{type:'TAP'},{type:'HOLD'},{type:'SLIDE'}]);
compare([{type:'TOUCH'},{type:'TOUCH_HOLD'},{type:'TAP',brk:true},{type:'SLIDE',brk:true}]);
compare([{type:'TAP',ex:true},{type:'HOLD',duration:.3,brk:true},{type:'HOLD',duration:.31,brk:true}]);
const tail={type:'SLIDE',brk:true};
const infer=scoreDeltaSolver([tail]);
assert.deepEqual(infer([tail],2500,'loss'),[],'no BREAK SLIDE PERFECT');
assert.deepEqual(infer([{...tail,timing:'LATE'}],206000,'loss'),[],'no LATE GREAT first tier');
assert.equal(infer([{...tail,timing:'FAST'}],206000,'loss')[0].breakScore,2000);
assert.equal(infer([{...tail,judgement:'PERFECT'}],2500,'loss')[0].breakScore,2550);
const dense=Array.from({length:12},()=>({type:'TAP'}));
const solve=scoreDeltaSolver(dense);
assert.ok(solve(dense,1000000,'loss').every(r=>r.grade==='MISS'));
assert.equal(solve(dense,1000000,'loss').length,12);
assert.deepEqual(solve([...dense,dense[0]],1000000,'loss'),[]);
const edge=solve.analyze(dense.slice(0,2),16667,'loss',[false,true]);
assert.ok(edge.options[1].some(x=>x.grade===null));
assert.equal(edge.losses[0].count,1);
console.log('PASS',tested,'exhaustive display deltas, grade/tier sets, loss counts, optional notes and density limit');
const chord=[{type:'TAP'},{type:'TAP'},{type:'HOLD'}];
const chordSolver=scoreDeltaSolver(chord);
const pink={grade:'GREAT',indices:[0,1,2]};
const constrained=(delta,observations)=>chordSolver.analyze(chord,delta,'loss',[],observations);
assert.equal(constrained(100000,[pink]).losses,null,'one pink could be a HOLD or part of two TAPs');
assert.deepEqual(constrained(100000,[pink,pink]).losses,[{type:'TAP',grade:'GREAT',tier:undefined,count:2}]);
assert.equal(constrained(100000,[{...pink,indices:[2]}]).losses[0].type,'HOLD');
assert.deepEqual(constrained(50000,[pink,pink]).options,[],'two flashes cannot consume one GREAT');
assert.deepEqual(constrained(100000,[{...pink,indices:[0]},{...pink,indices:[0]}]).options,[]);
assert.deepEqual(constrained(100000,[{grade:'MISS',indices:[0,1]}]).options,[]);
console.log('PASS joint visual and score constraints, disjoint key assignments and contradictory evidence');

// Synthesize consecutive four-decimal screen values on actual chart timings.
// Check against the independent forward scorer, including truncation carry.
const {openMaidata}=require('../simai');
const {achievementTimeline}=require('../achievement');
const {resolveObservation}=require('../recognition');
const slides=openMaidata('&lv_5=14+\n&inote_5=(180){4}1-4[4:1]-6b[4:1]*V38[4:2],E').parse('5').notes;
assert.deepEqual(slides.map(n=>n.key),['1','6','8']);
assert.equal(resolveObservation(slides,1,'6',.99).match,slides[1]);
assert.equal(resolveObservation(slides,1,'8',.99).match,slides[2]);
const song=openMaidata(require('node:fs').readFileSync(__dirname+'/../test/maidata.txt','utf8'));
let checks=0;
for(const level of song.levels){
  const notes=song.parse(level).notes;
  const solve=scoreDeltaSolver(notes);
  const sorted=notes.slice().sort((a,b)=>a.time+a.duration-b.time-b.duration);
  const events=sorted.map((n,i)=>{
    const options=outcomes(n);
    const [judgement,breakScore]=options[i%options.length];
    return {...n,judgement,breakScore};
  });
  const readings=achievementTimeline(notes,events).map(s=>Math.round(parseFloat(s.ceiling)*10000));
  for(let i=0;i<sorted.length;){
    let end=i+1;
    while(end<sorted.length && end<i+12 && sorted[end].time+sorted[end].duration-sorted[i].time-sorted[i].duration<.24)end++;
    const {options}=solve.analyze(sorted.slice(i,end),readings[i]-readings[end],'loss');
    for(let j=i;j<end;j++){
      const event=events[j];
      assert.ok(options[j-i]?.some(x=>x.grade===recognized(event,event.judgement) && x.tier===event.breakScore),event.id);
      checks++;
    }
    i=end;
  }
}
console.log('PASS',checks,'synthetic judgements on',song.levels.length,'simai charts and keyed slide branches');

const {achievementProgress,liveAchievement}=require('../achievement');
const sample=[
  {type:'TAP',time:1,brk:true},
  {type:'TAP',time:2},
  {type:'HOLD',time:1.2,duration:1.8}
];
const progress=achievementProgress(sample,sample.map(note=>({note,at:note.time+(note.duration||0)})));
assert.deepEqual(progress(.9),{count:0,settled:0,maximum:1010000});
assert.deepEqual(progress(1),{count:1,settled:635000,maximum:1010000});
assert.deepEqual(progress(2.99),{count:2,settled:760000,maximum:1010000});
assert.equal(progress(3).settled,1010000);
const partial=achievementTimeline(sample,[{...sample[0],judgement:'PERFECT',breakScore:2550}])[1];
const observation={...progress(2.5),mode:'loss',value:1007500};
const live=liveAchievement(partial,1,observation);
assert.equal(live.earned,'75.7500%');
assert.equal(live.ceiling,'100.7500%','BREAK loss already included in the screen total');
assert.equal(liveAchievement(partial,1,{...observation,mode:'earned',value:757500}).ceiling,live.ceiling);
assert.equal(liveAchievement(partial,1,{...observation,value:1010000}),partial,'confirmed loss wins against a rebound');
assert.equal(liveAchievement(partial,1,{...observation,value:100}),partial,'impossible loss rejected');
assert.equal(liveAchievement(partial,1,{...observation,mode:'dx'}),partial);
assert.equal(liveAchievement(partial,1,null),partial);
assert.equal(liveAchievement(partial,1,{...observation,...progress(1),value:1005000}),partial,'manual certainty takes priority');
const uncertain=achievementTimeline(sample,[{...sample[0],judgement:'CP/P'}])[1];
assert.equal(liveAchievement(uncertain,1,{...observation,...progress(1)}).earned,'63.2500%');
console.log('PASS live score bounds, BREAK bonus, no duplicate loss, partial observations and manual correction');
