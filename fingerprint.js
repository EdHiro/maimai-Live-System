'use strict';
// Five spectral peaks. Times are window centres.
const fpRate=8000, fpSize=1024, fpHop=400;
const fpWindow=Float64Array.from({length:fpSize},(_,i)=>.5-.5*Math.cos(2*Math.PI*i/(fpSize-1)));
const fpReverse=Uint16Array.from({length:fpSize},(_,i)=>parseInt(i.toString(2).padStart(10,'0').split('').reverse().join(''),2));
const fpCos=Float64Array.from({length:512},(_,i)=>Math.cos(-2*Math.PI*i/fpSize));
const fpSin=Float64Array.from({length:512},(_,i)=>Math.sin(-2*Math.PI*i/fpSize));
function frameHashes(samples,start) {
  const re=new Float64Array(fpSize),im=new Float64Array(fpSize);
  let energy=0;
  for(let i=0;i<fpSize;i++){
    const v=samples[start+i]*fpWindow[i]; re[fpReverse[i]]=v; energy+=v*v;
  }
  if(energy<.0001)return [];
  for(let size=2;size<=fpSize;size*=2){
    const half=size/2,step=fpSize/size;
    for(let base=0;base<fpSize;base+=size)for(let j=0;j<half;j++){
      const a=base+j,b=a+half,k=j*step;
      const r=re[b]*fpCos[k]-im[b]*fpSin[k],v=re[b]*fpSin[k]+im[b]*fpCos[k];
      re[b]=re[a]-r; im[b]=im[a]-v; re[a]+=r; im[a]+=v;
    }
  }
  const bounds=[10,29,63,119,230,465],peaks=[];
  for(let band=0;band<5;band++){
    let best=bounds[band],max=-1;
    for(let k=best;k<bounds[band+1];k++){
      const power=re[k]**2+im[k]**2;
      if(power>max){best=k;max=power;}
    }
    peaks.push(Math.round(best/2));
  }
  // The three contiguous triples all share the middle band. Two coarser
  // alternatives skip it so commentary cannot erase every match at once.
  const hashes=[0,1,2].map(i=>i*16777216+peaks[i]*65536+peaks[i+1]*256+peaks[i+2]);
  const coarse=peaks.map(p=>Math.floor(p/2));
  hashes.push(3*16777216+coarse[0]*65536+coarse[1]*256+coarse[3],
              4*16777216+coarse[1]*65536+coarse[3]*256+coarse[4]);
  return hashes;
}
function indexAudio(samples) {
  const index=new Map();
  for(let s=0;s+fpSize<=samples.length;s+=fpHop/2){
    for(const hash of frameHashes(samples,s)){
      if(!index.has(hash))index.set(hash,[]);
      const hits=index.get(hash);
      if(hits.length<81)hits.push((s+fpSize/2)/fpRate);
    }
  }
  return index;
}
function identifyAudio(library,frames){
  if(frames.length<28)return null;
  const active=frames.filter(f=>f.hashes.length).length;
  if(active<18)return null;
  const candidates=[];
  for(const track of library){
    const votes=new Map();
    for(let i=0;i<frames.length;i++){
      const {hashes,time}=frames[i];
      for(const h of hashes){
        const hits=track.index.get(h);
        if(!hits || hits.length>80)continue;
        for(const ref of hits){
          const offset=time-ref, bin=Math.round(offset*40);
          for(let near=bin-2;near<=bin+2;near++){
            let bucket=votes.get(near);
            if(!bucket){
              bucket={weight:0,last:-1,offsets:[],times:[]};
              votes.set(near,bucket);
            }
            const distance=Math.abs(near/40-offset);
            const weight=1-distance*12;
            if(bucket.last!==i){
              bucket.last=i;bucket.times.push(time);bucket.offsets.push(offset);
              bucket.weight+=weight;bucket.current=weight;
            }else if(weight>bucket.current){
              bucket.weight+=weight-bucket.current;bucket.current=weight;
              bucket.offsets[bucket.offsets.length-1]=offset;
            }
          }
        }
      }
    }
    let bin,best;
    for(const [key,bucket] of votes)if(!best || bucket.weight>best.weight){bin=key;best=bucket;}
    if(!best || best.times.length<10)continue;
    let rival=0;
    for(const [key,bucket] of votes)if(Math.abs(key-bin)>5)rival=Math.max(rival,bucket.times.length);
    const offsets=best.offsets.slice().sort((a,b)=>a-b);
    const offset=offsets[Math.floor(offsets.length/2)];
    const times=best.times.filter((t,i)=>Math.abs(best.offsets[i]-offset)<=.04);
    const sections=new Set(times.map(t=>Math.floor((t-times[0])/.4)));
    candidates.push({track,offset,score:best.times.length,consistent:times.length,
      span:times.at(-1)-times[0],sections:sections.size,last:times.at(-1),rival});
  }
  candidates.sort((a,b)=>b.score-a.score);
  const best=candidates[0];
  if(!best)return null;
  // An ST and DX chart can share the same recording. Keep each edition's
  // own zero, but still reject unrelated songs and ambiguous time offsets.
  const sameSong=c=>c===best || (best.track.song?.songKey && c.track.song?.songKey===best.track.song.songKey);
  const other=candidates.find(c=>!sameSong(c))?.score || 0;
  // A sparse match needs a clearer lead AND more precise offsets. Silence,
  // repeated beats, a single loud effect or a stale excerpt cannot lock.
  function reliable(c){
    if(c.score<18 || c.span<.9 || c.sections<3 || frames.at(-1).time-c.last>1.15)return false;
    const rival=Math.max(c.rival,other);
    const strong=c.score>=active*.52 && c.score>=1.45*rival && c.consistent>=c.score*.6;
    const sparse=c.score>=active*.26 && c.score>=2*rival && c.consistent>=c.score*.8;
    return strong || sparse;
  }
  if(!reliable(best))return null;
  const variants=candidates.filter(c=>sameSong(c) && c.score>=best.score/1.45 && reliable(c));
  return {...best,variants};
}
if(typeof module!=='undefined')module.exports={frameHashes,indexAudio,identifyAudio};
