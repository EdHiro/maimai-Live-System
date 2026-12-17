'use strict';

// Only moving lane objects are independent of the currently loaded chart.
// Touch patches and slide endpoints are sampled at expected chart positions.
class ChartComparison {
  constructor(candidates){
    this.candidates=candidates;
    this.observations=[];
  }
  observe(obj,arrival){
    const {key,type,star,tap,brk}=obj;
    if(!Number.isFinite(arrival) || !/^[1-8]$/.test(key) || !['TAP','HOLD'].includes(type))return;
    // A lost track may reappear before reaching the judgement line.
    if(this.observations.some(o=>o.key===key && Math.abs(o.arrival-arrival)<.065))return;
    this.observations.push({key,type,star,tap,brk,arrival});
  }
  compare(time){
    const seen=this.observations=this.observations.filter(o=>o.arrival>=time-16).slice(-80);
    const ranked=this.candidates.map(candidate=>{
      const used=new Set(),times=[];
      let score=0;
      for(const o of seen){
        const at=o.arrival-candidate.offset;
        let closest=null,error=.085;
        // Simai notes are time-sorted. Search only the 170 ms window even
        // for a large library and a playback position near the end.
        const notes=candidate.chart.notes;
        let lo=0,hi=notes.length;
        while(lo<hi){
          const mid=(lo+hi)>>>1;
          if(notes[mid].time<at-.085)lo=mid+1;
          else hi=mid;
        }
        for(let i=lo;i<notes.length && notes[i].time<=at+.085;i++){
          const n=notes[i];
          if(n.key!==o.key || n.type!==o.type || used.has(n))continue;
          if(o.star && !n.star || o.brk && !n.brk ||
             o.tap && (n.star || !!n.brk!==!!o.brk))continue;
          const delta=Math.abs(n.time-at);
          if(delta<error){closest=n;error=delta;}
        }
        if(!closest)continue;
        used.add(closest);
        times.push(closest.time);
        score+=1-.4*error/.085;
      }
      times.sort((a,b)=>a-b);
      return {candidate,hits:used.size,score,span:times.at(-1)-times[0],
        windows:new Set(times.map(t=>Math.round(t*10))).size};
    }).sort((a,b)=>b.score-a.score);
    const [best,next]=ranked;
    const confirmed=best && best.hits>=7 && best.windows>=5 && best.span>=1.4 &&
      best.hits>=seen.length*.72 && (!next || best.hits-next.hits>=3 &&
        best.score-next.score>=Math.max(2.2,best.score*.2));
    return {best,next,total:seen.length,winner:confirmed?best.candidate:null};
  }
}
if(typeof module!=='undefined')module.exports={ChartComparison};
