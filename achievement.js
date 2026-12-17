'use strict';
// Base points and hundredths of a BREAK bonus unit, from the DX scoring table.
// https://gamerch.com/maimai/533719
const noteBase = {TAP:500, TOUCH:500, HOLD:1000, TOUCH_HOLD:1000, SLIDE:1500};
const ordinaryRate = {'CRITICAL PERFECT':1,PERFECT:1,GREAT:.8,GOOD:.5,MISS:0,'CP/P':1};
const breakTable = {
  'CRITICAL PERFECT':[[2600,2500,100]],
  PERFECT:[[2500,2500,50],[2550,2500,75]],
  // Gold feedback without a readable direction spans both PERFECT tiers and CP.
  'CP/P':[[2500,2500,50],[2550,2500,75],[2600,2500,100]],
  GREAT:[[1250,1250,40],[1500,1500,40],[2000,2000,40]],
  GOOD:[[1000,1000,30]], MISS:[[0,0,0]]
};
// Apply cabinet restrictions to unknown subtiers only. A recorded value
// (including one imported from a simulator) takes precedence.
function breakTiers(n,grade){
  const rows=breakTable[grade];
  if(n.breakScore!=null)return rows.filter(([tier])=>tier===n.breakScore);
  if(n.type==='HOLD' && n.duration>.300001){
    if(grade==='CP/P')return rows.slice(1);
    if(grade==='PERFECT' || grade==='GREAT')return rows.slice(-1);
  }
  if(n.type==='SLIDE' && n.timing==='LATE' && grade==='GREAT')return rows.slice(0,2);
  return rows;
}
function validateScore(n) {
  if(n.judgement==='CP/P' && (n.breakScore!=null || n.timing || n.loss!=null))
    throw Error('请先将金色反馈细化为 CRITICAL PERFECT 或 PERFECT');
  if (n.judgement && !Object.hasOwn(ordinaryRate,n.judgement)) throw Error('未知判定：'+n.judgement);
  if (n.breakScore != null && !(n.brk && breakTable[n.judgement]?.some(row=>row[0]===n.breakScore)))
    throw Error('breakScore 与音符或判定不符：'+n.breakScore);
}
// One division after combining base points and BREAK bonus, in 0.0001% units.
function achievementScale(notes){
  const breaks=notes.filter(n=>n.brk).length;
  const base=notes.reduce((sum,n)=>sum+(n.brk?2500:noteBase[n.type]),0);
  const b=BigInt(breaks||1),total=BigInt(base);
  function units(points,bonus){
    if(!base)return 0;
    return Number((BigInt(points)*1000000n*b+BigInt(bonus)*100n*total)/(total*b));
  }
  return {base,breaks,units};
}
function isLoss(n) {
  return n.judgement==='PERFECT' ? !!n.brk : ordinaryRate[n.judgement]<1;
}
// A default is a contribution to the running total, never a recognition
// result. Keep it off the source note so a late drop can still resolve it.
function scoreEvents(notes) {
  const events=[];
  for(const n of notes){
    const end=n.time+(n.duration||0);
    if(n.judgement){
      const time=n.brk || isLoss(n) ? n.judgementTime??end : end;
      events.push({...n,time});
    }else if(!n.brk){
      events.push({time:end,type:n.type,judgement:'CP/P',assumedCritical:true});
    }
  }
  return events.sort((a,b)=>a.time-b.time);
}
function achievementTimeline(notes,events) {
  const {base,breaks,units}=achievementScale(notes);
  let pendingBase=base, pendingBonus=100*breaks;
  let lowBase=0, highBase=0, lowBonus=0, highBonus=0;
  let assumed=0,assumedBase=0,assumedBonus=0;
  function percent(points,bonus) {
    if (!base) return '—';
    return (units(points,bonus)/10000).toFixed(4);
  }
  function range(extraBase,extraBonus) {
    const lo=percent(lowBase+extraBase,lowBonus+extraBonus);
    const hi=percent(highBase+extraBase,highBonus+extraBonus);
    if (lo==='—') return lo;
    return (lo===hi?lo:lo+'–'+hi)+'%';
  }
  function snapshot() {
    const score={earned:range(0,0),ceiling:range(pendingBase,pendingBonus)};
    if(assumed){
      score.assumed=assumed;
      score.verifiedFloor=units(lowBase-assumedBase,lowBonus-assumedBonus);
    }
    return score;
  }
  const states=[snapshot()];
  for (const n of events) {
    validateScore(n);
    if(n.assumedCritical){
      assumed++;
      assumedBase+=n.brk?2500:noteBase[n.type];
      if(n.brk)assumedBonus+=100;
    }
    if (n.brk) {
      const tiers=breakTiers(n,n.judgement);
      const low=tiers[0], high=tiers.at(-1);
      lowBase+=low[1]; highBase+=high[1]; lowBonus+=low[2]; highBonus+=high[2];
      pendingBase-=2500; pendingBonus-=100;
    } else {
      const weight=noteBase[n.type], earned=weight*ordinaryRate[n.judgement];
      lowBase+=earned; highBase+=earned; pendingBase-=weight;
    }
    states.push(snapshot());
  }
  return states;
}
// Full-credit progress at each settlement (including HOLD and SLIDE tails).
// A stable screen total covers all past losses, even when their keys are
// ambiguous. Use it once, without also subtracting per-note observations.
function achievementProgress(notes,ends){
  const {base,breaks,units}=achievementScale(notes);
  const maximum=units(base,100*breaks);
  const prefix=[0];
  let points=0,bonus=0;
  for(const {note} of ends){
    points+=note.brk?2500:noteBase[note.type];
    if(note.brk)bonus+=100;
    prefix.push(units(points,bonus));
  }
  function progress(at){
    let lo=0,hi=ends.length;
    while(lo<hi){
      const mid=(lo+hi)>>>1;
      if(ends[mid].at<=at+1e-6)lo=mid+1;else hi=mid;
    }
    return {count:lo,settled:prefix[lo],maximum};
  }
  // A regular TAP GREAT loses 100 base points. A BREAK PERFECT
  // loses at least a quarter of that note's bonus. Round down once.
  progress.minimumLoss=Math.floor(Math.min(100000000/base,2500/breaks));
  return progress;
}
function liveAchievement(confirmed,recorded,reading){
  if(!reading)return confirmed;
  const {mode,value,count,settled,maximum}=reading;
  if(!maximum || !Number.isInteger(value) || value<0 || value>maximum ||
      (mode!=='loss' && mode!=='earned'))return confirmed;
  // Complete, exact judgements (including manual corrections) take priority.
  if(recorded-(confirmed.assumed||0)>=count && !confirmed.earned.includes('–'))return confirmed;
  const remaining=maximum-settled;
  const earned=mode==='earned'?value:value-remaining;
  const ceiling=mode==='loss'?value:value+remaining;
  const minEarned=confirmed.verifiedFloor??Math.round(parseFloat(confirmed.earned)*10000);
  const maxCeiling=Math.round(parseFloat(confirmed.ceiling.split('–').at(-1))*10000);
  // Reject readings that contradict confirmed contributions. The two screen
  // representations can differ by one final digit after truncation.
  if(earned<minEarned-1 || ceiling>maxCeiling+1)return confirmed;
  const percent=n=>(n/10000).toFixed(4)+'%';
  return {earned:percent(Math.max(minEarned,earned)),ceiling:percent(Math.min(maxCeiling,ceiling)),
    basis:mode==='earned'?'画面累加 · 上限按谱面估算':
      (reading.rank?reading.rank+' 差值折算':'画面倒扣')+' · 已得按谱面估算'};
}
// The screen rounds/truncates each reading to four places. Compare deltas
// in 0.0001% units, allowing one unit for the difference of the two remainders.
function scoreDeltaSolver(notes){
  const base=notes.reduce((s,n)=>s+(n.brk?2500:noteBase[n.type]),0);
  const breaks=notes.filter(n=>n.brk).length;
  const dxPoints={'CRITICAL PERFECT':3,PERFECT:2,GREAT:1,GOOD:0,MISS:0};
  function analyze(group,delta,mode,optional=[],observations=[]){
    const empty={options:[],losses:null};
    if(!base || !group.length || group.length>12 || observations.length>3 ||
       !Number.isFinite(delta) || delta<0)return empty;
    // Retain an exact common denominator until the *whole* change is known.
    // Rounding the individual losses first can lose several display units.
    const b=breaks||1,scale=mode==='dx'?1:base*b;
    const target=delta*scale,tolerance=mode==='dx'?0:scale;
    let bit=1n;
    // A loss histogram can be unique even when the keys are interchangeable.
    // Four bits per counter suffice for the twelve-note window.
    const classes=new Map();
    const choices=group.map((n,i)=>{
      const list=[];
      const add=(grade,tier,value)=>{
        let counter=0n;
        if(mode==='loss' && value>0){
          const type=(n.brk?'BREAK ':'')+(n.slideHead?'SLIDE 头':n.type);
          const key=[type,grade,tier].join('/');
          if(!classes.has(key))classes.set(key,{type,grade,tier,shift:BigInt(classes.size*4)});
          counter=1n<<classes.get(key).shift;
        }
        let matches=0;
        observations.forEach((obs,j)=>{
          if(obs.grade===grade && obs.indices.includes(i))matches|=1<<j;
        });
        list.push({grade,tier,value,bit,counter,matches});bit<<=1n;
      };
      // A neighbouring note at the edge of a refresh interval may belong
      // to the next/previous update. Zero contribution does not prove CP.
      if(optional[i])add(null,undefined,0);
      for(const [grade,rate] of Object.entries(ordinaryRate)){
        if(grade==='CP/P')continue;
        // DX cabinet rules for inference. Keep explicit simulator grades
        // and imported results readable even when they use other tiers.
        if(!n.judgement || n.judgement==='CP/P'){
          if(n.type==='SLIDE' && grade==='PERFECT')continue;
          if(n.ex && (n.brk || n.type==='TAP') && grade!=='CRITICAL PERFECT' && grade!=='MISS')continue;
        }
        if(n.type==='SLIDE' && n.slideBlank && grade!=='CRITICAL PERFECT' && grade!=='MISS')continue;
        if(n.type==='SLIDE' && n.slideRing && (grade==='MISS' || grade==='CRITICAL PERFECT'))continue;
        if(n.timing && grade==='CRITICAL PERFECT')continue;
        if(n.judgement && (n.judgement==='CP/P' ? rate!==1 : n.judgement!==grade))continue;
        const weight=noteBase[n.type];
        for(const [tier,points,bonus] of n.brk?breakTiers(n,grade):[[undefined,weight*rate,0]]){
          const units=points*1e6*b+bonus*100*base;
          const max=(n.brk?2500:weight)*1e6*b+(n.brk?10000*base:0);
          // Ordinary full credit is a single neutral outcome. DX sums
          // still need both possible increments to explain a chord.
          const full=!n.brk && rate===1;
          if(full && mode!=='dx' && list.some(c=>c.grade==='CP/P'))continue;
          add(full?'CP/P':grade,tier,mode==='dx'?dxPoints[grade]:mode==='earned'?units:max-units);
        }
      }
      return list;
    });
    // Paths reaching the same subtotal admit exactly the same continuations.
    // Union their per-note choices instead of enumerating every chord ordering.
    const lo=Array(group.length+1).fill(0),hi=lo.slice();
    for(let i=choices.length-1;i>=0;i--){
      if(!choices[i].length)return empty;
      const values=choices[i].map(c=>c.value);
      lo[i]=lo[i+1]+Math.min(...values);hi[i]=hi[i+1]+Math.max(...values);
    }
    // A reliable flash with no unique key is still evidence of one grade.
    // Keep subtotals separate by the set of flashes they explain. Each note
    // can consume at most one, even when two flashes have the same colour.
    const full=(1<<observations.length)-1;
    let states=[new Map([[0,{flags:0n,counts:0n}]])];
    for(let i=0;i<choices.length;i++){
      const next=Array.from({length:full+1},()=>new Map());
      for(const [covered,bucket] of states.entries())for(const [subtotal,path] of bucket)for(const item of choices[i]){
        const sum=subtotal+item.value;
        if(sum+lo[i+1]>target+tolerance || sum+hi[i+1]<target-tolerance)continue;
        const counts=path.counts===null?null:path.counts+item.counter;
        let available=item.matches & ~covered;
        for(;;){
          const matched=available & -available;
          const dest=next[covered|matched],prev=dest.get(sum);
          dest.set(sum,{flags:(prev?.flags??0n)|path.flags|item.bit,
            counts:prev && prev.counts!==counts?null:counts});
          if(!matched)break;
          available^=matched;
        }
      }
      const size=next.reduce((sum,bucket)=>sum+bucket.size,0);
      if(!size || size>8192)return empty;
      states=next;
    }
    let possible=0n,counts;
    for(const [sum,path] of states[full]){
      if(delta>0 && !sum)continue;
      possible|=path.flags;
      counts=counts===undefined || path.counts===counts?path.counts:null;
    }
    if(!possible)return empty;
    const losses=counts==null?null:[...classes.values()].map(({type,grade,tier,shift})=>({
      type,grade,tier,count:Number((counts>>shift)&15n)
    })).filter(item=>item.count);
    const options=choices.map(list=>list.filter(item=>item.bit&possible).map(item=>({
      grade:item.grade,tier:item.tier,units:item.value/scale
    })));
    return {options,losses};
  }
  function consensus(options){
    return options.map(list=>{
      if(list.some(x=>!x.grade))return null;
      const grades=new Set(list.map(x=>x.grade));
      if(grades.size===1)return {grade:list[0].grade,breakScore:list.length===1?list[0].tier:undefined};
      if(list.every(x=>ordinaryRate[x.grade]===1))return {grade:'CP/P'};
      return null;
    });
  }
  function solve(group,delta,mode){return consensus(analyze(group,delta,mode).options);}
  solve.analyze=analyze;
  solve.consensus=consensus;
  return solve;
}
if (typeof module!=='undefined') module.exports={ordinaryRate,isLoss,scoreEvents,achievementTimeline,achievementProgress,liveAchievement,validateScore,scoreDeltaSolver};
