'use strict';

// Count from the first click through the full duration of the last beat.
// The simai &first offset is already included in the chart's note times.
function countSettings(data){
  const tempos=data.tempos||[];
  const initial=tempos.filter(t=>t.time===tempos[0]?.time).at(-1);
  return {count:data.clockCount??4,bpm:initial?.bpm??data.bpm};
}
function countEnd(clicks,count,bpm,reference=null){
  if(!Number.isInteger(count)||count<2||count>16||!(bpm>=30 && bpm<=480))return null;
  const period=60/bpm,tolerance=Math.min(.045,period*.145);
  let best=null,bestCost=Infinity;
  for(const first of clicks){
    if(reference!=null && Math.abs(first.time+count*period-reference)>Math.min(period*.48,.25))continue;
    const ends=[first.time+count*period];
    for(let i=1;i<count;i++){
      const target=first.time+i*period;
      const match=clicks.filter(p=>Math.abs(p.time-target)<=tolerance &&
        p.level>=first.level*.22 && p.level<=first.level*4.5 &&
        (i===1 || Math.abs(p.tone-first.tone)<.65))
        .sort((a,b)=>Math.abs(a.time-target)-Math.abs(b.time-target))[0];
      if(!match){
        // Both ends must actually be heard. Only bridge one interior beat.
        if(i===count-1 || count<4 || ends.length!==i){ends.length=0;break;}
        continue;
      }
      ends.push(match.time+(count-i)*period);
    }
    if(ends.length<count-1 || !ends.length)continue;
    ends.sort((a,b)=>a-b);
    const n=ends.length,end=(ends[Math.floor(n/2)]+ends[Math.floor((n-1)/2)])/2;
    const spread=ends.at(-1)-ends[0];
    if(n<count && (spread>Math.min(.022,tolerance) || reference!=null && Math.abs(end-reference)>.09))continue;
    const cost=(reference==null?0:Math.abs(end-reference))+.25*spread+(count-n)*.05;
    if(cost<bestCost){bestCost=cost;best=end;}
  }
  return best;
}

class ClickDetector{
  constructor(){this.clear();}
  clear(){
    this.peaks=[];this.levels=[];this.prev=0;this.last=null;
    this.energy=0;this.diff=0;this.samples=0;this.previousLevel=0;
  }
  feed(raw,rate,end){
    const start=end-raw.length/rate;
    if(this.last!==null && Math.abs(start-this.last)>.12)this.clear();
    this.last=end;
    const size=Math.round(rate*.005);
    let added=false;
    for(let i=0;i<raw.length;i++){
      const x=raw[i];
      this.energy+=x*x;this.diff+=(x-this.prev)**2;this.prev=x;
      if(++this.samples<size)continue;
      const time=start+(i+1-size)/rate;
      const level=Math.sqrt((this.energy+.65*this.diff)/size);
      const tone=Math.sqrt(this.diff/(this.energy+1e-9));
      const sorted=this.levels.slice().sort((a,b)=>a-b);
      const floor=sorted[Math.floor(sorted.length*.5)]||0;
      if(level>Math.max(this.levels.length<6 ? .006 : .003,floor*2.25,this.previousLevel*1.5) &&
         time-(this.peaks.at(-1)?.time??-Infinity)>.09){
        this.peaks.push({time,level,tone});added=true;
      }
      this.previousLevel=level;
      this.levels.push(level);if(this.levels.length>24)this.levels.shift();
      this.energy=0;this.diff=0;this.samples=0;
    }
    while(this.peaks.length && end-this.peaks[0].time>45)this.peaks.shift();
    return added;
  }
}
if(typeof module!=='undefined')module.exports={countSettings,countEnd,ClickDetector};
