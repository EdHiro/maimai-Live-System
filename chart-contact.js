'use strict';
// Chart priors and measured hand evidence. No score events are emitted.
const chartContact=(()=>{
  const clamp=(v,a=0,b=1)=>Math.max(a,Math.min(b,v));
  const keyOf=k=>k==='C1'||k==='C2'?'C':k;
  const d=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
  const mix=(a,b,t)=>({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t});
  const field=typeof module!=='undefined'?require('./playfield'):playfield;
  function localPoint(key,ring,rotation){
    const a=((Number(key)-2.5)*45+ring.phase+rotation)*Math.PI/180;
    return {x:.93*Math.cos(a),y:.93*Math.sin(a)};
  }
  function pieces(note){
    if(note.slideSegments?.length)return note.slideSegments;
    return [{startKey:note.startKey,key:note.key,path:note.slidePath,duration:note.duration||0,offset:0}];
  }
  // Only known geometry is synthesized; other shapes require a uniquely
  // anchored directed visual chain, not a fabricated straight shortcut.
  function route(seg,ring,rotation,visual){
    if(!/^[1-8]$/.test(seg.startKey)||!/^[1-8]$/.test(seg.key))return null;
    const a=localPoint(seg.startKey,ring,rotation),b=localPoint(seg.key,ring,rotation);
    let pts;
    if(seg.path==='-')pts=[a,b];
    else if(seg.path==='v')pts=[a,{x:0,y:0},b];
    else if(/^V[1-8]$/.test(seg.path))pts=[a,localPoint(seg.path[1],ring,rotation),b];
    else if(seg.path!=='w' && visual?.length){
      const graph=field.linkSlideSegments(visual);
      const matches=graph.paths.map(p=>p.indices.map(i=>visual[i])).filter(s=>s.length>=2 &&
        d(s[0].localNotch,a)<.30 && d(s.at(-1).localTip,b)<.30 &&
        s.every(p=>!!p.brk===!!seg.brk));
      if(matches.length===1)pts=[a,...matches[0].map(s=>s.local),b];
    }
    return pts||null;
  }
  function samplePath(pts,lo,hi){
    const lengths=pts.slice(1).map((p,i)=>d(p,pts[i]));
    const total=lengths.reduce((a,b)=>a+b,0);
    if(total<.001)return [];
    const sample=t=>{
      let left=t*total;
      for(let i=0;i<lengths.length;i++){
        if(left<=lengths[i]||i===lengths.length-1)return mix(pts[i],pts[i+1],clamp(left/(lengths[i]||1)));
        left-=lengths[i];
      }
    };
    const n=Math.max(1,Math.ceil((hi-lo)*total/.035));
    return Array.from({length:n+1},(_,i)=>sample(lo+(hi-lo)*i/n));
  }
  function targets(notes,at,ring,zones,zoneAt,options={}){
    if(!Number.isFinite(at)||!ring||!zones)return new Map();
    const result=new Map(),rotation=options.rotation||0;
    const activeSlides=notes.filter(n=>n.type==='SLIDE'&&!n.judgement&&at>=n.time-.12&&at<=n.time+(n.duration||0)+.13);
    const visual=options.visual||[];
    const put=(key,n,phase,geometry)=>{
      key=keyOf(key);if(!key)return;
      const list=result.get(key)||[];
      if(!list.some(t=>t.note===n))list.push({note:n,phase,geometry});
      result.set(key,list);
    };
    for(const n of notes){
      if(n.judgement||!Number.isFinite(n.time))continue;
      const dur=Math.max(0,n.duration||0),delta=at-n.time;
      if(n.type==='TOUCH'||n.type==='TOUCH_HOLD'){
        if(delta>=-.12&&delta<=dur+.13)put(n.key,n,delta<0?'即将触摸':delta>dur?'结束窗口':'触摸窗口','sensor');
      }else if(n.type==='SLIDE' && delta>=-.12&&delta<=dur+.13){
        for(const seg of pieces(n)){
          const start=seg.offset||0,len=seg.duration||0,t=delta-start;
          if(t<-.12||t>len+.13)continue;
          // Timing of individual physical sensors is not known from Simai.
          // A broad progress band is deliberately a prior, not a hit window.
          const f=clamp(t/Math.max(.04,len)),margin=clamp(.22+.12/Math.max(.15,len),.26,.56);
          const r=route({...seg,brk:!!n.brk},ring,rotation,options.visual);
          if(r){
            const samples=samplePath(r,clamp(f-margin),clamp(f+margin));
            for(const p of samples)put(zoneAt(field.project(ring,p.x,p.y),zones),n,'滑轨进行','route');
          }else{
            // Unsupported or ambiguous path: only entry/exit region priors.
            // Never draw an invented route through the middle of the screen.
            // A single active slide plus a directed, visually linked fragment
            // is weaker than a complete route, but useful when the rest is
            // occluded. Never assign fragments to competing active slides.
            if(activeSlides.length===1 && visual.length && t>=0 && t<=len){
              const graph=field.linkSlideSegments(visual);
              const indices=new Set(graph.edges.flatMap(e=>[e.from,e.to]));
              // Wi-Fi branch hypotheses need actual geometry; still label
              // as partial, never as a reconstructed complete route.
              if(seg.path==='w')for(const e of graph.branches){indices.add(e.from);indices.add(e.to);}
              for(const i of indices){
                const p=visual[i];if(!!p.brk!==!!n.brk)continue;
                for(const q of [p.local,p.localTip,p.localNotch])
                  put(zoneAt(field.project(ring,q.x,q.y),zones),n,'可见滑轨片段','visual-fragment');
              }
            }
            if(t<=.12&&/^[1-8]$/.test(seg.startKey))put('A'+seg.startKey,n,'滑轨起点','endpoint');
            if(t>=len-.16&&/^[1-8]$/.test(seg.key))put('A'+seg.key,n,'滑轨终点','endpoint');
          }
        }
      }
    }
    return result;
  }
  function estimate(targets,evidence){
    const predictions=new Map();
    for(const e of evidence){
      const key=keyOf(e.key),matches=targets.get(key);
      if(!matches?.length || e.raised || e.switchPending || !Number.isFinite(e.score))continue;
      // No contact from a chart alone, from predicted landmarks, a sleeve,
      // or a depth lift. A palm needs measured coverage of a sensor patch.
      if(e.kind==='palm' ? e.ratio<.16 || e.lifting : e.score<.43)continue;
      const weak=matches.every(t=>t.geometry==='visual-fragment'||t.geometry==='endpoint');
      const score=clamp(.48+.32*e.score+(e.down?.10:0)+(e.stable?.06:0)-(weak?.09:0));
      const next={key,score,kind:e.kind,hand:e.hand,point:e.point,
        types:[...new Set(matches.map(t=>t.note.type))],noteIds:matches.map(t=>t.note.id).filter(Boolean),
        ambiguous:matches.length>1,phase:matches.map(t=>t.phase).join('/'),
        geometry:[...new Set(matches.map(t=>t.geometry))],observed:!!e.down};
      if(!predictions.has(key)||predictions.get(key).score<score)predictions.set(key,next);
    }
    return predictions;
  }
  return {targets,estimate,pieces,route,samplePath};
})();
if(typeof module!=='undefined')module.exports=chartContact;
