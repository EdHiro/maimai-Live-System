'use strict';
// All positions exposed to the HUD are normalised to the original video.
// The masks and inferred contacts never create a score observation.
const contacts=(()=>{
  const fusion=typeof module!=='undefined'?require('./chart-contact'):chartContact;
  const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
  const mix=(a,b,t)=>({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t});
  const clamp=(v,lo=0,hi=1)=>Math.max(lo,Math.min(hi,v));
  function contains(p,polygon){
    let inside=false;
    for(let i=0,j=polygon.length-1;i<polygon.length;j=i++){
      const a=polygon[i],b=polygon[j];
      if((a.y>p.y)!==(b.y>p.y) && p.x<(b.x-a.x)*(p.y-a.y)/(b.y-a.y)+a.x)inside=!inside;
    }
    return inside;
  }
  function zoneAt(p,zones){
    for(const z of zones.values())if(contains(p,z.polygon))return z.key;
    // The sensor diagram has a small seam, but simai C spans both halves.
    const l=zones.get('C2')?.polygon,r=zones.get('C1')?.polygon;
    if(l?.length && r?.length && contains(p,[l[0],r[0],r.at(-1),l.at(-1)]))return 'C';
    return null;
  }
  const touchKey=key=>key==='C1'||key==='C2'?'C':key;
  function targetsAt(notes,at){
    const keys=new Set();
    for(const n of notes){
      if(n.type!=='TOUCH' && n.type!=='TOUCH_HOLD')continue;
      const delta=at-n.time;
      if(delta>=-.09 && delta<=(n.duration||0)+.115)keys.add(touchKey(n.key));
    }
    return keys;
  }
  // Measure the margin in playfield pixels, even on a wide camera frame.
  function edgeDistance(point,polygon,world){
    let d=Infinity,a=world(polygon.at(-1));
    for(const vertex of polygon){
      const b=world(vertex),dx=b.x-a.x,dy=b.y-a.y;
      const t=((point.x-a.x)*dx+(point.y-a.y)*dy)/(dx*dx+dy*dy || 1);
      d=Math.min(d,distance(point,mix(a,b,Math.max(0,Math.min(1,t)))));
      a=b;
    }
    return d;
  }
  // A fingertip is a small contact patch, not a mathematical point. Keep an
  // exact zone hit when possible; otherwise allow the pad to reach slightly
  // across a sensor edge. This margin is measured in the same 112px playfield
  // coordinate system as the rest of the contact tracker.
  function zoneNear(p,zones,world,margin){
    const exact=zoneAt(p,zones);
    if(exact)return {key:touchKey(exact),distance:0,edge:1};
    const point=world(p);
    let best=null;
    for(const z of zones.values()){
      if(!z.polygon?.length)continue;
      const d=edgeDistance(point,z.polygon,world);
      if(d<=margin && (!best || d<best.distance))
        best={key:touchKey(z.key),distance:d,edge:1-d/margin};
    }
    return best;
  }
  // The worker reports up to two hands in no particular order. Choose the
  // best one-to-one assignment, including the possibility of a new hand.
  function matchPalms(current,previous,time){
    // Inference may run at 3-8 FPS on a CPU. A 120ms identity window made
    // every slow result look like a brand-new hand, which erased finger state.
    // Match over a longer interval using palm scale, axis, handedness and a
    // bounded constant-velocity prediction.
    let best=Infinity;
    function assign(i,used,cost,links){
      if(cost>=best)return;
      if(i===current.length){
        best=cost;
        current.forEach((p,j)=>p.old=links[j]);
        return;
      }
      const p=current[i];
      assign(i+1,used,cost+2.35,[...links,null]);
      for(const old of previous){
        const dt=time-old.time;
        if(used.has(old) || dt<0 || dt>.52)continue;
        const scale=Math.max(3,p.width,old.width);
        const velocity=old.velocity||{x:0,y:0};
        const travel=Math.min(scale*1.45,Math.hypot(velocity.x,velocity.y)*dt);
        const speed=Math.hypot(velocity.x,velocity.y)||1;
        const next={x:old.center.x+velocity.x/speed*travel,
          y:old.center.y+velocity.y/speed*travel};
        const handednessPenalty=p.handedness && old.handedness &&
          p.handedness!=='Unknown' && old.handedness!=='Unknown' &&
          p.handedness!==old.handedness ? .42 :
          p.handedness && old.handedness && p.handedness===old.handedness ? -.12 : 0;
        const delta=distance(p.center,next)/scale+
          .38*Math.abs(Math.log(Math.max(.01,p.width)/Math.max(.01,old.width)))+
          .28*distance(p.axis,old.axis)+Math.max(0,dt-.12)*1.1+handednessPenalty;
        if(delta>=2.35)continue;
        used.add(old);
        assign(i+1,used,cost+delta,[...links,old]);
        used.delete(old);
      }
    }
    assign(0,new Set(),0,[]);
  }
  function fingerState(hand,pts,end,old,zones,world,width,palmWidth,dt){
    const p=pts[end],dip=pts[end-1],base=pts[end-3],joint=pts[end-2];
    const reach=distance(p,base);
    const length=distance(base,joint)+distance(joint,dip)+distance(dip,p);
    const straightness=reach/Math.max(1,length);
    const wristFold=distance(pts[0],p)<distance(pts[0],joint)*.98;
    const bent=wristFold || straightness<.72;
    // MediaPipe Z is crop-relative, not a calibrated distance to the glass.
    // Treat it as a temporal hint and require repeated evidence before release.
    const depth=(hand[end].z-hand[end-3].z)*width/palmWidth;
    const hasDepth=Number.isFinite(depth);
    const reference=old?.rest ?? depth;
    const liftDelta=hasDepth ? reference-depth : 0;
    const raised=hasDepth && liftDelta>(old?.raised ? .14 : .30);
    const strongLift=hasDepth && liftDelta>.48;
    const raisedFrames=raised ? (old?.raisedFrames||0)+1 : 0;
    const rest=hasDepth ? (raised ? reference : reference*.90+depth*.10) : undefined;
    // A fingertip is a contact patch. Include the distal pad and a little more
    // of the distal phalanx so bent fingers and broad pads are not point-gated.
    const margin=clamp(palmWidth*.24,2.5,8.5);
    const raw=hand[end],rawDip=hand[end-1],rawJoint=hand[end-2];
    const probes=[raw,mix(raw,rawDip,.16),mix(raw,rawDip,.36),
      mix(raw,rawDip,.58),mix(raw,rawJoint,.12)];
    let hit=null,contactPoint=p,contactRaw=raw;
    for(const probe of probes){
      const candidate=zoneNear(probe,zones,world,margin);
      if(candidate && (!hit || candidate.edge>hit.edge)){
        hit=candidate;contactPoint=world(probe);contactRaw=probe;
      }
    }
    const motion={raised,rest,depth,reach:reach/palmWidth,bent,straightness,
      extended:straightness>.76 && reach>.42*palmWidth};
    // A single noisy Z excursion must not release a held finger. Very strong
    // lift evidence may release immediately; ordinary lift needs two poses.
    if(old?.down && raised){
      if(strongLift || raisedFrames>=2)
        return {...motion,p:hit?contactPoint:p,key:null,score:0,down:false,
          insideFrames:0,missFrames:0,raisedFrames,releaseFrames:raisedFrames,
          switchTo:null,switchFrames:0,switchPending:false,reason:'抬起连续确认：释放'};
      return {...motion,p:hit?contactPoint:p,key:old.key,score:Math.max(.46,(old.score||.52)*.94),
        down:true,insideFrames:old.insideFrames||1,missFrames:0,raisedFrames,
        switchTo:null,switchFrames:0,switchPending:false,reason:'抬起候选：等待确认'};
    }
    if(!hit){
      const fallbackPoint=p;
      const drift=old?.p ? distance(fallbackPoint,old.p) : Infinity;
      const missFrames=(old?.missFrames||0)+1;
      const holdLimit=Math.max(5.5,palmWidth*.72,dt*420);
      // Preserve an established hold across one marginal landmark/zone miss.
      // A large displacement, repeated miss, or long inference gap releases it.
      if(old?.down && old.key && !strongLift && missFrames<=1 && dt<=.14 && drift<=holdLimit){
        return {...motion,p:fallbackPoint,key:old.key,score:Math.max(.44,(old.score||.5)*.90),
          down:true,insideFrames:old.insideFrames||1,missFrames,raisedFrames:0,
          switchTo:null,switchFrames:0,switchPending:false,reason:'单帧触区丢失：保持接触'};
      }
      return {...motion,p:fallbackPoint,key:null,score:0,down:false,insideFrames:0,
        missFrames,raisedFrames:0,switchTo:null,switchFrames:0,switchPending:false,
        reason:'指腹区域未进入触区'};
    }
    const step=old?.p ? distance(contactPoint,old.p) : Infinity;
    let key=hit.key,switchTo=null,switchFrames=0,switchPending=false,switchConfirmed=false;
    // Spatial hysteresis for adjacent judgement zones. A held contact uses
    // the dedicated slide-crossing logic below instead of this entry debounce.
    if(old?.key && old.key!==key && !old.down){
      const polygons=old.key==='C' ? [zones.get('C1')?.polygon,zones.get('C2')?.polygon] :
        [zones.get(old.key)?.polygon];
      let insideOld=false,oldDistance=Infinity;
      for(const polygon of polygons){
        if(!polygon?.length)continue;
        if(contains(contactRaw,polygon))insideOld=true;
        oldDistance=Math.min(oldDistance,edgeDistance(contactPoint,polygon,world));
      }
      if(old.key==='C'){
        const l=zones.get('C2')?.polygon,r=zones.get('C1')?.polygon;
        if(l?.length && r?.length && contains(contactRaw,[l[0],r[0],r.at(-1),l.at(-1)]))insideOld=true;
      }
      const switchMargin=clamp(palmWidth*.12,1.5,3.8);
      const frames=old.switchTo===key?(old.switchFrames||0)+1:1;
      if(insideOld){key=old.key;}
      else if(oldDistance<=switchMargin || frames<2){
        switchTo=hit.key;switchFrames=frames;switchPending=true;key=old.key;
      }else switchConfirmed=true;
    }
    const insideFrames=old?.key===key ? (old.insideFrames||1)+1 : 1;
    // Relative depth can support release, but cannot independently create a
    // new touch. This branch is intentionally after the held-lift debounce.
    let crossing;
    const movingHold=old?.down && step<Math.max(12,dt*520,palmWidth*.90);
    const continuing=movingHold && key===old.key;
    if(movingHold && key!==old.key){
      const polygon=zones.get(old.key)?.polygon;
      const edge=polygon?.length ? edgeDistance(contactPoint,polygon,world) : Infinity;
      if(key && edge<=clamp(palmWidth*.85,5,14)){
        crossing=old.crossing?.key===key ? old.crossing : {key,age:0};
        crossing={key,age:crossing.age+dt};
        if(crossing.age<.07)
          return {...motion,p:contactPoint,key:old.key,score:.76,down:true,crossing,insideFrames,
            missFrames:0,raisedFrames:0,reason:'保持跨区接触'};
        return {...motion,p:contactPoint,key,score:.78,down:true,crossing:null,insideFrames,
          missFrames:0,raisedFrames:0,reason:'连续滑动转区'};
      }
    }
    // Scale-aware stability: smooth model jitter without requiring a perfectly
    // stationary tip. Curled fingers can qualify when the pad is stable and
    // its contact patch overlaps a sensor convincingly.
    const stableLimit=clamp(palmWidth*.58,6,13);
    const settled=old?.key===key && step<=stableLimit;
    const stableScore=settled ? clamp(1-step/stableLimit) : 0;
    const straightScore=clamp((straightness-.08)/.72);
    const bendPenalty=clamp((.18-straightness)/.18)*.075;
    const posturePenalty=wristFold ? .035 : 0;
    const score=clamp(.36+.17*straightScore+.20*stableScore+.18*hit.edge-
      bendPenalty-posturePenalty);
    const shapeUsable=straightness>=.24 || old?.down;
    const down=continuing || !switchPending && (settled || switchConfirmed) && score>=.48 && shapeUsable;
    return {...motion,p:contactPoint,key,score,down,crossing,insideFrames,
      missFrames:0,raisedFrames:0,switchTo,switchFrames,switchPending,
      reason:down?'接触保持':switchPending?'判定区域切换去抖':bent?'弯曲指腹候选':hit.distance?'指腹边缘候选':'指尖候选'};
  }
  // A quick tap may occupy a sensor for one camera frame. Look for motion
  // relative to the hand, rather than requiring a stationary fingertip.
  function quickContacts(palm,old,targets){
    // A chord may legitimately use four or five fingers. Do not discard the
    // entire hand just because more than three fingertips are in the frame.
    const active=[...palm.fingers].filter(([,f])=>f.key && f.score>=.38 && (f.straightness>=.24 || targets?.has(f.key)));
    if(!active.length)return;
    const travel=old ? distance(palm.center,old.center)/Math.max(3,palm.width) : 0;
    for(const [end,f] of active){
      if(!f.key || f.down || f.switchPending || f.score<.40)continue;
      const before=old?.fingers.get(end);
      const depthStrike=Number.isFinite(f.depth) && Number.isFinite(before?.depth) &&
        f.depth-before.depth>.22;
      const reachStrike=before && f.reach-before.reach>.20;
      const moving=travel>.18 && active.length<=2 && before?.extended && f.extended && before?.p &&
        Math.hypot(f.p.x-before.p.x-(palm.center.x-old.center.x),
          f.p.y-before.p.y-(palm.center.y-old.center.y))<palm.width*.42;
      const chartAligned=targets?.has(f.key) && f.score>=.56;
      if(depthStrike || reachStrike && travel>.12 || moving || chartAligned){
        f.down=true;
        f.quick=true;
      }
    }
  }
  // Coarse material cues only. A skin-coloured pixel alone is never a hand.
  function material(data,i){
    const r=data[i],g=data[i+1],b=data[i+2],max=Math.max(r,g,b),min=Math.min(r,g,b);
    const spread=max-min;
    // Keep skin as its own stable class. The camera sample includes green
    // gloves, magenta/red sleeves and a grey-green glove under uneven light;
    // the old skin/white/black-only palette classified all of these as 0.
    if(r>52 && g>28 && r>g*1.06 && r>b*1.16 && r<g*2.15 && b>r*.31 && b<g*1.11)return 1;
    if(max<85 && spread<34)return 3;
    // Include light grey and desaturated gloves without treating warm,
    // saturated game art as neutral material.
    if(min>102 && spread<max*.18)return 2;
    // A shared chromatic class joins differently coloured gloves and sleeves
    // into one moving component. Component size, radial span and frame
    // difference below reject most isolated notes and static cabinet lights.
    if(max>68 && spread>Math.max(18,max*.20))return 4;
    return 0;
  }
  // A flash on either side of the centre lights the entire C sensor.
  function localFlash(sensor){
    const rgb=sensor.context,split=sensor.splitCenter;
    let gold=0,core=0,left=0,right=0;
    for(let i=0;i<1024;i++){
      const r=rgb[3*i],g=rgb[3*i+1],b=rgb[3*i+2],x=i%32,y=i>>5;
      const yellow=r>=145 && g>=r*.55 && g<=r*1.12 && b<=g*.74;
      if(yellow){
        gold++;
        if(x>=9 && x<23 && y>=9 && y<23)core++;
      }
      if(!split || y<10 || y>=22 || x<1 || x>=31 || (x>=10 && x<22))continue;
      if(yellow){if(x<10)left++;else right++;}
    }
    const level=core/196-(gold-core)/828;
    if(!split)return level;
    const background=(gold-left-right)/808;
    return Math.max(level,Math.max(left,right)/108-background);
  }
  function tracker(){
    const size=128,N=size*size;
    const mask=new Uint8Array(N),tone=new Uint8Array(N),seen=new Uint8Array(N);
    const prior=new Uint8Array(N),queue=new Int32Array(N);
    const lights=new Map(),pulses=new Map(),words=new Map(),brief=new Map(),regionStates=new Map();
    // Motion blur or cropping can prevent a complete 21-point pose.
    // Search only a due sensor for a new narrow tip with a wider palm
    // behind it. Wide sleeves, isolated sprites and static colours fail.
    const rays=Array.from({length:12},(_,i)=>[Math.cos(i*Math.PI/6),Math.sin(i*Math.PI/6)]);
    function movingTip(center,inZone){
      const cx=Math.round(center.x),cy=Math.round(center.y);
      for(let y=cy-4;y<=cy+4;y++)for(let x=cx-4;x<=cx+4;x++){
        if(x<0||y<0||x>=size||y>=size)continue;
        const i=y*size+x,kind=tone[i];
        if(!kind || prior[i]===kind || !inZone(x,y))continue;
        for(const [dx,dy] of rays){
          const match=(along,side=0)=>{
            const u=Math.round(x+dx*along-dy*side),v=Math.round(y+dy*along+dx*side);
            return u>=0 && v>=0 && u<size && v<size && tone[v*size+u]===kind;
          };
          if(match(-2) || !match(2) || !match(4) || !match(6))continue;
          if(match(2,3) || match(2,-3) || match(4,3) || match(4,-3))continue;
          if(!match(3,1) && !match(3,-1))continue;
          for(const d of [9,12,15]){
            if(!match(d))break;
            if(match(d,-3) && match(d,3) && match(d+2,-2) && match(d+2,2))return true;
          }
        }
      }
      return false;
    }
    let previous=[],last=-Infinity,stamp=-Infinity,occludedUntil=-Infinity,cameraMode;
    let predicted=new Map(),predictionTime=-Infinity;
    function handGapFor(pose){
      const ms=Math.max(pose?.resultIntervalMs||0,pose?.inferenceMs||0);
      return ms>80 ? clamp(ms/1000*1.12+.055,.09,.34) : .065;
    }
    function reset(){
      previous=[];last=stamp=occludedUntil=-Infinity;
      // The caller can still query this frame's mask after losing the
      // judgement ring. It is cleared at the start of the next update.
      lights.clear();pulses.clear();words.clear();brief.clear();regionStates.clear();prior.fill(0);
      predicted.clear();predictionTime=-Infinity;
    }
    function update(image,ring,zones,time,pose,notes=[],at=time,assist={}){
      const camera=!ring.direct;
      if(time<last || time-last>.23 || cameraMode!==camera)reset();
      cameraMode=camera;
      const fresh=time>last;
      const width=image.width,height=image.height;
      const radius=Math.max(ring.xx,ring.yy);
      // The first-person footage places hands and forearms outside the
      // judgement ring. Use a wider playfield mask so edge-entering hands
      // remain represented instead of being clipped at 1.5 ring radii.
      const fieldSpan=ring.pov?3.65:3.43;
      const cell=radius*fieldSpan/size;
      const left=ring.x-radius*fieldSpan/2,top=ring.y-radius*fieldSpan/2;
      const world=p=>({x:(p.x*width-left)/cell,y:(p.y*height-top)/cell});
      const idx=p=>p.x<0||p.y<0||p.x>=size||p.y>=size?-1:Math.floor(p.y)*size+Math.floor(p.x);
      function disc(p,r,kind){
        for(let y=Math.max(0,Math.floor(p.y-r));y<=Math.min(size-1,p.y+r);y++)
          for(let x=Math.max(0,Math.floor(p.x-r));x<=Math.min(size-1,p.x+r);x++)
            if((x-p.x)**2+(y-p.y)**2<=r*r)mask[y*size+x]=kind;
      }
      function convexHull(points){
        const sorted=points.filter(p=>Number.isFinite(p.x)&&Number.isFinite(p.y))
          .map(p=>({x:p.x,y:p.y})).sort((a,b)=>a.x-b.x||a.y-b.y);
        if(sorted.length<3)return sorted;
        const cross=(o,a,b)=>(a.x-o.x)*(b.y-o.y)-(a.y-o.y)*(b.x-o.x);
        const lower=[];
        for(const p of sorted){while(lower.length>=2&&cross(lower.at(-2),lower.at(-1),p)<=0)lower.pop();lower.push(p);}
        const upper=[];
        for(let i=sorted.length-1;i>=0;i--){const p=sorted[i];while(upper.length>=2&&cross(upper.at(-2),upper.at(-1),p)<=0)upper.pop();upper.push(p);}
        lower.pop();upper.pop();return lower.concat(upper);
      }
      function fillPolygon(points,kind){
        if(points.length<3)return;
        const minX=Math.max(0,Math.floor(Math.min(...points.map(p=>p.x))));
        const maxX=Math.min(size-1,Math.ceil(Math.max(...points.map(p=>p.x))));
        const minY=Math.max(0,Math.floor(Math.min(...points.map(p=>p.y))));
        const maxY=Math.min(size-1,Math.ceil(Math.max(...points.map(p=>p.y))));
        for(let y=minY;y<=maxY;y++)for(let x=minX;x<=maxX;x++)
          if(contains({x:x+.5,y:y+.5},points))mask[y*size+x]=kind;
      }
      const types=new Set();
      mask.fill(0);
      if(camera){
        // Find substantial moving, edge-connected silhouettes, including a
        // sleeve without visible fingers. Reject isolated game sprites and
        // full-screen brightness changes. Compare in playfield coordinates.
        for(let y=0,k=0;y<size;y++)for(let x=0;x<size;x++,k++){
          const u=Math.round(left+(x+.5)*cell),v=Math.round(top+(y+.5)*cell);
          tone[k]=u<0||v<0||u>=width||v>=height?0:material(image.data,4*(v*width+u));
        }
        seen.fill(0);
        for(let i=0;i<N;i++){
          if(!tone[i] || seen[i])continue;
          let n=1,near=Infinity,far=0,change=0,minX=size,minY=size,maxX=0,maxY=0;
          queue[0]=i;seen[i]=1;
          for(let j=0;j<n;j++){
            const p=queue[j],x=p%size,y=p/size|0;
            const d=(x-size/2)**2+(y-size/2)**2;
            near=Math.min(near,d);far=Math.max(far,d);
            minX=Math.min(x,minX);maxX=Math.max(x,maxX);minY=Math.min(y,minY);maxY=Math.max(y,maxY);
            if(tone[p]!==prior[p])change++;
            for(const q of [p-1,p+1,p-size,p+size]){
              if(!seen[q] && tone[q]===tone[i] && Math.abs(q%size-x)<=1){seen[q]=1;queue[n++]=q;}
            }
          }
          const span=Math.max(maxX-minX,maxY-minY);
          const touchesBorder=minX<=1 || minY<=1 || maxX>=size-2 || maxY>=size-2;
          if(n<90 || n>N*.16 || near>36**2 || far<40**2 || span<16 || n/span<3.2 || n/span>24)continue;
          if(tone[i]!==1 && (last===-Infinity || change<12 && time>occludedUntil))continue;
          // Saturated colours are common in the game itself. Accept a
          // chromatic component only when it reaches the crop edge or has
          // the broad, elongated footprint expected from a hand/forearm.
          if(tone[i]===4 && !touchesBorder && (n<220 || span<22 || change<18))continue;
          if(change>=12)occludedUntil=time+.18;
          for(let j=0;j<n;j++)mask[queue[j]]=3;
          types.add('前臂遮挡');
          if(tone[i]===4)types.add('彩色手套/袖口遮挡');
        }
      }
      // CPU inference can take longer than one camera frame. Keep a bounded
      // pose-age window rather than discarding every result after 145ms.
      const poseAge=pose && Number.isFinite(pose.time) ? time-pose.time : Infinity;
      const maxPoseAge=clamp((Math.max(pose?.inferenceMs||0,pose?.resultIntervalMs||0)/1000)+.12,.18,.48);
      const valid=camera && pose && pose.time>=stamp && time>=pose.time && poseAge<=maxPoseAge;
      const newPose=valid && pose.time>stamp;
      const targets=newPose ? targetsAt(notes,at-(time-pose.time)) : null;
      const current=[],palms=[],candidates=[],regionCandidates=[],evidence=[];
      // Capture geometry and measured coordinates belong to the same frame.
      // Predicted/smoothed landmarks are for the live mask and overlay only.
      const captureRing=pose?.captureRing||ring;
      const cr=Math.max(captureRing.xx,captureRing.yy);
      const captureSpan=captureRing.pov?3.65:3.43,cc=cr*captureSpan/size;
      const captureWorld=p=>({x:(p.x*width-captureRing.x+cr*captureSpan/2)/cc,
        y:(p.y*height-captureRing.y+cr*captureSpan/2)/cc});
      let rejectedHands=0;
      if(valid)for(let handIndex=0;handIndex<pose.hands.length;handIndex++){
        const hand=pose.hands[handIndex];
        if(hand.length!==21 || hand.some(p=>!Number.isFinite(p.x) || !Number.isFinite(p.y)))continue;
        const measured=pose.measuredHands?.[handIndex]||hand;
        if(measured.length!==21 || measured.some(p=>!Number.isFinite(p.x)||!Number.isFinite(p.y)))continue;
        const pts=measured.map(captureWorld),wrist=pts[0],base=pts[9];
        const palmWidth=distance(pts[5],pts[17]);
        // The previous 24/38px hard limits made close-camera hands disappear:
        // Small and close-camera hands vary substantially in projected size.
        // Reject only degenerate landmarks or a hand larger than almost the field.
        if(palmWidth<1.0 || palmWidth>96){rejectedHands++;continue;}
        const center=mix(wrist,base,.55);
        const axis={x:(base.x-wrist.x)/palmWidth,y:(base.y-wrist.y)/palmWidth};
        current.push({hand,measured,pts,displayPts:hand.map(world),center,axis,width:palmWidth,handIndex,
          handedness:pose.handedness?.[handIndex]||null});
      }
      if(current.length)matchPalms(current,previous,pose.time);
      for(const entry of current){
        const {hand,measured,pts,displayPts,center,axis,width:palmWidth,old,handIndex,handedness}=entry;
        const wrist=pts[0],base=pts[9],dt=old ? pose.time-old.time : 0;
        const displayCenter=mix(displayPts[0],displayPts[9],.55);
        const displayWidth=distance(displayPts[5],displayPts[17]);
        const samples=[displayCenter,...[0,5,9,13,17,6,10,14,18].map(i=>displayPts[i])];
        const skin=samples.filter(p=>tone[idx(p)]===1).length;
        const glove=skin<3 && samples.filter(p=>tone[idx(p)]>=2).length>=4;
        const tag=glove?'手套':'手部';
        // Palm scale changes are common with perspective and camera angle.
        // Keep this as a display hint; it must not veto every fingertip.
        const lifting=old && (palmWidth>old.width*1.23 || palmWidth>old.rest*(old.lifting ? 1.12 : 1.29));
        const rest=old ? (lifting ? old.rest : old.rest*.83+palmWidth*.17) : palmWidth;
        const velocity=dt>0 ? {x:(center.x-old.center.x)/dt*.55+(old.velocity?.x||0)*.45,
          y:(center.y-old.center.y)/dt*.55+(old.velocity?.y||0)*.45} : old?.velocity||{x:0,y:0};
        const fingers=new Map();
        const palm={center,axis,width:palmWidth,lifting,rest,velocity,fingers,time:pose.time,
          handIndex,handedness,measured};
        palms.push(palm);
        types.add(lifting?tag+'抬起':tag);
        const kind=glove?2:1;
        disc(displayCenter,displayWidth*.55,kind);
        // Fill the projected palm hull rather than treating the palm as a
        // circular blob. This supports side-on hands and broad palm contacts.
        fillPolygon(convexHull([0,1,5,9,13,17].map(i=>displayPts[i])),kind);
        for(const end of [4,8,12,16,20]){
          let p=displayPts[0];
          for(let i=end-3;i<=end;i++){
            const q=displayPts[i],steps=Math.ceil(distance(p,q));
            for(let j=0;j<=steps;j++)disc(mix(p,q,j/(steps||1)),Math.max(1.5,displayWidth*.17),kind);
            p=q;
          }
          // A fingertip is an area. The larger pad disk is used only for
          // occlusion/coverage visualization; touch confirmation still uses
          // temporal and zone evidence below.
          disc(displayPts[end],Math.max(2,displayWidth*.20),kind);
          const oldFinger=old?.fingers.get(end);
          const state=newPose ? fingerState(measured,pts,end,oldFinger,pose.zones||zones,
            captureWorld,width/cc,palmWidth,dt) : oldFinger;
          if(state)fingers.set(end,state);
          if(newPose && state?.key && !state.missFrames && !state.raised && !state.switchPending){
            // Use the measured pad mapping, not a predicted or held zone.
            const actual=zoneAt(measured[end],pose.zones||zones);
            const pad=zoneAt(mix(measured[end],measured[end-1],.36),pose.zones||zones);
            if([actual,pad].some(k=>touchKey(k)===state.key))evidence.push({key:state.key,kind:'finger',
              score:state.score,down:state.down,hand:handIndex,point:measured[end]});
          }
          if(state){
            const labels={4:'拇指',8:'食指',12:'中指',16:'无名指',20:'小指'};
            candidates.push({hand:handIndex,side:handedness,finger:labels[end],
              point:hand[end],key:state.key||null,score:state.score||0,
              down:!!state.down,quick:!!state.quick,reason:state.reason||'追踪预测',
              bent:!!state.bent,raised:!!state.raised,straightness:state.straightness||0,
              predicted:!!pose.predictedMs,switchPending:!!state.switchPending,
              measuredPoint:measured[end],end});
          }
        }
        if(newPose){
          quickContacts(palm,old,targets);
          // Diagnostics must reflect quick-contact promotions in this pose.
          for(const c of candidates)if(c.hand===handIndex && c.end){
            const state=fingers.get(c.end);
            if(state?.quick){c.down=true;c.quick=true;c.reason='快速点按估计';}
          }
        }
        // Continue behind the wrist only while the sampled pixels agree.
        const armTone=tone[idx(mix(displayPts[9],displayPts[0],1.35))];
        if(armTone)for(let step=0;step<20;step++){
          const p=mix(displayPts[9],displayPts[0],1.15+.18*step);
          if(tone[idx(p)]!==armTone && step>1)break;
          disc(p,displayWidth*.47,3);types.add('前臂遮挡');
        }
      }
      if(newPose){
        stamp=pose.time;
        // Bridge one missing detection without reviving a folded finger
        // or clearing the other hand when its neighbour lifts.
        const handGap=handGapFor(pose);
        for(const old of previous)if(stamp-old.time<=handGap && !current.some(p=>p.old===old)){
          const fingers=new Map([...old.fingers].filter(([,tip])=>tip.down));
          if(fingers.size)palms.push({...old,fingers});
        }
        previous=palms;
      }
      const touches=new Map();
      for(const palm of previous)if(time-palm.time<=(palm.time===stamp ? Math.max(.32,maxPoseAge) : handGapFor(pose)))
        for(const tip of palm.fingers.values())if(tip.down){
          touches.set(tip.key,'finger');
          if(tip.quick)types.add('快速点按');
        }
      // Palm contact uses the measured palm hull, not the predicted occlusion
      // mask (which also includes fingers and sleeves). Keep an estimate across
      // render frames, but do not promote it without fresh visual evidence.
      if(newPose && camera){
        const seenRegions=new Set(),sourceZones=pose.zones||zones,oldRegions=new Map(regionStates);
        const measuredPalms=current.map(p=>({p,hull:convexHull([0,1,5,9,13,17].map(i=>p.measured[i]))}));
        for(const z of sourceZones.values()){
          if(!z.polygon?.length)continue;
          const key=touchKey(z.key),center=captureWorld(z.center);
          let palm=null,ratio=0;
          for(const item of measuredPalms){
            if(item.hull.length<3 || z.points?.length!==4)continue;
            const [a,b,c,d]=z.points;let count=0;
            for(let i=0;i<7;i++)for(let j=0;j<7;j++){
              const v=(i+.5)/7,u=(j+.5)/7;
              if(contains(mix(mix(a,d,v),mix(b,c,v),u),item.hull))count++;
            }
            if(count/49>ratio){ratio=count/49;palm=palms.find(p=>p.measured===item.p.measured);}
          }
          if(ratio<.10||!palm)continue;
          const old=oldRegions.get(key);
          const movement=old ? distance(palm.center,old.center) : Infinity;
          const stable=!!old && old.time<pose.time && !palm.lifting && pose.time-old.time<=.18 &&
            ratio>=Math.min(.24,old.ratio*.68) && movement<=Math.max(4,palm.width*.48);
          const down=stable && ratio>=.22 && (!!targets?.has(key)||!!old?.down);
          const score=clamp(ratio*1.45+(stable ? .24 : 0));
          if(ratio>=.16)evidence.push({key,kind:'palm',ratio,score,down,stable,lifting:palm.lifting,
            hand:palm.handIndex,point:z.center});
          const entry={time:pose.time,ratio,center:palm.center,score,down,stable,
            point:z.center,hand:palm.handIndex,side:palm.handedness};
          // C1/C2 represent one logical sensor; retain stronger coverage.
          if(seenRegions.has(key) && regionStates.get(key).ratio>=ratio)continue;
          seenRegions.add(key);regionStates.set(key,entry);
        }
        for(const [key,state] of regionStates)if(!seenRegions.has(key) && pose.time-state.time>.065)
          regionStates.delete(key);
      }
      for(const [key,state] of regionStates){
        if(time-state.time>Math.min(.20,Math.max(.085,(pose?.resultIntervalMs||0)/1000+.035))){regionStates.delete(key);continue;}
        regionCandidates.push({key,ratio:state.ratio,score:state.score,center:state.point,stable:state.stable});
        candidates.push({hand:state.hand,side:state.side,finger:'掌区',point:zones.get(key)?.center||state.point,
          key,score:state.score,down:state.down,reason:state.down?'掌面接触估计':state.stable?'掌区持续覆盖':'掌区覆盖候选'});
        if(state.down){if(!touches.has(key))touches.set(key,'palm');types.add('掌面估计');}
        else types.add('掌区候选');
      }
      if(camera && fresh){
        if(last!==-Infinity && time-last<=.085 && current.length<2){
          for(const key of targetsAt(notes,at)){
            const z=zones.get(key);
            if(!z || touches.has(key))continue;
            const center=world(z.center);
            if(current.some(p=>p.displayPts.some(point=>distance(point,center)<6)))continue;
            const inside=(x,y)=>touchKey(zoneAt({x:(left+(x+.5)*cell)/width,
              y:(top+(y+.5)*cell)/height},zones))===key;
            if(movingTip(center,inside))brief.set(key,time);
          }
        }
        prior.set(tone);
      }
      for(const [key,onset] of brief){
        const z=zones.get(key),center=z && world(z.center);
        if(!center || time-onset>.055 || current.some(p=>p.displayPts.some(point=>distance(point,center)<6))){
          brief.delete(key);
        }else{
          touches.set(key,'finger');types.add('指尖轮廓');
          disc(center,3,1);
        }
      }
      function covered(points,threshold=.24){
        if(!camera || points?.length!==4)return false;
        const [a,b,c,d]=points.map(world);
        let hit=0;
        for(let i=0;i<7;i++){
          const v=(i+.5)/7,l=mix(a,d,v),r=mix(b,c,v);
          for(let j=0;j<7;j++)if(mask[idx(mix(l,r,(j+.5)/7))])hit++;
        }
        return hit>=threshold*49;
      }
      function goldPulse(key,level){
        const old=pulses.get(key);
        if(old?.time===time)return;
        const bright=level>(old?.count ? .20 : .27);
        const count=old && time-old.time<=.105 && bright ? old.count+1 : 0;
        if(!bright || count)pulses.set(key,{time,count});
        if(count===2)lights.set(key,time);
      }
      // A local judgement flash can light a zone even in direct capture.
      // It is a display hint only. Suppress it while a note sprite overlaps.
      function feedback(regions,events){
        const hidden=new Set();
        for(const sensor of regions){
          if(!sensor.touch)continue;
          if(sensor.sprite || covered(sensor.points)){
            hidden.add(sensor.key);
            continue;
          }
          const f=sensor.flash;
          if(f?.sent && f.index>=1 && time-f.onset<.14 && time-f.last<.08)
            lights.set(touchKey(sensor.key),time);
          // Gold is a useful contact cue even though it cannot identify
          // a loss. Keep its state separate from the scoring flash.
          if(fresh && sensor.context?.length===3072)goldPulse(sensor.key,localFlash(sensor));
        }
        // Raw lettering candidates can appear for one frame. Do not let
        // duplicate matches in the same image confirm each other.
        if(fresh){
          const seen=new Set();
          for(const hit of events){
            if(!hit.center || hidden.has(hit.key) || !['GREAT','GOOD','PERFECT','CRITICAL PERFECT'].includes(hit.name))continue;
            const id=hit.key+' '+hit.name,last=words.get(id);
            if(last<time && time-last<=.105)lights.set(touchKey(hit.key),time);
            words.set(id,time);seen.add(id);
          }
          for(const id of words.keys())if(!seen.has(id))words.delete(id);
        }
        for(const [key,at] of lights){
          if(time-at>.105)lights.delete(key);
          else if(!touches.has(touchKey(key)))touches.set(touchKey(key),'feedback');
        }
      }
      // The chart fusion layer has its own output. A delayed worker pose is
      // associated with its capture-time chart and captured geometry only.
      const expected=assist.enabled===false?new Map():fusion.targets(notes,at,ring,zones,zoneAt,{...assist,visual:assist.visualTime!=null && Math.abs(time-assist.visualTime)<=.12?assist.visual:[]});
      if(!camera || assist.enabled===false || !notes.length || !valid){predicted.clear();predictionTime=-Infinity;}
      else if(newPose){
        const snapshots=(assist.visualHistory||[]).filter(s=>Math.abs(s.time-pose.time)<=.12)
          .sort((a,b)=>Math.abs(a.time-pose.time)-Math.abs(b.time-pose.time));
        const visual=snapshots[0]?.segments || (assist.visualTime==null || Math.abs(assist.visualTime-pose.time)>.12?[]:assist.visual);
        const captured=fusion.targets(notes,at-(time-pose.time),captureRing,pose.zones||zones,zoneAt,{...assist,visual});
        predicted=fusion.estimate(captured,evidence);predictionTime=pose.time;
      }
      // No ghost touches across the end of a hold, seek, or loss of a hand.
      const predictionLimit=Math.min(.28,Math.max(.075,(pose?.resultIntervalMs||0)/1000+.025,(pose?.inferenceMs||0)/1000+.025));
      const predictions=new Map();
      if(time-predictionTime<=predictionLimit)for(const [key,p] of predicted){
        const live=expected.get(key)||[];
        if(live.some(t=>t.note.id==null?p.types.includes(t.note.type):p.noteIds.includes(t.note.id)))predictions.set(key,p);
      }
      if(fresh)last=time;
      const diagnostics={hands:current.length,rejectedHands,fingers:candidates.length,
        inZone:candidates.filter(c=>c.key).length,
        confirmed:candidates.filter(c=>c.down).length,
        bentCandidates:candidates.filter(c=>c.key&&c.bent).length,
        releasePending:candidates.filter(c=>c.reason==='抬起候选：等待确认').length,
        heldThroughMiss:candidates.filter(c=>c.reason==='单帧触区丢失：保持接触').length,
        zoneDebounced:candidates.filter(c=>c.switchPending).length,
        poseAge:Number.isFinite(poseAge)?poseAge:null,
        inferenceMs:pose?.inferenceMs??null,
        enhancedRetry:!!pose?.enhancedRetry,
        poseValid:!!valid};
      return {touches,types,covered,feedback,candidates,regionCandidates,diagnostics,predictions,expected,
        predictionAge:predicted.size?Math.max(0,time-predictionTime):null};
    }
    return {update,reset};
  }
  function stream(){
    let worker=null,ready=false,busy=false,preparing=false,failed=false,pose=null;
    let seq=0,after=0,lastSeen=-Infinity,lastResultTime=-Infinity;
    let pending=null,inflight=null,epoch=0,previousPose=null;
    let bitmapSupported=typeof createImageBitmap==='function';
    let lastInferenceMs=null,lastPrepMs=null,lastError='',delegate='--',lastEnhancedRetry=false,lastEnhancedDetected=false,lastEnhancedMs=null,lastMissingHandRetry=false,lastEnhancedFirst=false;
    let lastResultWall=0,resultIntervalMs=null;
    const INPUT_MAX=448,POV_INPUT_MAX=512;
    let lastCropWidth=null,lastCropHeight=null,lastSourceCropWidth=null,lastSourceCropHeight=null;
    function reset(){
      pose=null;previousPose=null;after=seq;lastSeen=-Infinity;lastResultTime=-Infinity;
      lastInferenceMs=null;lastPrepMs=null;lastResultWall=0;resultIntervalMs=null;lastEnhancedRetry=false;lastEnhancedDetected=false;lastEnhancedMs=null;lastMissingHandRetry=false;lastEnhancedFirst=false;
      lastCropWidth=lastCropHeight=lastSourceCropWidth=lastSourceCropHeight=null;
      pending=null;epoch++;
    }
    function fail(reason=''){
      worker?.terminate();worker=null;failed=true;busy=false;preparing=false;pending=null;
      lastError=reason?String(reason):lastError||'手部 Worker 加载或推理失败';reset();
    }
    function smoothHands(hands,sides,time){
      if(!pose?.hands?.length)return hands;
      const dt=time-pose.time;
      if(dt<.008 || dt>.42)return hands;
      const previous=pose.hands,matches=new Map();
      // There are at most two hands. Compare both wrist and palm centre, and
      // prefer stable handedness; this avoids greedy identity swaps at crossings.
      let bestCost=Infinity,bestMap=[];
      function assign(i,taken,cost,map){
        if(cost>=bestCost)return;
        if(i===hands.length){bestCost=cost;bestMap=map.slice();return;}
        assign(i+1,taken,cost+3.2,[...map,-1]);
        for(let j=0;j<previous.length;j++){
          if(taken.has(j))continue;
          const cur=hands[i],old=previous[j];
          const scale=Math.max(.018,Math.hypot(cur[5].x-cur[17].x,cur[5].y-cur[17].y),
            Math.hypot(old[5].x-old[17].x,old[5].y-old[17].y));
          const wrist=distance(cur[0],old[0]),palm=distance(cur[9],old[9]);
          const side=sides?.[i],oldSide=pose.handedness?.[j];
          const sidePenalty=side&&oldSide&&side!=='Unknown'&&oldSide!=='Unknown'?
            (side===oldSide?-.65:.85):0;
          const scalePenalty=.25*Math.abs(Math.log(Math.max(.005,
            Math.hypot(cur[5].x-cur[17].x,cur[5].y-cur[17].y))/Math.max(.005,
            Math.hypot(old[5].x-old[17].x,old[5].y-old[17].y))));
          const value=(wrist+.55*palm)/scale+sidePenalty+scalePenalty;
          if(value>3.2)continue;
          taken.add(j);assign(i+1,taken,cost+value,[...map,j]);taken.delete(j);
        }
      }
      assign(0,new Set(),0,[]);
      for(let i=0;i<hands.length;i++)if(bestMap[i]>=0)matches.set(i,previous[bestMap[i]]);
      return hands.map((hand,index)=>{
        const old=matches.get(index);
        if(!old)return hand;
        const palmScale=Math.max(.018,Math.hypot(hand[5].x-hand[17].x,hand[5].y-hand[17].y));
        return hand.map((point,i)=>{
          const before=old[i],delta=distance(point,before),speed=delta/dt;
          // Adaptive causal smoothing: damp stationary landmark jitter, but
          // approach the raw point quickly when a finger or hand moves fast.
          if(delta>Math.max(.13,palmScale*2.5))return point;
          const alpha=clamp(.54+speed*.42,.54,.91);
          return {x:before.x+(point.x-before.x)*alpha,
            y:before.y+(point.y-before.y)*alpha,
            z:Number.isFinite(point.z)&&Number.isFinite(before.z)?before.z+(point.z-before.z)*Math.min(.92,alpha+.08):point.z};
        });
      });
    }
    function ensureWorker(){
      if(worker || failed || typeof Worker==='undefined')return;
      try{
        worker=new Worker('hand-worker.js?v=20261215-1');
        worker.onerror=event=>fail(event?.message||'手部 Worker 加载失败');
        worker.onmessage=({data})=>{
          if(data.error){fail(String(data.error));return;}
          if(data.ready){ready=true;delegate=data.delegate||'CPU';if(data.warning)lastError=data.warning;pump();return;}
          busy=false;
          const meta=inflight;inflight=null;
          if(data.id<=after || !meta || meta.epoch!==epoch){pump();return;}
          const now=performance.now();
          if(lastResultWall)resultIntervalMs=now-lastResultWall;
          lastResultWall=now;
          lastInferenceMs=Number.isFinite(data.inferenceMs)?data.inferenceMs:null;
          lastPrepMs=Number.isFinite(meta.prepMs)?meta.prepMs:lastPrepMs;
          lastResultTime=data.time;
          delegate=data.delegate||delegate;
          lastEnhancedRetry=!!data.enhancedRetry;
          lastEnhancedDetected=!!data.enhancedDetected;
          lastEnhancedMs=Number.isFinite(data.enhancedMs)?data.enhancedMs:null;
          lastMissingHandRetry=!!data.missingHandRetry;lastEnhancedFirst=!!data.enhancedFirst;
          const {x,y,w,h,zones,captureRing}=meta.crop;
          lastCropWidth=meta.crop.inputWidth||null;lastCropHeight=meta.crop.inputHeight||null;
          lastSourceCropWidth=meta.crop.sourceWidth||null;lastSourceCropHeight=meta.crop.sourceHeight||null;
          const handedness=data.handedness||[];
          const mapped=(data.hands||[]).map(hand=>hand.map(p=>({
            x:x+p.x*w,y:y+p.y*h,z:p.z*w
          })));
          const smoothed=smoothHands(mapped,handedness,data.time);
          previousPose=pose;
          pose={time:data.time,zones,captureRing,measuredHands:mapped,inferenceMs:lastInferenceMs,resultIntervalMs,delegate,
            handedness,handednessScores:data.handednessScores||[],hands:smoothed,
            enhancedRetry:lastEnhancedRetry,enhancedDetected:lastEnhancedDetected,
            enhancedMs:lastEnhancedMs,missingHandRetry:lastMissingHandRetry,enhancedFirst:lastEnhancedFirst,rawHandCount:data.rawHandCount??mapped.length};
          pump();
        };
      }catch(error){fail(String(error));}
    }
    function cropSpec(frame){
      const {image,ring,zones}=frame;
      const radius=Math.max(ring.xx,ring.yy);
      // POV hands frequently enter from the left/right edges. The old 1.43r
      // square clipped fingertips at both sides in portrait footage. Expand
      // the POV crop to 1.825r while keeping the model input bounded.
      const half=radius*(ring.pov?1.825:1.43);
      const sx=Math.max(0,Math.floor(ring.x-half));
      const sy=Math.max(0,Math.floor(ring.y-half));
      const ex=Math.min(image.width,Math.ceil(ring.x+half));
      const ey=Math.min(image.height,Math.ceil(ring.y+half));
      const sw=ex-sx,sh=ey-sy;
      if(sw<16 || sh<16)return null;
      const inputMax=ring.pov && delegate==='GPU'?POV_INPUT_MAX:INPUT_MAX;
      const scale=Math.min(1,inputMax/Math.max(sw,sh));
      const width=Math.max(1,Math.round(sw*scale)),height=Math.max(1,Math.round(sh*scale));
      return {sx,sy,sw,sh,width,height,
        crop:{x:sx/image.width,y:sy/image.height,w:sw/image.width,
          h:sh/image.height,zones,captureRing:{...ring},
          sourceWidth:sw,sourceHeight:sh,inputWidth:width,inputHeight:height}};
    }
    function fallbackPixels(image,spec){
      const {sx,sy,sw,sh,width,height}=spec;
      const pixels=new Uint8ClampedArray(width*height*4);
      for(let j=0;j<height;j++)for(let i=0;i<width;i++){
        const px=Math.min(sw-1,Math.floor((i+.5)*sw/width));
        const py=Math.min(sh-1,Math.floor((j+.5)*sh/height));
        const src=((sy+py)*image.width+sx+px)*4,dst=(j*width+i)*4;
        pixels[dst]=image.data[src];pixels[dst+1]=image.data[src+1];
        pixels[dst+2]=image.data[src+2];pixels[dst+3]=image.data[src+3];
      }
      return pixels;
    }
    function send(frame,spec,payload,transfer,prepMs){
      if(frame.epoch!==epoch){payload.bitmap?.close?.();pump();return;}
      const id=++seq;
      inflight={id,epoch:frame.epoch,crop:spec.crop,prepMs};
      busy=true;
      try{worker.postMessage({...payload,id,time:frame.time},transfer||[]);}
      catch(error){busy=false;inflight=null;payload.bitmap?.close?.();
        lastError=String(error);fail(lastError);}
    }
    function pump(){
      if(!ready || busy || preparing || !pending || failed)return;
      const frame=pending;pending=null;
      const spec=cropSpec(frame);
      if(!spec){pump();return;}
      if(bitmapSupported){
        preparing=true;
        const started=performance.now();
        createImageBitmap(frame.image,spec.sx,spec.sy,spec.sw,spec.sh,{
          resizeWidth:spec.width,resizeHeight:spec.height,resizeQuality:'low'
        }).then(bitmap=>{
          preparing=false;
          send(frame,spec,{bitmap},[bitmap],performance.now()-started);
        }).catch(error=>{
          preparing=false;
          // Browser implementations without ImageData crop support retain a
          // safe typed-array path. This is slower but does not disable tracking.
          bitmapSupported=false;
          lastError='ImageBitmap fallback: '+String(error);
          const pixels=fallbackPixels(frame.image,spec);
          send(frame,spec,{pixels,width:spec.width,height:spec.height},[pixels.buffer],0);
        });
        return;
      }
      const pixels=fallbackPixels(frame.image,spec);
      send(frame,spec,{pixels,width:spec.width,height:spec.height},[pixels.buffer],0);
    }
    function presentPose(time){
      if(!pose)return null;
      const age=Math.max(0,time-pose.time),lead=Math.min(.12,age);
      if(!lead || !previousPose)return {...pose,predictedMs:0};
      const dt=pose.time-previousPose.time;
      if(dt<.012 || dt>.52)return {...pose,predictedMs:0};
      const used=new Set();
      const hands=pose.hands.map((hand,index)=>{
        const side=pose.handedness?.[index];
        let match=-1,best=Infinity;
        for(let j=0;j<previousPose.hands.length;j++){
          if(used.has(j))continue;
          const oldSide=previousPose.handedness?.[j];
          const same=side && oldSide && side!=='Unknown' && oldSide!=='Unknown' && side===oldSide;
          const wrist=hand[0],oldWrist=previousPose.hands[j][0];
          const d=Math.hypot(wrist.x-oldWrist.x,wrist.y-oldWrist.y);
          const cost=d-(same ? 0.035 : 0);
          if(cost<best){best=cost;match=j;}
        }
        if(match<0 || best>.28)return hand;
        used.add(match);
        const before=previousPose.hands[match];
        const palmScale=Math.hypot(hand[5].x-hand[17].x,hand[5].y-hand[17].y);
        const maxShift=Math.max(.008,palmScale*1.35);
        return hand.map((point,i)=>{
          const old=before[i];
          let dx=(point.x-old.x)/dt*lead,dy=(point.y-old.y)/dt*lead;
          const length=Math.hypot(dx,dy);
          if(length>maxShift){dx*=maxShift/length;dy*=maxShift/length;}
          const dz=(point.z-old.z)/dt*lead;
          return {x:point.x+dx,y:point.y+dy,z:point.z+dz};
        });
      });
      return {...pose,hands,predictedMs:lead*1000};
    }
    function sample(image,ring,time,zones){
      if(failed || typeof Worker==='undefined')return null;
      ensureWorker();
      if(time<lastSeen)reset();
      const isNew=time>lastSeen;
      lastSeen=time;
      // One in-flight inference plus one replaceable latest frame. Never build
      // a FIFO of old frames: a slow model must not trail live video by a queue.
      if(isNew)pending={image,ring,time,zones,epoch};
      pump();
      return presentPose(time);
    }
    return {sample,reset,
      status:()=>failed?'手部模型不可用':ready?'手部模型就绪 ('+delegate+')':'加载手部模型',
      metrics:()=>({ready,busy:busy||preparing,preparing,pending:!!pending,failed,
        inferenceMs:lastInferenceMs,prepMs:lastPrepMs,resultTime:lastResultTime,
        cropWidth:lastCropWidth,cropHeight:lastCropHeight,
        sourceCropWidth:lastSourceCropWidth,sourceCropHeight:lastSourceCropHeight,
        captureAgeMs:Number.isFinite(lastSeen)&&Number.isFinite(lastResultTime)?Math.max(0,(lastSeen-lastResultTime)*1000):null,
        resultIntervalMs,delegate,error:lastError,poseAge:pose?pose.time:null,
        enhancedRetry:lastEnhancedRetry,enhancedDetected:lastEnhancedDetected,enhancedMs:lastEnhancedMs,missingHandRetry:lastMissingHandRetry,enhancedFirst:lastEnhancedFirst,
        handCount:pose?.hands?.length??0,
        predictedMs:pose&&Number.isFinite(lastSeen)?Math.min(120,Math.max(0,lastSeen-pose.time)*1000):0})};
  }
  return {tracker,stream,zoneAt};
})();
if(typeof module!=='undefined')module.exports=contacts;
