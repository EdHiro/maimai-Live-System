'use strict';
// The judgement circle becomes an ellipse in an oblique camera view.
// All coordinates inside the detector are pixels or fractions of its radius.
const playfield=(()=>{
  const tau=2*Math.PI;
  function fit(points){
    if(points.length<5)return null;
    let u=0,v=0;
    for(const p of points){u+=p.x;v+=p.y;}
    u/=points.length;v/=points.length;
    const m=Array.from({length:5},()=>new Float64Array(6));
    for(const p of points){
      const x=(p.x-u)/100,y=(p.y-v)/100,row=[x*x,2*x*y,y*y,x,y,1];
      for(let i=0;i<5;i++)for(let j=0;j<=5;j++)m[i][j]+=row[i]*row[j];
    }
    for(let i=0;i<5;i++){
      let k=i;
      for(let j=i+1;j<5;j++)if(Math.abs(m[j][i])>Math.abs(m[k][i]))k=j;
      [m[i],m[k]]=[m[k],m[i]];
      const pivot=m[i][i];
      if(Math.abs(pivot)<1e-9)return null;
      for(let j=i;j<=5;j++)m[i][j]/=pivot;
      for(let r=0;r<5;r++)if(r!==i){
        const f=m[r][i];
        for(let j=i;j<=5;j++)m[r][j]-=m[i][j]*f;
      }
    }
    const [a,b,c,d,e]=m.map(row=>row[5]),det=a*c-b*b;
    if(det<=0 || a<0)return null;
    const dx=(b*e-c*d)/(2*det),dy=(b*d-a*e)/(2*det);
    const s=Math.sqrt(det),scale=100*Math.sqrt((1-(dx*d+dy*e)/2)/(a+c+2*s))/s;
    return {x:u+100*dx,y:v+100*dy,xx:(c+s)*scale,xy:-b*scale,yy:(a+s)*scale};
  }
  function locate(frame,angle,r=1){
    const x=r*Math.cos(angle),y=r*Math.sin(angle);
    return {x:frame.x+frame.xx*x+frame.xy*y,y:frame.y+frame.xy*x+frame.yy*y};
  }
  function ridges({width:w,height:h,data}){
    const lum=new Uint8Array(w*h),peaks=new Uint8Array(w*h);
    for(let i=0;i<lum.length;i++)lum[i]=(data[4*i]+2*data[4*i+1]+data[4*i+2])>>2;
    const step=Math.max(3,Math.round(Math.min(w,h)/120));
    let count=0;
    for(let y=step;y<h-step;y++)for(let x=step;x<w-step;x++){
      const i=y*w+x,g=lum[i],r=data[4*i],b=data[4*i+2];
      if(g<97 || r<g*.87 || b<g*.48 || b>g*1.28)continue;
      const base=Math.min(Math.max(lum[i-step],lum[i+step]),Math.max(lum[i-step*w],lum[i+step*w]));
      if(g-base>=34){peaks[i]=g-base;count++;}
    }
    return {peaks,w,h,lum,density:count/(w*h)};
  }
  function arcs({peaks,w,h}){
    const list=[],seen=new Uint8Array(w*h);
    for(let i=0;i<peaks.length;i++){
      if(!peaks[i] || seen[i])continue;
      const q=[i],pts=[];
      let l=w,r=0,t=h,b=0;
      seen[i]=1;
      for(let j=0;j<q.length;j++){
        const k=q[j],x=k%w,y=k/w|0;
        l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,y);b=Math.max(b,y);
        pts.push({x,y});
        for(let a=k-w;a<=k+w;a+=w)for(let p=a-1;p<=a+1;p++){
          if(!seen[p] && peaks[p]){seen[p]=1;q.push(p);}
        }
      }
      const span=Math.hypot(r-l,b-t);
      if(span>Math.min(w,h)*.04 && r-l>=4 && b-t>=4 && pts.length<span*14)list.push({pts,span,l,t,r,b});
    }
    return list.sort((a,b)=>b.span-a.span);
  }
  function support(e,{w,h,peaks},steps,refine){
    const small=Math.min(w,h);
    if(!e || e.x<0 || e.x>=w || e.y<0 || e.y>=h)return 0;
    const axis=Math.hypot(e.xx-e.yy,2*e.xy),major=(e.xx+e.yy+axis)/2,minor=major-axis;
    if(minor<small*.10 || major<small*.16 || major>small*.92 || minor<.42*major)return 0;
    const radius=Math.max(2,Math.round(major*.018));
    let inside=0,total=0;
    for(let k=0;k<steps;k++){
      const pos=locate(e,k*tau/steps),x=Math.round(pos.x),y=Math.round(pos.y);
      if(x<radius || x>=w-radius || y<radius || y>=h-radius)continue;
      inside++;
      const dx=(pos.x-e.x)/major,dy=(pos.y-e.y)/major;
      let best=0,point;
      for(let j=-radius;j<=radius;j++){
        const px=Math.round(pos.x+j*dx),py=Math.round(pos.y+j*dy);
        const value=Math.min(1,peaks[py*w+px]/65)*(1-.42*Math.abs(j)/radius);
        if(value>best){best=value;point={x:px,y:py};}
      }
      if(point && refine)refine.push(point);
      total+=best;
    }
    return inside<steps*.42?0:total/inside;
  }
  // The eight registration dots are thicker than the connecting line.
  // Vote for their phase modulo one sector, ignoring missing/covered dots.
  function orientation(e,{w,h,lum}){
    const size=(e.xx+e.yy)/2,step=Math.max(1.4,size*.017);
    const scores=[];
    for(let i=0;i<360;i++){
      const a=i*tau/360;
      let score=0;
      for(const t of [-1,1]){
        const {x,y}=locate(e,a,1+t*step/size);
        const px=Math.round(x),py=Math.round(y);
        if(px>=0 && px<w && py>=0 && py<h)score+=Math.max(0,lum[py*w+px]-105);
      }
      scores.push(score);
    }
    const votes=scores.map((_,i)=>{
      let vote=0;
      for(let t=-3;t<=3;t++){
        const k=360+i+t;
        const peak=scores[k%360]-.5*(scores[(k-4)%360]+scores[(k+4)%360]);
        vote=Math.max(vote,Math.min(160,peak)*(1-Math.abs(t)*.23));
      }
      return vote;
    });
    // Perspective shifts the centre of the playing surface away from
    // the ellipse centre. Fit the angular displacement of all eight dots.
    let best=200,result={phase:0,dx:0,dy:0};
    for(let phase=-22;phase<=22;phase++){
      const keys=Array.from({length:8},(_,i)=>{
        const a=phase+22.5+i*45;
        return {a,x:-Math.sin(a*tau/360),y:Math.cos(a*tau/360)};
      });
      for(let dx=-12;dx<=12;dx+=2)for(let dy=-12;dy<=12;dy+=2){
        let total=-6*Math.hypot(dx,dy);
        for(const k of keys)total+=votes[Math.round(360+k.a+k.x*dx+k.y*dy)%360];
        if(total>best){best=total;result={phase,dx:dx*tau/360,dy:dy*tau/360};}
      }
    }
    return result;
  }
  // Opposite ends of parallel chords on a direct capture
  // share a midpoint coordinate even if other parts of the circle vanish.
  function directRing({lum,w,h},hint,channel='luma'){
    const size=Math.min(w,h),minR=size*.16,maxR=size*.68;
    const gap=Math.max(3,Math.round(size*.012)),stride=Math.max(1,Math.floor(size/300));
    const edges=[];
    function centers(n,lines,step,pitch){
      const votes=new Float32Array(n);
      for(let line=0;line<lines;line+=stride){
        const hits=[];
        for(let p=gap,i=line*pitch+gap*step;p<n-gap;p++,i+=step){
          if(lum[i]<lum[i-step] || lum[i]<=lum[i+step] || lum[i]-lum[i+gap*step]<13)continue;
          // Measure from both edges of a flat stroke. Wide skins can
          // cover the whole contrast window at its trailing edge.
          let start=p;
          while(start>gap && start>p-gap*3 && Math.abs(lum[i-(p-start+1)*step]-lum[i])<=3)start--;
          const a=lum[i]-Math.max(lum[i-(gap+p-start)*step],lum[i+gap*step]);
          if(a<13)continue;
          hits.push({p:(start+p)/2,weight:Math.min(1,a/55)});
        }
        if(hits.length>28)hits.sort((a,b)=>b.weight-a.weight).length=28;
        for(let i=0;i<hits.length;i++){
          const {p,weight}=hits[i];
          edges.push(step===1?[p,line,weight]:[line,p,weight]);
          for(let j=0;j<i;j++){
            const q=hits[j].p;
            if(Math.abs(p-q)<minR || Math.abs(p-q)>maxR*2)continue;
            votes[Math.round((p+q)/2)]+=Math.min(weight,hits[j].weight);
          }
        }
      }
      const result=[(n-1)/2];
      for(let k=0;k<3;k++){
        let top=0,pos=0;
        for(let i=1;i<n-1;i++){
          const v=votes[i-1]+votes[i]+votes[i+1];
          if(v>top){top=v;pos=i;}
        }
        if(top<5)break;
        const sum=votes[pos-1]+votes[pos]+votes[pos+1];
        const center=pos+(votes[pos+1]-votes[pos-1])/sum;
        if(!result.some(v=>Math.abs(v-center)<.5))result.push(center);
        votes.fill(0,Math.max(0,pos-5),pos+6);
      }
      return result;
    }
    const xs=centers(w,h,1,w),ys=centers(h,w,w,1);
    if(edges.length<32)return null;
    const radii=new Float32Array(Math.ceil(maxR)+3);
    let best=null,rank=0;
    for(const x of xs)for(const y of ys){
      const dist=hint?Math.hypot(x-hint.x*w,y-hint.y*h):0;
      if(dist>maxR*.55)continue;
      radii.fill(0);
      for(const [u,v,weight] of edges){
        const r=Math.round(Math.sqrt((u-x)**2+(v-y)**2));
        if(r>=minR && r<=maxR)radii[r]+=weight;
      }
      for(let k=0;k<3;k++){
        let total=0,r=0;
        for(let j=Math.ceil(minR);j<=maxR;j++){
          const s=radii[j-1]+radii[j]+radii[j+1];
          if(s>total){total=s;r=j;}
        }
        if(total<16)break;
        const radius=r+(radii[r+1]-radii[r-1])/total;
        radii.fill(0,Math.max(0,r-5),r+6);
        if(dist>radius*.55)continue;
        const e={x,y,xx:radius,yy:radius,xy:0,phase:0,dx:0,dy:0,width:w,height:h,direct:true,channel};
        const {score,dots}=outlineSupport(e,lum,1);
        // Dots are optional. Without them require arcs in most sectors
        // and a playfield-sized radius rather than a passing TAP ring.
        if(score<.4 || (dots<3 && (radius<size*.26 || score<.54)))continue;
        const weight=score+dots*.045+radius/size*.15-dist/radius*.35;
        if(weight>rank){rank=weight;best={...e,score,dots};}
      }
    }
    return best;
  }
  function outlineSupport(e,data,channels){
    const {x,y,xx:r,width:w,height:h}=e;
    // Average along the tangent. An isolated bright pixel on a noisy
    // video background cannot provide support for a continuous arc.
    const read=(a,d)=>{
      const c=Math.cos(a),s=Math.sin(a);
      let sum=0;
      for(let j=-2;j<=2;j++){
        const u=Math.round(x+d*c-j*s),v=Math.round(y+d*s+j*c);
        if(u<0 || v<0 || u>=w || v>=h)return NaN;
        const i=(u+v*w)*channels;
        sum+=channels===1?data[i]:e.channel==='bright'?Math.max(data[i],data[i+1],data[i+2]):
          e.channel==='dark'?255-Math.min(data[i],data[i+1],data[i+2]):(data[i]+2*data[i+1]+data[i+2])/4;
      }
      return sum/5;
    };
    let seen=0,inside=0,dots=0,brightness=0;
    const sectors=new Uint8Array(8);
    const offset=Math.max(3,r*.038);
    for(let i=0;i<96;i++){
      const a=i*tau/96;
      const inner=read(a,r-offset),outer=read(a,r+offset),bg=Math.max(inner,outer);
      if(!Number.isFinite(bg))continue;
      inside++;
      const center=read(a,r);
      brightness+=Math.min(60,Math.max(-60,center-(inner+outer)/2));
      const line=(center+Math.max(read(a,r-1),center,read(a,r+1)))*.5;
      if(line>=bg+14){seen++;sectors[Math.floor(i/12)]++;}
      if(i%12!==6)continue;
      // A dot extends to both sides of the line. Compare each side to
      // adjacent sections of the ring to cancel the background artwork.
      let contrast=0;
      for(const dir of [-1,1]){
        const d=r+dir*Math.max(1.7,r*.018);
        contrast+=read(a,d)-(read(a-.055,d)+read(a+.055,d))/2;
      }
      if(contrast>38 && line>bg+14)dots++;
    }
    const spread=sectors.filter(n=>n>=2).length;
    return {score:inside<40 || brightness<inside*9 || spread<5?0:seen/inside,dots};
  }
  // A grid defines sampling positions only. It is not evidence of a hit
  // or of a visible ring. Bounds are normalized to the source video.
  function directGrid({width:w,height:h},hint,bounds){
    const [l,t,r,b]=bounds||[0,0,1,1];
    const x=w*(!bounds && hint?hint.x:(l+r)/2),y=h*(!bounds && hint?hint.y:(t+b)/2);
    const radius=bounds?Math.min((r-l)*w,(b-t)*h)/2:
      Math.max(.28*Math.min(w,h),Math.min(x,w-x,y,h-y)*.98);
    return {x,y,xx:radius,yy:radius,xy:0,phase:0,dx:0,dy:0,width:w,height:h,
      direct:true,grid:bounds?'manual':'estimated'};
  }
  function detect(image,hint,mode='auto'){
    const map=ridges(image);
    if(mode!=='camera' && mode!=='pov'){
      const direct=directRing(map,hint);
      if(direct)return direct;
      // Saturated blue and dark skins may have no positive luma ridge.
      const lum=new Uint8Array(map.lum.length),d=image.data;
      for(const channel of ['bright','dark']){
        for(let i=0,j=0;i<lum.length;i++,j+=4){
          lum[i]=channel==='bright'?Math.max(d[j],d[j+1],d[j+2]):255-Math.min(d[j],d[j+1],d[j+2]);
        }
        const alt=directRing({...map,lum},hint,channel);
        if(alt)return alt;
      }
      if(mode==='direct')return null;
    }
    // On dense static the ellipse search can find a nearby peak in every
    // direction by chance, even though no registration dots are visible.
    if(map.density>.22)return null;
    const groups=arcs(map).slice(0,32).map(({pts})=>
      pts.filter((_,i)=>i%Math.ceil(pts.length/80)===0));
    let best=null,rank=0;
    for(let i=0;i<groups.length;i++)for(let j=i;j<groups.length;j++){
      let e=fit(i===j?groups[i]:groups[i].concat(groups[j]));
      if(support(e,map,64)<.45)continue;
      const inliers=[];
      support(e,map,180,inliers);
      e=fit(inliers);
      const score=support(e,map,180);
      if(score<.57)continue;
      const dist=hint?Math.hypot(e.x-hint.x*map.w,e.y-hint.y*map.h)/Math.max(e.xx,e.yy):0;
      if(dist>.55)continue;
      const weight=score+(e.xx+e.yy)/Math.min(map.w,map.h)*.10-dist*.3;
      if(weight>rank){rank=weight;best={...e,score,width:map.w,height:map.h};}
    }
    if(!best && mode==='pov'){
      const circle=directRing(map,hint);
      if(circle)best={...circle,direct:false};
    }
    if(best){
      Object.assign(best,orientation(best,map));
      if(mode==='pov')best.pov=true;
    }
    return best;
  }
  // POV footage is head-mounted: the playfield can translate, roll and change
  // scale quickly. Track from a velocity-predicted ellipse, use a wide-to-narrow
  // radial search, reject outliers, then smooth the accepted geometry.
  function followPov({data,width:w,height:h},prev,time){
    const radius=(prev.xx+prev.yy)/2;
    if(!Number.isFinite(radius) || radius<12)return null;
    const stamp=Number.isFinite(time)?time:(Number.isFinite(prev.povTime)?prev.povTime:0);
    const dt=Number.isFinite(prev.povTime)?Math.max(0,Math.min(.28,stamp-prev.povTime)):0;
    const vx=Number.isFinite(prev.povVx)?prev.povVx:0;
    const vy=Number.isFinite(prev.povVy)?prev.povVy:0;
    const maxLead=radius*.16;
    const leadX=Math.max(-maxLead,Math.min(maxLead,vx*dt));
    const leadY=Math.max(-maxLead,Math.min(maxLead,vy*dt));
    const seed={...prev,x:prev.x+leadX,y:prev.y+leadY};
    const light=(x,y)=>{
      x=Math.round(x);y=Math.round(y);
      if(x<0 || x>=w || y<0 || y>=h)return NaN;
      const i=(y*w+x)*4;
      return (data[i]+2*data[i+1]+data[i+2])*.25;
    };
    let e=seed,allPoints=[],allSectors=new Set();
    for(const [range,contrastMin,penalty] of [[.24,13,.16],[.065,11,.22]]){
      const pts=[],sectors=new Set(),band=Math.ceil(radius*range);
      const step=Math.max(2,Math.round(radius*(range>.1?.022:.016)));
      for(let i=0;i<128;i++){
        const p=locate(e,tau*i/128),dx=(p.x-e.x)/radius,dy=(p.y-e.y)/radius;
        const sample=j=>light(p.x+dx*j,p.y+dy*j);
        let best=contrastMin,at=0;
        for(let j=-band;j<=band;j++){
          const level=sample(j),inner=sample(j-step),outer=sample(j+step);
          if(!Number.isFinite(level+inner+outer) || level<48)continue;
          const contrast=level-Math.max(inner,outer);
          // Do not require a fixed absolute brightness: exposure and display
          // brightness vary between headsets/cameras. Local edge contrast is
          // the primary cue, with a weak brightness preference as tie-breaker.
          const score=contrast+Math.max(0,level-86)*.025-penalty*Math.abs(j);
          if(score>best){best=score;at=j;}
        }
        if(best<=contrastMin)continue;
        pts.push({x:p.x+dx*at,y:p.y+dy*at});
        sectors.add(i>>4);
      }
      if(pts.length<30 || sectors.size<5)return null;
      const fitted=fit(pts);
      if(!fitted || !Object.values(fitted).every(Number.isFinite))return null;
      // A few bright notes or reflections can be stronger than the ring.
      // Keep only samples close to the fitted ellipse and refit once.
      const det=fitted.xx*fitted.yy-fitted.xy*fitted.xy;
      if(!(det>1e-6))return null;
      const inliers=pts.filter(p=>{
        const x=p.x-fitted.x,y=p.y-fitted.y;
        const u=(fitted.yy*x-fitted.xy*y)/det;
        const v=(fitted.xx*y-fitted.xy*x)/det;
        return Math.abs(Math.hypot(u,v)-1)*radius<=Math.max(3,radius*.065);
      });
      const inlierSectors=new Set(inliers.map(p=>{
        const a=Math.atan2((p.y-fitted.y)/Math.max(1,fitted.yy),(p.x-fitted.x)/Math.max(1,fitted.xx));
        return Math.floor((a+Math.PI)*8/Math.PI/2);
      }));
      if(inliers.length>=28 && inlierSectors.size>=5){
        const refined=fit(inliers);
        if(refined && Object.values(refined).every(Number.isFinite))Object.assign(fitted,refined);
      }
      allPoints=inliers.length?inliers:pts;
      allSectors=sectors;
      const shift=Math.hypot(fitted.x-seed.x,fitted.y-seed.y);
      const shapeShift=Math.hypot(fitted.xx-seed.xx,fitted.yy-seed.yy,fitted.xy-seed.xy);
      if(shift>radius*.31 || shapeShift>radius*.25)return null;
      e={...e,...fitted};
    }
    if(!visible({width:w,height:h,data},e))return null;
    // Estimate roll from the eight thicker marks. Keep the previous sector
    // ordering and apply a deadband so a one-frame glare cannot rotate zones.
    let best=0,phase=seed.phase||0;
    for(let delta=-8;delta<=8;delta++){
      let sum=0,votes=0;
      for(let k=0;k<8;k++){
        const a=(seed.phase+delta+22.5+45*k)*tau/360;
        const read=(angle,r)=>{
          const p=project(e,r*Math.cos(angle),r*Math.sin(angle));
          return light(p.x*w,p.y*h);
        };
        let weight=0;
        for(const r of [.981,1.019]){
          const contrast=read(a,r)-.5*(read(a-.08,r)+read(a+.08,r));
          if(contrast>24)weight+=Math.min(contrast,100);
        }
        if(weight>0){sum+=weight;votes++;}
      }
      const score=sum-8*Math.abs(delta);
      if(votes>=3 && score>best){best=score;phase=seed.phase+delta;}
    }
    const phaseDelta=Math.max(-8,Math.min(8,phase-(seed.phase||0)));
    const phaseAlpha=Math.abs(phaseDelta)<1.1?.22:.58;
    const nextPhase=(seed.phase||0)+phaseDelta*phaseAlpha;
    // Geometry smoothing suppresses frame-to-frame wobble while retaining
    // most of a real head movement. A larger displacement gets a faster alpha.
    const displacement=Math.hypot(e.x-seed.x,e.y-seed.y);
    const alpha=Math.max(.82,Math.min(.92,.82+displacement/Math.max(1,radius*.5)*.10));
    const smoothed={
      x:seed.x+(e.x-seed.x)*alpha,
      y:seed.y+(e.y-seed.y)*alpha,
      xx:seed.xx+(e.xx-seed.xx)*alpha,
      xy:seed.xy+(e.xy-seed.xy)*alpha,
      yy:seed.yy+(e.yy-seed.yy)*alpha
    };
    const elapsed=dt>0?dt:0;
    const measuredX=elapsed?(smoothed.x-prev.x)/elapsed:0;
    const measuredY=elapsed?(smoothed.y-prev.y)/elapsed:0;
    const velocityLimit=Math.max(80,radius*5.5);
    const speed=Math.hypot(measuredX,measuredY);
    const scale=speed>velocityLimit?velocityLimit/speed:1;
    const confidence=Math.max(0,Math.min(1,(allPoints.length/128)*(.65+allSectors.size/20)));
    return {...prev,...smoothed,phase:nextPhase,pov:true,povTime:stamp,
      povVx:elapsed?measuredX*scale*.62+vx*.38:vx,
      povVy:elapsed?measuredY*scale*.62+vy*.38:vy,
      povConfidence:confidence,povHeld:false};
  }
  // A short lock hold bridges a hand occlusion or one bad fit. The held
  // geometry is for continuity only; callers must suppress judgement OCR
  // until a fresh POV fit returns.
  function canHoldPov(prev,time,maxAge=.22){
    return !!prev?.pov && Number.isFinite(prev.povTime) && Number.isFinite(time) &&
      time>=prev.povTime && time-prev.povTime<=maxAge;
  }
  function project(e,x,y){
    const d=e.dx*x+e.dy*y,s=Math.sqrt(1-e.dx*e.dx-e.dy*e.dy);
    const u=(s*x+e.dx*(1+d/(1+s)))/(1+d),v=(s*y+e.dy*(1+d/(1+s)))/(1+d);
    return {x:(e.x+e.xx*u+e.xy*v)/e.width,y:(e.y+e.xy*u+e.yy*v)/e.height};
  }
  function geometry(e,rotation=0,radius=1.34){
    const roll=(e.phase+rotation)*tau/360;
    return Array.from({length:8},(_,i)=>{
      const a=roll+(i-1.5)*tau/8,c=Math.cos(a),s=Math.sin(a);
      const at=(t,r)=>project(e,c*r-s*t,s*r+c*t);
      const box=(w,r,h)=>[at(-w,r+h),at(w,r+h),at(w,r-h),at(-w,r-h)];
      const key=String(i+1),center=at(0,1);
      const inside=pts=>pts.every(p=>p.x>=0 && p.x<=1 && p.y>=0 && p.y<=1);
      let points=e.direct?[]:box(.18,radius,.085);
      if(e.pov && !inside(points)){
        // Shrink to a visible patch on the physical key. Never move the
        // lamp sample onto a passing note when the key leaves the frame.
        for(const r of [radius,Math.max(1.15,radius-.08)]){
          const partial=box(.085,r,.043);
          if(inside(partial)){points=partial;break;}
        }
      }
      if(!e.pov && !inside(points) && radius>1.1)points=box(.12,1.055,.045);
      const visible=!e.direct && inside(points);
      const pad=(!!e.direct && inFrame(center)) || (!!e.pov && inFrame(at(0,.74)));
      return {key,angle:a,center,points,visible,pad,kind:e.direct?undefined:'反馈颜色',word:box(.36,.74,.26),
        direction:e.direct || e.pov?box(.26,.69,.38):null,
        // The ribbon appears at the projected on-screen endpoint. At
        // 168×132 both axes sample 96 px per radius (960 px reference
        // ring diameter), preserving the full artwork including Wi-Fi.
        lane:box(.26,.65,.43),endpoint:box(.35,.96,.13),banner:box(84/96,1,66/96)};
    });
  }
  // Look for the common band of illuminated buttons. Prefer multiple
  // agreeing lamps over one bright prop or an unrelated broadcast overlay.
  function lampRadius(image,e,rotation,sample,fractions){
    if(e.direct)return null;
    let radius=1.34,best=.42;
    for(let i=0;i<=10;i++){
      const r=1.15+i*.04,levels=[];
      for(const k of geometry(e,rotation,r)){
        if(k.visible)levels.push(Math.max(...fractions(sample(image,k.points,16,8))));
      }
      levels.sort((a,b)=>b-a);
      if(levels.length<2 || levels[1]<.15)continue;
      const score=levels.slice(0,5).reduce((s,x)=>s+x,0)-Math.abs(1.34-r);
      if(score>best){best=score;radius=r;}
    }
    return radius;
  }
  // First sector, relative to the centre of the supplied touch diagram.
  // The touch surface extends past the judgement line. Rotate each
  // polygon before applying the same perspective transform as the keys.
  const sectors=[
    ['A',200,-440,[[55,-375],[85,-570],[216,-534],[340,-465],[223,-300],[170,-300],[94,-332]]],
    ['B',88,-218,[[6,-245],[62,-300],[166,-258],[166,-173],[140,-146],[58,-146],[6,-198]]],
    ['D',0,-476,[[-75,-569],[0,-576],[75,-569],[48,-377],[0,-422],[-48,-377]]],
    ['E',0,-330,[[0,-408],[78,-330],[0,-252],[-78,-330]]]
  ];
  function sensors(e,rotation=0){
    const result=new Map(),roll=(e.phase+rotation)*tau/360;
    function zone(key,x,y,outline,turn=0){
      const a=roll+turn,ca=Math.cos(a),sa=Math.sin(a),c=Math.cos(roll),s=Math.sin(roll);
      const px=(ca*x-sa*y)/520,py=(sa*x+ca*y)/520;
      const at=(u,v)=>project(e,px+c*u-s*v,py+s*u+c*v);
      const box=(w,h)=>[at(-w,-h),at(w,-h),at(w,h),at(-w,h)];
      const center=at(0,0);
      const polygon=outline.map(([u,v])=>project(e,(ca*u-sa*v)/520,(sa*u+ca*v)/520));
      result.set(key,{key,center,polygon,pad:inFrame(center),
        area:box(.16,.16),word:box(.3,.16),points:box(.071,.071),touch:true});
    }
    for(const [prefix,x,y,points] of sectors)
      for(let i=0;i<8;i++)zone(prefix+(i+1),x,y,points,i*tau/8);
    const right=[[6,-110],[46,-110],[110,-46],[110,46],[46,110],[6,110]];
    zone('C1',56,0,right);
    zone('C2',-56,0,right.map(([x,y])=>[-x,y]));
    zone('C',0,0,[]); // simai's unpartitioned centre
    return result;
  }
  // The ring-search worker only uses geometry, so it needs no skin data.
  const model=typeof module!=='undefined'?require('./skin-model'):
    typeof skinModel!=='undefined'?skinModel:{sprites:[],letters:[]};
  const unpack=hex=>Array.from(hex).flatMap(c=>[8,4,2,1].map(bit=>Number(!!(parseInt(c,16)&bit))));
  const sprites=model.sprites.map(([kind,aspect,hex,angle])=>({kind,aspect,bits:unpack(hex),angle}));
  function outline(mask,w,l,t,r,b,kinds){
    const width=r-l+1,height=b-t+1,aspect=width/height;
    const bits=new Uint8Array(256);
    for(let y=0,k=0;y<16;y++)for(let x=0;x<16;x++,k++){
      bits[k]=Number(!!mask[(t+Math.floor((y+.5)*height/16))*w+l+Math.floor((x+.5)*width/16)]);
    }
    let error=.4,kind=null,best=null;
    const directions=[];
    for(const ref of sprites){
      if(!kinds.includes(ref.kind))continue;
      const penalty=Math.abs(Math.log(aspect/ref.aspect));
      if(penalty>.39)continue;
      let diff=0;
      for(let i=0;i<256;i++)diff+=bits[i]^ref.bits[i];
      const score=diff/256+.21*penalty;
      if(ref.kind==='slide' && Number.isFinite(ref.angle))directions.push({angle:ref.angle,score});
      if(score<error){error=score;kind=ref.kind;best=ref;}
    }
    const angle=best?.angle;
    const alternative=Number.isFinite(angle)?Math.min(1,...directions.filter(d=>Math.abs(((d.angle-angle+540)%360)-180)>=48).map(d=>d.score)):error;
    return {kind,error,angle,directionMargin:alternative-error};
  }
  // Use a single colour family for each gradient. A BREAK chevron joins
  // the orange and yellow halves, while the white outline stays outside.
  function inkGroup(r,g,b){
    const hi=Math.max(r,g,b);
    if(hi<100 || hi-Math.min(r,g,b)<hi*.19)return 0;
    if(b>r*1.25 && b>=g*.91)return 1;
    if(g>r*1.18 && g>b*1.08)return 4;
    if(r>=b && b>g*1.18 && b>r*.46)return 3;
    return r>=g*.88 && r>b*1.12?2:0;
  }
  function touchShape(rgb,hold){
    const colors=new Uint8Array(1024),counts=new Uint16Array(4),sectors=new Uint16Array(16);
    let l=32,t=32,r=-1,b=-1;
    for(let i=0;i<1024;i++){
      const red=rgb[3*i],green=rgb[3*i+1],blue=rgb[3*i+2];
      const hue=inkGroup(red,green,blue);
      if(!hue || hue===3)continue;
      const color=hue===1?0:hue===4?3:green>red*.72?2:1;
      if(!hold && color!==0 && color!==2)continue;
      const x=i%32,y=i>>5;
      colors[i]=color+1;counts[color]++;
      l=Math.min(l,x);t=Math.min(t,y);r=Math.max(r,x);b=Math.max(b,y);
    }
    if(r-l<6 || b-t<4)return null;
    const area=(r-l+1)*(b-t+1),total=counts.reduce((a,b)=>a+b,0);
    if(total<27 || total>area*.90)return null;
    const each=counts[2]>counts[0];
    const shape=outline(colors,32,l,t,r,b,hold?['diamond']:['touch','petal']);
    if(!hold && shape.kind==='touch' && shape.error<.255)return {each};
    if(!hold && shape.kind==='petal' && shape.error<.22)return null;
    const cx=(l+r)/2,cy=(t+b)/2;
    let core=0;
    for(let y=t;y<=b;y++)for(let x=l;x<=r;x++){
      const color=colors[y*32+x]-1;
      if(color<0)continue;
      const quadrant=(y<cy?(x<cx?0:1):(x<cx?3:2));
      sectors[quadrant*4+color]++;
      if(Math.abs(x-cx)<(r-l)*.14 && Math.abs(y-cy)<(b-t)*.14)core++;
    }
    if(hold){
      if(Math.min(...counts)<Math.max(5,total*.045))return null;
      // Clockwise blue/red/yellow/green, allowing an overall camera roll.
      let best=0;
      for(let shift=0;shift<4;shift++){
        let good=0;
        for(let q=0;q<4;q++)good+=sectors[q*4+(q+shift)%4];
        best=Math.max(best,good);
      }
      if(best<total*.58 || (shape.error>.31 && core>area*.04))return null;
      return {each:false};
    }
    // Several separate TOUCH wedges contract toward the same point.
    if(total<55 || core>area*.022 || total>area*.56)return null;
    for(let q=0;q<4;q++)if(sectors[q*4+(each?2:0)]<total*.10)return null;
    return {each};
  }
  function inspectTouches(image,zones,chartNotes,time,sample,result){
    const distance=n=>Math.abs(n.time+(n.duration||0)-time);
    const active=new Map();
    for(const n of chartNotes){
      if(n.time>time+.38 || n.time+(n.duration||0)<time-(n.type==='TOUCH' ? .44 : .16) ||
         (n.type!=='TOUCH' && n.type!=='TOUCH_HOLD'))continue;
      if(!active.has(n.key) || distance(n)<distance(active.get(n.key)))active.set(n.key,n);
    }
    for(const n of active.values()){
      const sensor=zones.get(n.key);
      if(!sensor || (!sensor.pad && !sensor.area.every(inFrame)))continue;
      const patchArea=sample(image,sensor.area,32,32,sensor,0);
      const hold=n.type==='TOUCH_HOLD';
      let touch=touchShape(patchArea,hold);
      if(!touch){
        const enhanced=dimArtwork(patchArea);
        if(enhanced){
          const rescued=touchShape(enhanced,hold);
          if(rescued && !touchShape(enhanced,!hold))touch={...rescued,enhanced:true};
        }
      }
      if(touch)result.objects.push({...touch,key:n.key,type:n.type,center:sensor.center,brk:!!n.brk});
      const late=n.type==='TOUCH' && time>=n.time;
      if(sensor.points.every(inFrame) && (late || distance(n)<=.26)){
        sensor.sprite=!!touch;
        sensor.context=patchArea;
        sensor.splitCenter=n.key==='C' && !active.has('C1') && !active.has('C2');
        (result.touchRegions??=[]).push(sensor);
      }
      if((!late && distance(n)>.16) || (!sensor.pad && !sensor.word.every(inFrame)))continue;
      const patch=sample(image,sensor.word,90,48,sensor,1);
      for(const hit of readWords(patch,90,48,!!n.brk)){
        if(n.type==='TOUCH' && hit.name==='FAST')continue;
        if((n.key==='C1' || n.key==='C2') && Math.abs(hit.cx-.5)>.17)continue;
        result.events.push({...hit,key:n.key,center:sensor.center,position:wordPosition(sensor.word,hit)});
      }
    }
  }
  // 32 x 12 binary shape descriptors from the supplied judgement samples.
  const shapes=[
    ["CRITICAL PERFECT",3.32,"0037b40001f6d50001f6bd0000800180007bfc80077bfde0f76b3deff77bfdaff77b3de7f7ef3dec470000cc6000000c"],
    ["PERFECT",5.03,"0003fc00077bfdc0277bfde8f76f71eff77bffeff77bff8fd77bffe7f7fb3decf7ef3dec67e001cc6000000c60000004"],
    ["GREAT",4.38,"00f3e70039f3e79c7dfbe79ffdfba7bffdfbc7bffdfbcf8ffdf3cfccfdf3efdcedfbefdcfffbefdc7dd8eddc3800001c"],
    ["GOOD",3.74,"001c1c003c7e3e787e7e7e7e7e7e7f7efee7777eeee7f777eee77777ef7f7f77ff7e7e7e7f7e7efe7f3c3cfe3c000038"],
    ["MISS",3.27,"001e3c00f7de7e7ef7defe7effdefe7fffdef877ffde7e7c7fde7e7e6fdeee0f6fdefeff7fce7e7f7fce7e7e7c00003e"],
    ["FAST",3.05,"023c3c807e3c7efe7e7e7efe7c7e78fe7e7e7e397e7e1e3abe7ffe3838ff7e783ae77e783800017405fffe8078000078"],
    ["LATE",3.03,"003c7f00703e7f7e703e7f7e707e1cfe70765cfd787f1cfc7e7f3ce0bf7f3cfc3ff7bcfc3e00007c01f7bf807e00007e"]
  ].map(([name,ratio,hex])=>({name,refs:[{ratio,bits:unpack(hex)}]}));
  const breakLetters=[];
  for(const [id,ratio,hex] of model.letters){
    const ref={ratio,bits:unpack(hex)};
    if(id==='cPerfect_break')breakLetters.push(ref);
    else shapes.find(t=>t.name===(id==='cPerfect'?'CRITICAL PERFECT':id.toUpperCase())).refs.push(ref);
  }
  function pigment(r,g,b){
    const hi=Math.max(r,g,b),lo=Math.min(r,g,b);
    if(hi<100)return 0;
    if(hi-lo<hi*.16)return hi>=135?5:0;
    if(r>=g && g>b && g>r*.76)return 1;
    if(r>=g && g>b && g>r*.4)return 2;
    if(r>=b && b>g*1.12 && b>r*.47)return 3;
    if(g>r*1.18 && g>b*1.12)return 4;
    if(b>r*2 && b>g*1.08)return 6;
    if(r>g*1.7 && r>b*1.85)return 7;
    if(b>r*1.35 && b>=g*.92 && g>r*1.15)return 8;
    return 0;
  }
  function classifyPatch(rgb){
    const colors=new Uint8Array(rgb.length/3);
    for(let i=0,j=0;i<colors.length;i++,j+=3)colors[i]=pigment(rgb[j],rgb[j+1],rgb[j+2]);
    return colors;
  }
  // Look for a band of letters, then compare foreground AND gaps. A solid
  // coloured effect alone must not produce a direction or a MISS.
  function lettering(colors,w,h,brk=false,allowGold=true){
    const rows=new Uint16Array(h*9),hits=[];
    for(let i=0;i<colors.length;i++)rows[colors[i]*h+(i/w|0)]++;
    for(let color=allowGold?1:3;color<=(brk?1:7);color++){
      const {name,refs}=shapes[color-1];
      for(let y=0;y<h;y++){
        if(rows[color*h+y]<3)continue;
        const top=y;
        while(y+1<h && rows[color*h+y+1]>=3)y++;
        // CRITICAL and PERFECT are stacked. The dark seam between the
        // two rows can grow to several pixels after perspective sampling.
        if(color===1){
          let next=y+1;
          while(next<h && next-y<=4 && rows[h+next]<3)next++;
          if(next<h && next-y<=4){
            y=next;
            while(y+1<h && rows[h+y+1]>=3)y++;
          }
        }
        const height=y-top+1;
        if(height<4 || height>h*.57)continue;
        let left=w,right=0,count=0;
        for(let x=0;x<w;x++){
          let n=0;
          for(let t=top;t<=y;t++)n+=colors[t*w+x]===color;
          if(n>=2){left=Math.min(left,x);right=x;count+=n;}
        }
        const width=right-left+1,aspect=width/height/refs[0].ratio,density=count/(width*height);
        if(width<12 || aspect<.67 || aspect>1.48 || density<.29 || density>.88)continue;
        // Compensate for the subpixel phase of small, resampled letters.
        let error=1;
        const glyph=new Uint8Array(384);
        for(const dy of [-.45,0,.45])for(const dx of [-.45,0,.45]){
          for(let j=0,k=0;j<12;j++)for(let i=0;i<32;i++,k++){
            const row=top+Math.floor((j+.5)*height/12+dy),col=left+Math.floor((i+.5)*width/32+dx);
            glyph[k]=colors[row*w+col]===color;
          }
          for(const {bits,ratio} of brk?breakLetters:refs){
            let diff=0,flipped=0;
            for(let i=0;i<384;i++){
              diff+=glyph[i]^bits[i];flipped+=glyph[i]^bits[383-i];
            }
            error=Math.min(error,Math.min(diff,flipped)/384+.12*Math.abs(Math.log(width/height/ratio)));
          }
        }
        if(error<.29)hits.push({name,cx:(left+right+1)/(2*w),cy:(top+y+1)/(2*h),
          score:Math.min(.99,1.1-error*(color>=6 ? .65 : .70)),error});
      }
    }
    return hits.sort((a,b)=>a.error-b.error);
  }
  function readWords(rgb,w,h,allowGold=true){
    const colors=classifyPatch(rgb),hits=lettering(colors,w,h,false,allowGold);
    if(!allowGold)return hits;
    let red=0;
    for(const c of colors)if(c===7)red++;
    if(red>w*h*.018){
      for(let i=0,j=0;i<colors.length;i++,j+=3)
        colors[i]=rgb[j]>162 && rgb[j+1]>136 && rgb[j+1]>rgb[j]*.57;
      const cp=lettering(colors,w,h,true)[0];
      if(cp && cp.error<.245)return [{...cp,brk:true}];
    }
    return hits;
  }
  function tapRims(rgb,w,h,l,t,r,b){
    const cx=(l+r)/2,cy=(t+b)/2,rx=(r-l+1)/2,ry=(b-t+1)/2;
    let inner=0,outer=0;
    for(let i=0;i<16;i++){
      const dx=rx*Math.cos(i*tau/16),dy=ry*Math.sin(i*tau/16);
      const white=s=>{
        const x=Math.round(cx+s*dx),y=Math.round(cy+s*dy);
        if(x<0 || y<0 || x>=w || y>=h)return false;
        const j=(y*w+x)*3,lo=Math.min(rgb[j],rgb[j+1],rgb[j+2]);
        return lo>=112 && lo>.62*Math.max(rgb[j],rgb[j+1],rgb[j+2]);
      };
      if(white(.56) || white(.65) || white(.73))inner++;
      if(white(.95) || white(1.04) || white(1.12))outer++;
    }
    return Math.min(inner,outer);
  }
  function slideLandmarks(queue,n,w,angle){
    if(!Number.isFinite(angle))return null;
    const a=angle*tau/360,dx=-Math.cos(a),dy=Math.sin(a),nx=-dy,ny=dx;
    let low=Infinity,high=-Infinity;
    for(let i=0;i<n;i++){
      const x=queue[i]%w+.5,y=(queue[i]/w|0)+.5,v=x*nx+y*ny;
      low=Math.min(low,v);high=Math.max(high,v);
    }
    const mid=(low+high)/2,band=Math.max(.8,(high-low)*.095);
    let front=-Infinity,back=Infinity;
    for(let i=0;i<n;i++){
      const x=queue[i]%w+.5,y=(queue[i]/w|0)+.5,v=x*nx+y*ny;
      if(Math.abs(v-mid)>band)continue;
      const u=x*dx+y*dy;front=Math.max(front,u);back=Math.min(back,u);
    }
    if(!Number.isFinite(front) || front-back<1.2)return null;
    const point=u=>({x:u*dx+mid*nx,y:u*dy+mid*ny});
    return {tip:point(front+.5),notch:point(back-.5),direction:Math.atan2(dy,dx),span:front-back+1};
  }
  function spritesIn(rgb,w,h){
    const ink=new Uint8Array(w*h),seen=new Uint8Array(w*h),mask=new Uint8Array(w*h);
    for(let i=0,j=0;i<ink.length;i++,j+=3){
      const c=inkGroup(rgb[j],rgb[j+1],rgb[j+2]);
      if(c===1 || c===2 || c===3)ink[i]=c;
    }
    const found=[];
    const q=new Int32Array(w*h);
    for(let i=0;i<ink.length;i++){
      const c=ink[i];
      if(!c || seen[i])continue;
      let l=w,r=0,t=h,b=0,n=1,orange=0,red=0;
      seen[i]=1;q[0]=i;
      for(let j=0;j<n;j++){
        const p=q[j],x=p%w,y=p/w|0;
        if(c===2 && rgb[p*3+1]<rgb[p*3]*.74)orange++;
        if(c===2 && rgb[p*3+1]<rgb[p*3]*.62)red++;
        l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,y);b=Math.max(b,y);
        for(let a=p-w;a<=p+w;a+=w)for(let k=a-1;k<=a+1;k++){
          if(!seen[k] && ink[k]===c && Math.abs(k%w-x)<=1){seen[k]=1;q[n++]=k;}
        }
      }
      const width=r-l+1,height=b-t+1,fill=n/(width*height);
      if(n<20 || width<5 || height<5 || Math.max(width,height)>30 || fill<.14 || fill>.84)continue;
      for(let j=0;j<n;j++)mask[q[j]]=1;
      const match=outline(mask,w,l,t,r,b,c===3?['tap']:c===1?['star','slide']:['star','slide','tap']);
      if(match.kind==='tap'){
        let solid=0;
        for(let y=0;y<4;y++)for(let x=0;x<4;x++)
          solid+=mask[(t+Math.floor((.35+y*.1)*height))*w+l+Math.floor((.35+x*.1)*width)];
        const rims=tapRims(rgb,w,h,l,t,r,b);
        // At low resolution the white edges blend into the coloured band.
        const small=Math.max(width,height)<=15;
        const limit=rims>=(small?4:5) ? .22 : small ? .155 : .13;
        if(solid<=3 && Math.abs(width-height)<=.24*Math.max(width,height) && match.error<=limit){
          const brk=c===2 && red>n*.18;
          found.push({x:(l+r+1)/2,y:(t+b+1)/2,type:'TAP',tap:true,brk,each:c===2 && !brk,shapeError:match.error});
        }
      }
      for(let j=0;j<n;j++)mask[q[j]]=0;
      if(match.kind==='tap' || !match.kind)continue;
      const star=match.kind==='star';
      if(match.error>(star ? .235 : .19))continue;
      const brk=orange>n*.16;
      found.push({x:(l+r+1)/2,y:(t+b+1)/2,star,segment:!star,brk,each:c===2 && !brk,
        type:star?'TAP':'SLIDE',slideHead:star,shapeError:match.error,
        ...(!star?{...slideLandmarks(q,n,w,match.angle),bounds:[l,t,r+1,b+1],directionMargin:match.directionMargin}: {})});
    }
    return found;
  }
  // Recover dim saturated artwork without amplifying the background or
  // altering the OCR/feedback branches. A fixed bounded gain preserves hue.
  function dimArtwork(rgb){
    let weak=0,strong=0;
    for(let j=0;j<rgb.length;j+=3){
      const hi=Math.max(rgb[j],rgb[j+1],rgb[j+2]);
      const lo=Math.min(rgb[j],rgb[j+1],rgb[j+2]);
      if(hi-lo<hi*.28 || hi-lo<23)continue;
      if(hi>=100)strong++;
      else if(hi>=54)weak++;
    }
    if(weak<18 || weak<strong*.18)return null;
    const out=new Uint8Array(rgb.length);
    for(let j=0;j<rgb.length;j++)out[j]=Math.min(255,Math.round(rgb[j]*1.85));
    return out;
  }
  function laneNotes(rgb,w,h){
    const aligned=obj=>Math.abs(obj.x/w-.5)<.23 && obj.y<h*.84;
    const sprites=spritesIn(rgb,w,h).filter(aligned);
    const enhanced=dimArtwork(rgb);
    if(enhanced){
      for(const obj of spritesIn(enhanced,w,h).filter(aligned)){
        // Only template-verified notes/chevrons, no enhanced colour-only
        // HOLD guesses. Never replace a native sprite with a rescued one.
        if(obj.shapeError>(obj.star ? .205 : .17) ||
           sprites.some(s=>Math.hypot(s.x-obj.x,s.y-obj.y)<Math.max(4,w*.09)))continue;
        sprites.push({...obj,enhanced:true});
      }
    }
    const mapped=sprites.map(s=>({...s,radial:1.08-s.y*.86/h,lateral:(s.x/w-.5)*.52}));
    const generic=notes(classifyPatch(rgb),w,h).filter(n=>
      !mapped.some(s=>Math.abs(n.radial-s.radial)<.075 && Math.abs(n.lateral-s.lateral)<.055));
    // Chevrons suppress only local colour blobs, never adjacent rings.
    // The starting star is a TAP. Only the endpoint tracker emits SLIDEs.
    return generic.concat(mapped.filter(s=>s.star || s.tap));
  }
  // Diagnostic only. All association is in the rectified disc, not the
  // oblique video pixels. Do not infer a hit from a visible or missing arrow.
  function inspectSlideSegments(image,e,sample,owner=e){
    const size=192,range=1.02;
    const points=[[-range,-range],[range,-range],[range,range],[-range,range]]
      .map(([x,y])=>project(e,x,y));
    if(!owner.segmentPatch)owner.segmentPatch={pad:true};
    const rgb=sample(image,points,size,size,owner.segmentPatch,0);
    const plane=p=>({x:(p.x/size*2-1)*range,y:(p.y/size*2-1)*range});
    const screen=p=>project(e,p.x,p.y);
    return spritesIn(rgb,size,size).filter(o=>o.segment && o.shapeError<=.17).flatMap(o=>{
      const local=plane(o),{x,y}=local;
      if(Math.hypot(x,y)>.94)return [];
      const center=screen(local);
      const [l,t,r,b]=o.bounds;
      const localArea=[[l,t],[r,t],[r,b],[l,b]].map(([x,y])=>plane({x,y}));
      const area=localArea.map(screen);
      const localTip=o.tip?plane(o.tip):null,localNotch=o.notch?plane(o.notch):null;
      const oriented=!!localTip && !!localNotch && o.directionMargin>=.015;
      return [{center,area,local,localArea,localTip,localNotch,oriented,direction:o.direction,
        tip:localTip?screen(localTip):null,notch:localNotch?screen(localNotch):null,
        span:o.span*2*range/size,directionMargin:o.directionMargin,
        brk:o.brk,each:o.each,shapeError:o.shapeError}];
    });
  }
  // Build conservative directed chains. Tip -> notch is the primary
  // constraint; nearby centres alone are not sufficient at crossings.
  // Branch hypotheses are separate from ordinary one-to-one edges.
  function linkSlideSegments(segments){
    const edges=[],branches=[],candidates=[];
    const dot=(x,y,a)=>x*Math.cos(a)+y*Math.sin(a);
    for(let i=0;i<segments.length;i++)for(let j=0;j<segments.length;j++){
      const a=segments[i],b=segments[j];
      if(i===j || !a.oriented || !b.oriented || a.brk!==b.brk || a.each!==b.each)continue;
      const span=(a.span+b.span)/2;
      if(!(span>0) || Math.min(a.span,b.span)/Math.max(a.span,b.span)<.52)continue;
      const dx=b.localTip.x-a.localTip.x,dy=b.localTip.y-a.localTip.y,d=Math.hypot(dx,dy);
      if(d<span*.65 || d>span*3.0)continue;
      const forward=dot(dx,dy,a.direction)/d,arrival=dot(dx,dy,b.direction)/d;
      if(forward<.60 || arrival<.60 || Math.cos(a.direction-b.direction)<.12)continue;
      const gx=b.localNotch.x-a.localTip.x,gy=b.localNotch.y-a.localTip.y;
      const gap=Math.hypot(gx,gy),along=dot(gx,gy,a.direction);
      if(gap>span*1.40 || along<-.38*span)continue;
      const score=gap/span+.65*(2-forward-arrival)+.3*Math.abs(Math.log(a.span/b.span));
      candidates.push({from:i,to:j,score});
    }
    candidates.sort((a,b)=>a.score-b.score || a.from-b.from || a.to-b.to);
    const incoming=new Map(),outgoing=new Map();
    for(const e of candidates){
      if(!incoming.has(e.to))incoming.set(e.to,[]);
      if(!outgoing.has(e.from))outgoing.set(e.from,[]);
      incoming.get(e.to).push(e);outgoing.get(e.from).push(e);
    }
    const unique=list=>list.length===1 || list[1].score-list[0].score>=.16;
    const next=new Map(),prev=new Map();
    for(const e of candidates){
      const ins=incoming.get(e.to),outs=outgoing.get(e.from);
      if(ins[0]!==e || outs[0]!==e || !unique(ins) || !unique(outs))continue;
      // A closed cycle without a start is ambiguous, not a recovered route.
      let n=e.to;while(next.has(n) && n!==e.from)n=next.get(n);
      if(n===e.from)continue;
      edges.push(e);next.set(e.from,e.to);prev.set(e.to,e.from);
    }
    for(const [from,outs] of outgoing){
      if(outs.length<2 || next.has(from))continue;
      const plausible=outs.filter(e=>e.score<=outs[0].score+.16 && e.score<1.05 && incoming.get(e.to)[0]===e && unique(incoming.get(e.to)));
      if(plausible.length<2 || plausible.length>3)continue;
      const separated=plausible.every((e,i)=>plausible.slice(i+1).every(f=>
        Math.abs(Math.atan2(Math.sin(segments[e.to].direction-segments[f.to].direction),Math.cos(segments[e.to].direction-segments[f.to].direction)))>.32));
      if(separated)branches.push(...plausible);
    }
    const paths=[];
    for(let i=0;i<segments.length;i++){
      if(prev.has(i) || !next.has(i))continue;
      const indices=[i];let n=i;while(next.has(n)){n=next.get(n);indices.push(n);}
      paths.push({indices});
    }
    return {edges,branches,paths};
  }
  function notes(colors,w,h){
    const found=[],seen=new Uint8Array(w*h);
    for(let i=0;i<colors.length;i++){
      const c=colors[i];
      if(seen[i] || !c || (c>3 && c!==7))continue;
      const queue=[i];
      let l=w,r=0,t=h,b=0;
      seen[i]=1;
      for(let j=0;j<queue.length;j++){
        const k=queue[j],x=k%w,y=k/w|0;
        l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,y);b=Math.max(b,y);
        for(let a=k-w;a<=k+w;a+=w)for(let z=a-1;z<=a+1;z++){
          if(!seen[z] && colors[z]===c && Math.abs(z%w-x)<=1){seen[z]=1;queue.push(z);}
        }
      }
      const width=r-l+1,height=b-t+1,fill=queue.length/(width*height);
      if(width<7 || width>27 || height<7 || width>height*1.55 ||
         fill<.15 || fill>.86 || Math.abs((l+r+1)/w-1)>.46)continue;
      // Tangent TAP rings share an outline after camera downscaling. A
      // genuine HOLD has one long cavity, never several closed centres.
      if(height>=width*1.52){
        const centres=[],cx=Math.round((l+r)/2);
        let start=null;
        for(let y=t;y<=b;y++){
          const across=[-1,0,1].filter(dx=>colors[y*w+cx+dx]===c).length;
          if(across>=2){
            if(start!=null && y-start>=width*.22 && y-start<=width*.84){
              const mid=(start+y-1)/2;
              let sides=0;
              for(let x=l;x<=r;x++)if(colors[Math.round(mid)*w+x]===c){
                if(x<cx-width*.28)sides|=1;
                if(x>cx+width*.28)sides|=2;
              }
              if(sides===3)centres.push(mid);
            }
            start=null;
          }else if(y>t && start==null && colors[(y-1)*w+cx]===c)start=y;
        }
        if(centres.length>1 && centres.every((y,i)=>!i || y-centres[i-1]>=width*.65)){
          for(const y of centres)if(y<=72)found.push({type:'TAP',brk:c===7 || c===2,each:c===1,
            radial:1.08-(y+.5)*.86/h,lateral:((l+r+1)/w-1)*.26});
          continue;
        }
      }
      if(height>h*.85)continue;
      let hole=0,edge=0;
      for(let x=l+width*.35|0;x<=l+width*.65;x++)for(let y=t+height*.35|0;y<=t+height*.65;y++){
        if(colors[y*w+x]!==c)hole++;
      }
      for(let k=0;k<12;k++){
        const a=k*tau/12;
        for(let s=.54;s<=1.1;s+=.1){
          const x=Math.round((l+r+s*(width-1)*Math.cos(a))/2),y=Math.round((t+b+s*(height-1)*Math.sin(a))/2);
          if(colors[y*w+x]===c){edge++;break;}
        }
      }
      // Guide lines cross the centre of double taps. Allow a small hole
      // only with a complete, round contour. Exclude the central counter.
      if(edge<9 || (t+b+1)/2>72 || (hole<width*height*.04 &&
         !(edge===12 && width>=14 && hole>=3 && fill<.75)))continue;
      const type=height>width*1.55?'HOLD':'TAP';
      found.push({type,brk:c===7 || c===2,each:c===1,radial:1.08-(t+b+1)*.43/h,
        lateral:((l+r+1)/w-1)*.26,
        ...(type==='HOLD'?{headRadial:1.08-(t+width*.5)*.86/h}: {})});
    }
    return found;
  }
  const inFrame=p=>p.x>=0 && p.x<=1 && p.y>=0 && p.y<=1;
  // Some direct captures place the isolated timing word closer to the
  // centre than the judgement text. Resample this narrower strip at higher
  // resolution only for a scheduled BREAK, ignoring unrelated colours.
  function timingWord(rgb,w,h){
    const colors=new Uint8Array(w*h);
    for(let i=0,j=0;i<colors.length;i++,j+=3){
      const r=rgb[j],g=rgb[j+1],b=rgb[j+2];
      if(b>=86 && b>r*1.8 && b>g*1.15)colors[i]=6;
      else if(r>=95 && r>g*1.65 && r>b*1.75)colors[i]=7;
    }
    const hits=lettering(colors,w,h,false,false).filter(hit=>hit.score>=.93);
    if(hits.length && hits.every(h=>h.name===hits[0].name))return hits[0];
  }
  function wordPosition([a,b,c,d],{cx,cy}){
    const mix=k=>(1-cy)*((1-cx)*a[k]+cx*b[k])+cy*((1-cx)*d[k]+cx*c[k]);
    return {x:mix('x'),y:mix('y')};
  }
  function inspect(image,keys,sample,allowGold){
    const events=[],objects=[];
    for(const key of keys){
      if(key.pad || key.word.every(inFrame)){
        const gold=allowGold?.(key.key,'word')??true;
        const words=readWords(sample(image,key.word,90,65,key,1),90,65,gold);
        if(key.direction && allowGold && (gold || allowGold(key.key,'slide')) &&
           !words.some(hit=>['FAST','LATE','CRITICAL PERFECT'].includes(hit.name))){
          const timing=timingWord(sample(image,key.direction,104,152,key,4),104,152);
          if(timing)words.push({...timing,position:wordPosition(key.direction,timing)});
        }
        for(const hit of words)
          events.push({...hit,key:key.key,position:hit.position || wordPosition(key.word,hit)});
      }
      if(!key.pad && !key.lane.every(inFrame))continue;
      const lane=sample(image,key.lane,52,86,key,2);
      for(const n of laneNotes(lane,52,86))objects.push({...n,key:key.key});
    }
    return {events,objects};
  }
  function visible(image,e){
    const {width:w,height:h,data}=image;
    if(e.direct)return outlineSupport(e,data,4).score>=.27;
    let count=0,seen=0;
    for(let i=0;i<64;i++){
      const a=tau*i/64;
      const intensity=r=>{
        const pos=locate(e,a,r),x=Math.round(pos.x),y=Math.round(pos.y);
        if(x<0 || x>=w || y<0 || y>=h)return NaN;
        const k=4*(y*w+x);
        return (data[k]+2*data[k+1]+data[k+2])/4;
      };
      const base=Math.max(intensity(.94),intensity(1.06));
      if(!Number.isFinite(base))continue;
      count++;
      const d=1/Math.max(e.xx,e.yy);
      if(Math.max(intensity(1),intensity(1-d),intensity(1+d))>base+25)seen++;
    }
    return count>=20 && seen>=count*.24;
  }
  return {detect,followPov,canHoldPov,directGrid,geometry,project,inspect,visible,lettering,classifyPatch,lampRadius,sensors,inspectTouches,
    touchShape,readWords,spritesIn,laneNotes,inspectSlideSegments,linkSlideSegments};
})();
if(typeof module!=='undefined')module.exports=playfield;
