'use strict';
// Map a unit square onto four image points (TL, TR, BR, BL).
function projection(image, points, width, height, pad=false) {
  const [a,b,c,d]=points;
  const cross=(x,y,u,v)=>x*v-y*u;
  const turns=points.map((p,i)=>{
    const q=points[(i+1)%4],r=points[(i+2)%4];
    return cross(q.x-p.x,q.y-p.y,r.x-q.x,r.y-q.y);
  });
  if (turns.some(v=>v<=.00001)) throw Error('请顺时针选择有面积的四边形');
  const dx=b.x-c.x,dy=b.y-c.y,ex=d.x-c.x,ey=d.y-c.y;
  const sx=a.x-b.x+c.x-d.x,sy=a.y-b.y+c.y-d.y;
  const det=cross(dx,dy,ex,ey);
  const g=cross(sx,sy,ex,ey)/det,h=cross(dx,dy,sx,sy)/det;
  const indices=new Uint32Array(width*height);
  for(let j=0;j<height;j++) for(let i=0;i<width;i++){
    const u=(i+.5)/width,v=(j+.5)/height, z=1+g*u+h*v;
    const x=((b.x-a.x+g*b.x)*u+(d.x-a.x+h*d.x)*v+a.x)/z;
    const y=((b.y-a.y+g*b.y)*u+(d.y-a.y+h*d.y)*v+a.y)/z;
    // Keep the patch scale at the frame edge. Out-of-frame samples in a
    // padded RGB typed array read as zero instead of stretching border pixels.
    if(pad && (x<0 || x>=1 || y<0 || y>=1)){
      indices[j*width+i]=0xffffffff;
      continue;
    }
    const ix=Math.max(0,Math.min(image.width-1,Math.floor(x*image.width)));
    const iy=Math.max(0,Math.min(image.height-1,Math.floor(y*image.height)));
    indices[j*width+i]=((iy-(image.top||0))*(image.stride||image.width)+ix-(image.left||0))*4;
  }
  return indices;
}
// Registration produces serializable samples; live inference keeps its
// lookup tables and scratch buffers outside the persisted camera profile.
const projections=new WeakMap();
function planFor(image,points,width,height,owner,slot){
  let slots=projections.get(owner);
  if(!slots){slots=[];projections.set(owner,slots);}
  let p=slots[slot];
  if(!p || p.w!==image.width || p.h!==image.height || p.width!==width || p.height!==height ||
      p.left!==image.left || p.top!==image.top || p.stride!==image.stride ||
      points.some((q,i)=>q.x!==p.points[i].x || q.y!==p.points[i].y)){
    p=slots[slot]={w:image.width,h:image.height,width,height,points:points.map(({x,y})=>({x,y})),
      left:image.left,top:image.top,stride:image.stride,
      indices:projection(image,points,width,height,owner.pad || owner.direct || points===owner.banner),rgb:new Uint8Array(width*height*3)};
  }
  return p;
}
function samplePatch(image, points, width=32, height=12, owner=null, slot=0) {
  // Preserve thin lettering on rotated ribbons. Sampling the four
  // subpixels before averaging also handles nonuniform perspective.
  if(owner?.banner && points===owner.banner){
    const plan=planFor(image,points,2*width,2*height,owner,slot);
    const data=plan.small??=new Uint8Array(width*height*3);
    const p=plan.indices,pixels=image.data;
    for(let y=0,j=0;y<height;y++)for(let x=0;x<width;x++){
      const k=y*4*width+x*2,a=p[k],b=p[k+1],c=p[k+2*width],d=p[k+2*width+1];
      for(let ch=0;ch<3;ch++)data[j++]=((pixels[a+ch]||0)+(pixels[b+ch]||0)+
        (pixels[c+ch]||0)+(pixels[d+ch]||0)+2)>>2;
    }
    return data;
  }
  const plan=owner && planFor(image,points,width,height,owner,slot);
  const indices=plan?plan.indices:projection(image,points,width,height);
  const data=plan?plan.rgb:new Array(indices.length*3),pixels=image.data;
  for(let i=0,j=0;i<indices.length;i++){
    const k=indices[i];
    data[j++]=pixels[k];data[j++]=pixels[k+1];data[j++]=pixels[k+2];
  }
  return data;
}
function matchRegion(image,region){
  const {indices}=planFor(image,region.points,32,12,region,0);
  const pixels=image.data,target=region.pixels;
  let error=0;
  for(let i=0,j=0;i<indices.length;i++){
    const k=indices[i];
    const r=pixels[k]-target[j++],g=pixels[k+1]-target[j++],b=pixels[k+2]-target[j++];
    error+=r*r+g*g+b*b;
  }
  return 1-Math.sqrt(error/target.length)/255;
}
function appearance(a,b) {
  let error=0;
  for(let i=0;i<a.length;i++) error+=(a[i]-b[i])**2;
  return 1-Math.sqrt(error/a.length)/255;
}
function noteCandidates(notes,time,key,grade) {
  const choices=[];
  for(const note of notes){
    if(key && note.key!==key)continue;
    const lag=time-note.time-(note.duration||0);
    let delta=Math.abs(lag);
    // TOUCH feedback can be shown at the chart time by a simulator, or
    // late on a cabinet. Only extend a keyed TOUCH, never a nearby button.
    if(key && note.type==='TOUCH' && lag>.14){
      const frames=lag*60;
      const range=grade==='GREAT'?[12,15]:grade==='GOOD'?[15,18]:
        grade==='MISS'?[18,19]:grade==='LATE'?[9,18]:null;
      if(!range)continue;
      const gap=Math.max(0,range[0]-frames,frames-range[1]);
      if(gap>3.01)continue;
      delta=gap/60;
    }
    if(delta<=.14)choices.push({note,delta});
  }
  return choices.sort((a,b)=>a.delta-b.delta);
}
function goldGrade(name){
  return name==='CRITICAL PERFECT' || name==='PERFECT' || name==='CP/P';
}
// Enable the two gold templates only at a BREAK settlement. Keep the
// head and tail of a slide independent, including same-key chords.
function breakWindow(notes,time){
  const nearby=[];
  for(const note of notes){
    const delta=Math.abs(note.time+(note.duration||0)-time);
    if(delta<=.14)nearby.push({note,delta});
  }
  nearby.sort((a,b)=>a.delta-b.delta);
  return (key,scope='all')=>{
    let nearest;
    for(const {note,delta} of nearby){
      if(key && key!==note.key)continue;
      if(scope==='slide' ? note.type!=='SLIDE' : scope==='word' && note.type==='SLIDE')continue;
      if(nearest!=null && delta-nearest>=.045)break;
      if(!note.brk)return false;
      nearest??=delta;
    }
    return nearest!=null;
  };
}
function resolveObservation(notes,time,key,confidence,grade) {
  const choices=noteCandidates(notes,time,key,grade), best=choices[0];
  const unique=best && (!best.note.judgement || best.note.assumedCritical || best.note.directionOnly) && best.delta<=.085 &&
    (!choices[1] || choices[1].delta-best.delta>=.045);
  return {choices,match:unique && confidence>=.92 ? best.note : null};
}
// Sample only bright, chromatic pixels. The region is a location, not a
// reference colour: one calibrated key can report all three feedback hues.
function feedbackColor(r,g,b){
  const hi=Math.max(r,g,b),span=hi-Math.min(r,g,b);
  if(hi<128 || span<hi*.27)return -1;
  const hue=60*(hi===r ? (g-b)/span+(g<b?6:0) : hi===g ? 2+(b-r)/span : 4+(r-g)/span);
  if(hue>=28 && hue<=68)return 0;
  if(hue>=302 && hue<=352)return 1;
  if(hue>=84 && hue<=162)return 2;
  return -1;
}
function feedbackFractions(pixels){
  const counts=[0,0,0];
  for(let i=0;i<pixels.length;i+=3){
    const color=feedbackColor(pixels[i],pixels[i+1],pixels[i+2]);
    if(color>=0)counts[color]++;
  }
  return counts.map(n=>n*3/pixels.length);
}
// COMBO digits can cover much of the centre but leave gaps between
// strokes. Require a broad run in two thirds of the 12 sampled rows.
function solidCenterFlash(pixels,index){
  const width=pixels.length/(12*3),minimum=Math.ceil(width*2/3);
  let rows=0;
  for(let y=0;y<12;y++){
    let run=0;
    for(let x=0;x<width;x++){
      const i=(y*width+x)*3;
      run=feedbackColor(pixels[i],pixels[i+1],pixels[i+2])===index?run+1:0;
      if(run>=minimum){rows++;break;}
    }
  }
  return rows>=8;
}
function detectFeedback(region,pixels,time,allowGold=true){
  const center=region.touch && /^C[12]?$/.test(region.key);
  const levels=feedbackFractions(pixels);
  const samples=center?[pixels,pixels,pixels]:null;
  const strip=center && region.context?.length===32*32*3
    ? region.context.subarray(10*32*3,22*32*3):null;
  // Simai C can light either half. Read both from the already sampled
  // 32x32 neighbourhood without duplicating the flash or the chart note.
  if(region.splitCenter && strip){
    for(const left of [1,22]){
      const side=new Uint8Array(9*12*3);
      for(let y=0;y<12;y++){
        const i=(y*32+left)*3;
        side.set(strip.subarray(i,i+27),y*27);
      }
      const local=feedbackFractions(side);
      for(let j=0;j<3;j++)if(local[j]>levels[j]){
        levels[j]=local[j];
        samples[j]=side;
      }
    }
  }
  let state=region.flash;
  // Establish a background after a seek or a gap. A persistent coloured
  // lamp must not count as a fresh hit when recognition starts.
  if(!state || time-state.last>.105 || time<state.last){
    region.flash={base:levels,last:time,index:-1,activity:-Infinity};
    return null;
  }
  if(time===state.last)return null;
  state.last=time;
  const rise=levels.map((v,i)=>Math.max(0,v-state.base[i]));
  const peak=Math.max(...rise),index=rise.indexOf(peak);
  const purity=peak/(rise[0]+rise[1]+rise[2] || 1);
  for(let i=0;i<3;i++){
    if(levels[i]<state.base[i])state.base[i]=levels[i];
    else if(rise[i]<.05)state.base[i]+=.15*rise[i];
  }
  if(peak>=.04)state.activity=time;
  // Touch zones contain moving coloured sprites. Only accept broad,
  // clean pink/green feedback once the sprite has disappeared.
  // Compare the core with its wider neighbourhood to reject full-screen
  // colour changes and broad camera lighting effects. Also compare the
  // middle strip alone: a horizontal HUD bar leaves the corners dark.
  if(region.touch && (region.sprite || index===0 || peak<.24 || purity<.82 ||
     (center && (peak<.45 || !solidCenterFlash(samples[index],index))) ||
     (strip && levels[index]-feedbackFractions(strip)[index]<.14) ||
     (region.context && levels[index]-feedbackFractions(region.context)[index]<.10))){
    state.index=-1;state.sent=false;
    return null;
  }
  if(peak<.075 || purity<.68){
    if(!state.sent || ++state.blank>=2)state.index=-1;
    return null;
  }
  // A single dark frame between two same-colour hits is common at 30 fps.
  // Require a fresh two-frame rise, not just a continuously lit button.
  const retrigger=region.banner && state.sent && state.blank && time-state.onset>=.06;
  state.blank=0;
  const score=Math.min(.99,.8+peak*.95,.62+.38*purity);
  if(index!==state.index || retrigger){
    Object.assign(state,{index,onset:time,score,sent:false,allowGold});
    return null;
  }
  if(state.sent)return null;
  state.sent=true;
  // Still track lamp activity so an ignored flash can't look like a MISS.
  if(index===0 && !state.allowGold)return null;
  return {grade:['CP/P','GREAT','GOOD'][index],time:state.onset,score:Math.min(state.score,score)};
}
if(typeof module!=='undefined') module.exports={samplePatch,matchRegion,appearance,resolveObservation,breakWindow,goldGrade,detectFeedback,feedbackFractions};
