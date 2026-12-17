'use strict';
// Automatic regions are session data. They never overwrite camera templates.
const fieldMonitor=(()=>{
  let ring=null,keys=[],zones=null,worker=null,asyncSearch=true,lastSearch=-Infinity,missing=null;
  let tracks=new Map(),words=new Map(),lastDraw=-Infinity,lastPreview=-Infinity;
  const povVisibility=new Map();
  let segmentView=null,segmentHistory=[];
  let view={objects:[],events:[]},frozenView=null,owner=null;
  const status=el('fieldStatus'),display=el('fieldEvents');
  const active=()=>el('autoField').checked;
  const mode=()=>el('fieldMode').value;
  const camera=()=>mode()==='camera' || mode()==='pov';
  const direct=()=>mode()==='direct' || !!ring?.direct;
  const handStream=typeof contacts==='undefined'?null:contacts.stream();
  const contactTracker=typeof contacts==='undefined'?null:contacts.tracker();
  let contact=null,lastTouchDraw='';
  function drawTouches(){
    const layer=el('touchLayer');
    const debug=el('debugContacts')?.checked;
    layer.hidden=(!contact?.touches.size && !contact?.predictions?.size && !debug) || !zones || video.hidden || !video.videoWidth ||
      (!el('showTouches').checked && !debug);
    if(layer.hidden)return;
    const ctx=videoLayer(layer);
    if(!ctx)return;
    ctx.save();ctx.lineWidth=1.65*devicePixelRatio;ctx.lineJoin='round';
    if(el('showTouches').checked)for(const z of zones.values()){
      if(!z.polygon.length)continue;
      const logical=z.key.startsWith('C')?'C':z.key;
      const kind=contact?.touches.get(logical) || (contact?.predictions?.has(logical)?'chart':null);
      if(!kind)continue;
      ctx.beginPath();
      z.polygon.forEach(({x,y},i)=>i?ctx.lineTo(x*layer.width,y*layer.height):ctx.moveTo(x*layer.width,y*layer.height));
      ctx.closePath();
      ctx.fillStyle=kind==='finger'?'#23e5de50':kind==='palm'?'#43f0a550':kind==='chart'?'#b59aff55':'#ffd25350';
      ctx.strokeStyle=kind==='finger'?'#72fff1':kind==='palm'?'#43f0a5':kind==='chart'?'#c8aaff':'#ffda69';
      if(kind==='chart')ctx.setLineDash([5*devicePixelRatio,3*devicePixelRatio]);
      ctx.fill();ctx.stroke();ctx.setLineDash([]);
      if(kind!=='chart' && contact?.predictions?.has(logical)){
        ctx.strokeStyle='#c8aaff';ctx.setLineDash([5*devicePixelRatio,3*devicePixelRatio]);ctx.stroke();ctx.setLineDash([]);
      }
    }
    if(debug){
      ctx.font=`bold ${10*devicePixelRatio}px sans-serif`;
      ctx.textAlign='left';ctx.textBaseline='middle';
      for(const candidate of contact?.candidates||[]){
        const p=candidate.point;
        if(!p || !Number.isFinite(p.x) || !Number.isFinite(p.y))continue;
        const x=p.x*layer.width,y=p.y*layer.height;
        const color=candidate.down?'#43f0a5':candidate.key?'#ffd166':'#ff6b75';
        ctx.beginPath();ctx.arc(x,y,5*devicePixelRatio,0,Math.PI*2);
        ctx.fillStyle=color+'55';ctx.fill();ctx.lineWidth=1.5*devicePixelRatio;
        ctx.strokeStyle=color;ctx.stroke();
        if(candidate.predicted && candidate.measuredPoint){
          const mx=candidate.measuredPoint.x*layer.width,my=candidate.measuredPoint.y*layer.height;
          ctx.beginPath();ctx.moveTo(mx,my);ctx.lineTo(x,y);ctx.strokeStyle='#a8a8a8';ctx.stroke();
          ctx.beginPath();ctx.arc(mx,my,2*devicePixelRatio,0,Math.PI*2);ctx.fillStyle='#ffffff';ctx.fill();
        }
        const label=`${candidate.finger} ${candidate.key||'—'} ${Math.round(candidate.score*100)}%${candidate.predicted?' 预测':''}`;
        ctx.lineWidth=3*devicePixelRatio;ctx.strokeStyle='#101318';
        ctx.strokeText(label,x+7*devicePixelRatio,y-7*devicePixelRatio);
        ctx.fillStyle=color;ctx.fillText(label,x+7*devicePixelRatio,y-7*devicePixelRatio);
      }
    }
    ctx.restore();
  }
  function showContacts(time,regions){
    if(!contact)return;
    contact.feedback(regions,view.events);
    const list=[...contact.touches.keys()].join(' ');
    const state=[...contact.types].join(' · ') || (mode()==='direct'?'内录反馈':
      el('guardHands').checked?handStream.status():'手部检测已关闭');
    const d=contact.diagnostics||{};
    const metrics=handStream.metrics?.()||{};
    const rejected=(contact.candidates||[]).filter(c=>!c.key).slice(0,2)
      .map(c=>c.finger+':'+c.reason).join('、');
    const pending=(contact.candidates||[]).filter(c=>c.key&&!c.down).slice(0,2)
      .map(c=>`${c.finger} ${c.key} ${Math.round(c.score*100)}% ${c.reason}`).join('、');
    const modelError=metrics.error?' · '+metrics.error:'';
    const detail=el('debugContacts')?.checked
      ? ` · 手${d.hands??0} 拒${d.rejectedHands??0} · 指${d.fingers??0} · 区内${d.inZone??0} · 确认${d.confirmed??0}`+
        ` · 弯曲候选${d.bentCandidates??0} · 释放待确认${d.releasePending??0} · 漏帧保持${d.heldThroughMiss??0}`+
        ` · 区域去抖${d.zoneDebounced??0} · POV拟合${ring?.povConfidence==null?'--':Math.round(ring.povConfidence*100)+'%'}`+
        ` · ${metrics.delegate||'--'} · 推理${metrics.inferenceMs==null?'--':Math.round(metrics.inferenceMs)+'ms'}`+
        ` · 采集龄${metrics.captureAgeMs==null?'--':Math.round(metrics.captureAgeMs)+'ms'}`+
        ` · 预测${metrics.predictedMs==null?'--':Math.round(metrics.predictedMs)+'ms'}`+
        ` · 预处理${metrics.prepMs==null?'--':Math.round(metrics.prepMs)+'ms'}`+
        ` · 帧间隔${metrics.resultIntervalMs==null?'--':Math.round(metrics.resultIntervalMs)+'ms'}`+
        ` · 低光补检${metrics.enhancedRetry?(metrics.enhancedDetected?'命中':'未命中'):'--'}${metrics.missingHandRetry?'(双手缺失)':''}`+
        ` · 补检${metrics.enhancedMs==null?'--':Math.round(metrics.enhancedMs)+'ms'}${metrics.enhancedFirst?'(最新帧增强)':''}`+
        ` · ROI ${metrics.sourceCropWidth??'--'}×${metrics.sourceCropHeight??'--'}→${metrics.cropWidth??'--'}×${metrics.cropHeight??'--'}`+
        ` · ${metrics.pending?'最新帧待处理':''}${rejected?' · '+rejected:''}${pending?' · 候选 '+pending:''}${modelError}`
      : '';
    const predicted=[...(contact.predictions||[])].map(([k,p])=>k+' '+p.types.join('/')+(p.ambiguous?'?':'')).join(' ');
    const expected=[...(contact.expected?.keys()||[])].join(' ');
    const message=state+(list?' · 触区 '+list:' · 无视觉触摸估计')+(predicted?' · 谱面融合预测 '+predicted+' ('+Math.round((contact.predictionAge||0)*1000)+'ms)':'')+(el('debugContacts')?.checked&&expected?' · 谱面目标 '+expected:'')+detail;
    if(el('contactStatus').textContent!==message)el('contactStatus').textContent=message;
    const signature=[...contact.touches,...(contact.predictions||[])].map(([k,v])=>k+':'+(typeof v==='string'?v:v.types.join('/'))).join();
    if(signature!==lastTouchDraw || ring.pov && signature || el('debugContacts')?.checked)drawTouches();
    lastTouchDraw=signature;
  }
  el('showTouches').onchange=drawTouches;
  if(el('debugContacts'))el('debugContacts').onchange=drawTouches;
  el('guardHands').onchange=()=>resetEdges();
  el('chartContactAssist').onchange=()=>resetEdges();
  let bounds=null,lastDirect=null,lastEvidence=-Infinity,lastProbe=-Infinity;
  let touchProbes=new Map();
  function controls(){
    el('lampControl').hidden=direct();
    el('clearDirectBounds').hidden=!bounds;
  }
  function setBounds(value){
    bounds=value?.slice()??null;controls();
  }
  const slideTracker=()=>typeof slideVerdict==='undefined'?null:slideVerdict.tracker();
  let slides=slideTracker();
  let slideExpiry=0;
  const setting=id=>{
    const input=el(id);
    return Math.max(Number(input.min),Math.min(Number(input.max),Number(input.value||input.defaultValue)));
  };
  function reset(){
    contact=null;handStream?.reset();contactTracker?.reset();lastTouchDraw='';povVisibility.clear();
    el('touchLayer').hidden=true;el('contactStatus').textContent='';
    slides=slideTracker();el('slideStatus').textContent='';
    words.clear();tracks.clear();lastDraw=lastPreview=-Infinity;segmentView=null;segmentHistory=[];
    touchProbes=new Map();
    for(const k of keys)delete k.flash;
    if(zones)for(const z of zones.values())delete z.flash;
    view={objects:[],events:[]};display.textContent='';
    worker?.terminate();worker=null;lastSearch=lastProbe=lastEvidence=-Infinity;missing=null;
  }
  function clear(){
    reset();ring=null;keys=[];zones=null;frozenView=null;
    lastDirect=null;controls();
    status.textContent=active()?'等待定位游戏区域':'已关闭自动定位，使用手动模板';
  }
  function feedback(result){
    const sources=direct()?[]:keys.filter(k=>k.visible);
    if(result?.touchRegions)sources.push(...result.touchRegions);
    // An unkeyed cabinet template replaces only physical button regions.
    return sources.filter(k=>!templates.some(t=>isColor(t) && (t.key===k.key || (!k.touch && !t.key))));
  }
  function updateGeometry(e,keep=false){
    const rotation=setting('fieldRotation');
    const radius=el('fieldRadius').value?setting('fieldRadius')/100:e?.radius;
    const next=e?playfield.geometry(e,rotation,radius):[];
    const sensors=e?playfield.sensors(e,rotation):null;
    if(e?.pov){
      // Visibility is a region state, not a per-frame boolean. Require two
      // good frames to reveal a newly clipped key and tolerate two bad frames
      // before hiding an existing key; this prevents POV edge flicker.
      for(const key of next){
        let state=povVisibility.get(key.key);
        if(!state)state={visible:!!key.visible,good:0,bad:0};
        if(key.visible){
          state.good++;state.bad=0;
          if(!state.visible && state.good>=2)state.visible=true;
        }else{
          state.bad++;state.good=0;
          if(state.visible && state.bad>=3)state.visible=false;
        }
        key.visible=state.visible;
        povVisibility.set(key.key,state);
      }
    }else povVisibility.clear();
    if(keep){
      next.forEach((k,i)=>{if(k.visible && keys[i]?.visible)k.flash=keys[i].flash;});
      for(const [key,sensor] of sensors)sensor.flash=zones?.get(key)?.flash;
    }
    ring=e;keys=next;zones=sensors;
    if(e?.pov){
      const confidence=e.povConfidence==null?'--':Math.round(e.povConfidence*100)+'%';
      const message='第一人称跟踪 · 拟合'+confidence+' · '+keys.filter(k=>k.visible).length+'/8 键灯光可见 · 34 个触区';
      if(status.textContent!==message)status.textContent=message;
    }
    return radius;
  }
  function assign(e,image){
    reset();ring=e;owner=source;
    const rotation=setting('fieldRotation');
    if(e && image && !e.direct)e.radius=playfield.lampRadius(image,e,rotation,samplePatch,feedbackFractions);
    if(e && !e.grid)lastDirect=e.direct?e:null;
    controls();
    const radius=updateGeometry(e);
    if(e?.pov)return;
    if(e?.direct){
      const position=e.grid==='manual'?'内录范围已固定':e.grid==='estimated'?'内录区域估算中':'内录判定线已定位';
      status.textContent=position+' · 屏内判定和音符 · 34 个触区';
    }else status.textContent=e?'外拍判定环已定位 · 8 键 · 34 个触区 · '+feedback().length+' 个可见灯光区 · 半径 '+Math.round(radius*100)+'%':
      '等待判定线或音符，隐藏判定线可选择「内录」';
  }
  function hint(){
    const region=templates.find(t=>centerKinds.has(t.kind));
    if(!region)return;
    const mid=axis=>region.points.reduce((s,p)=>s+p[axis],0)/4;
    return {x:mid('x'),y:mid('y')};
  }
  function grid(image){
    if(bounds && mode()==='direct')return playfield.directGrid(image,null,bounds);
    if(lastDirect && lastDirect.width===image.width && lastDirect.height===image.height)
      return {...lastDirect,grid:'estimated'};
    return playfield.directGrid(image,hint());
  }
  // With no line, require a recognizable judgement or notes aligned to
  // distinct directions. A bare frame or a single colour isn't a playfield.
  function evidence(result,at){
    if(result.events.some(hit=>hit.score>=.94) || result.slides?.some(hit=>hit.score>=.94))return true;
    if(result.events.some(hit=>hit.score>=.92 && (hit.name==='FAST' || hit.name==='LATE') &&
      result.allowGold(hit.key)))return true;
    if(result.objects.some(o=>o.center))return true;
    const aligned=result.objects.filter(o=>!o.center && Math.abs(o.lateral)<.065);
    return new Set(aligned.map(o=>o.key)).size>=2 || aligned.some(o=>
      chart.title!=='示例谱面' && chart.notes.some(n=>n.key===o.key && n.type===o.type &&
        n.time>=at-.07 && n.time<=at+.5));
  }
  function inspectScreen(image,e,directions,sensors,at,tracker,lineVisible){
    const allowGold=chart.title==='示例谱面'?()=>false:breakWindow(chart.notes,at);
    const result=playfield.inspect(image,directions,samplePatch,allowGold);
    result.allowGold=allowGold;
    if(chart.title==='示例谱面' || !Number.isFinite(at))return result;
    playfield.inspectTouches(image,sensors,chart.notes,at,samplePatch,result);
    if(tracker){
      const read=tracker.scan(image,directions,chart.notes,at,el('slideHidden').checked,samplePatch,lineVisible,allowGold);
      result.slides=read.hints;
      result.slideEvents=read.events;
      result.endpoints=read.endpoints;
      // Don't count a SLIDE ribbon twice as a TAP word.
      result.events=result.events.filter(hit=>!read.ribbons.has(hit.key));
    }
    return result;
  }
  function hiddenField(image,at,time){
    if(camera())return null;
    const e=grid(image);
    if(mode()==='direct')return e;
    const rotation=setting('fieldRotation');
    const probe=inspectScreen(image,e,playfield.geometry(e,rotation),playfield.sensors(e,rotation),at,slideTracker(),false);
    if(evidence(probe,at))return e;
    // With no visible line or words, warm up the candidate touch patches
    // on the estimated grid. Require a local change over two frames at a
    // unique chart settlement before accepting that grid.
    if(!Number.isFinite(time))return null;
    let matched=false;
    for(const sensor of probe.touchRegions||[]){
      const previous=touchProbes.get(sensor.key);
      sensor.flash=previous && {...previous,base:previous.base.slice()};
      const hit=detectFeedback(sensor,samplePatch(image,sensor.points,32,12,sensor,2),time,false);
      if(hit && resolveObservation(chart.notes,at-(time-hit.time),sensor.key,hit.score,hit.grade).match){
        // Preserve the first frame for the normal second-frame confirmation.
        matched=true;
      }else touchProbes.set(sensor.key,sensor.flash);
    }
    return matched?e:null;
  }
  function describe(result){
    const labels=result.objects.map(o=>{
      const type=o.star?'SLIDE 星头':o.type;
      return (o.key?o.key+' 键 ':'')+(o.brk?'BREAK ':o.each?'双押 ':'')+type+(o.note?' #'+o.note.id:' 候选')+(o.enhanced?' · 暗部补检':'');
    });
    if(result.segments?.length)labels.push('SLIDE 箭头 '+result.segments.length+' 个 · 有方向 '+result.segments.filter(s=>s.oriented).length+' · 路径片段 '+(result.slideGraph?.paths.length||0)+' · 分支候选 '+(result.slideGraph?.branches.length||0));
    for(const p of result.endpoints||[])labels.push('SLIDE 终点 '+p.key+' 键 · '+(p.confirmed?'已识别':'谱面位置'));
    return [...new Set(result.events.map(t=>t.key+' 键 '+t.name).concat(labels))].join(' · ');
  }
  function previewField(image){
    if(!active())return;
    const at=typeof frozenAt==='undefined'?0:frozenAt-offset();
    const found=mode()==='direct' && bounds?grid(image):playfield.detect(image,mode()==='pov'?undefined:hint(),mode());
    assign(found || hiddenField(image,at),image);
    inspectStill(image);
  }
  function inspectStill(image){
    const at=typeof frozenAt==='undefined'?NaN:frozenAt-offset()-Number(el('displayLag').value)/1000;
    frozenView=ring?{ring,keys,zones,...inspectScreen(image,ring,keys,zones,at,slideTracker(),false)}:null;
    if(frozenView && ring){
      frozenView.segments=playfield.inspectSlideSegments(image,ring,samplePatch);
      frozenView.slideGraph=playfield.linkSlideSegments(frozenView.segments);
    }
    if(frozenView?.slides)showSlides(frozenView,frozenView.slides);
    display.textContent=frozenView?describe(frozenView):'';
    refreshRegions();
  }
  function showSlides(result,hints){
    result.slides=hints;
    if(!hints.length && performance.now()>slideExpiry)el('slideStatus').textContent='';
    if(hints.length)slideExpiry=performance.now()+600;
    if(hints.length)el('slideStatus').textContent=hints.map(h=>
      'SLIDE · '+h.key+' 键 · '+(h.blank?(h.brk?'空白，CP / MISS 待核对':'空白，等待核对失分'):
        [h.grade,h.timing,h.directionOnly?'等待分数':''].filter(Boolean).join(' '))).join('　');
  }
  function search(image,time){
    if(worker || time-lastSearch<(mode()==='pov' ? .18 : .8))return;
    lastSearch=time;
    const center=mode()==='pov'?undefined:hint();
    const finish=data=>{
      worker?.terminate();worker=null;
      if(data)assign(data,image);
      lastSearch=time;drawLiveRegions();
    };
    if(asyncSearch){
      try{
        const task=new Worker('field-worker.js');
        worker=task;
        task.onmessage=({data})=>{
          if(worker!==task)return;
          finish(data);
        };
        task.onerror=event=>{
          event.preventDefault();
          if(worker===task){task.terminate();worker=null;asyncSearch=false;}
        };
        task.postMessage({image,hint:center,mode:mode()});
        return;
      }catch{worker?.terminate();worker=null;asyncSearch=false;}
    }
    finish(playfield.detect(image,center,mode()));
  }
  // Only link outward motion to an upcoming note. A sprite is not evidence
  // of a successful judgement. Keep the chart unchanged on ambiguous tracks.
  function track(objects,time,chartTime,comparison,lag){
    const next=new Map(),used=new Set(),assigned=new Set();
    const incoming=chart.notes.filter(n=>(n.type==='TAP' || n.type==='HOLD') &&
      !n.judgement && n.time>=chartTime-.085 && n.time<=chartTime+.65);
    // Outermost first. Each detection may consume only one old track and
    // one chart note, even when several rings travel along the same ray.
    const lanes=[];
    for(const obj of objects){
      if(obj.center){
        const matches=chart.notes.filter(n=>!n.judgement && n.key===obj.key && n.type===obj.type &&
          n.time<=chartTime+.38 && n.time+(n.duration||0)>=chartTime-.16);
        if(matches.length===1 && !assigned.has(matches[0])){
          const target=matches[0],previous=tracks.get(obj.key)?.find(p=>p.target===target && p.center);
          if(previous && time>previous.time && time-previous.time<=.105){obj.note=target;assigned.add(target);}
          if(previous)used.add(previous);
          store({key:obj.key,target,time,center:true});
        }
        continue;
      }
      if(Math.abs(obj.lateral)<=.085 && (comparison || incoming.some(n=>n.key===obj.key && n.type===obj.type)))lanes.push(obj);
    }
    function store(item){
      if(!next.has(item.key))next.set(item.key,[]);
      next.get(item.key).push(item);
    }
    for(const obj of lanes.sort((a,b)=>(b.headRadial??b.radial)-(a.headRadial??a.radial))){
      const position=obj.headRadial??obj.radial;
      const item={...obj,time,position};
      store(item);
      let best=null,cost=Infinity;
      for(const prev of tracks.get(obj.key)||[]){
        const dt=time-prev.time;
        if(used.has(prev) || prev.type!==obj.type || dt<=0 || dt>.135 ||
           Math.abs(obj.lateral-prev.lateral)>.055 || !!obj.star!==!!prev.star)continue;
        const advance=position-(prev.position??prev.radial);
        const speed=advance/dt;
        if(speed<.35 || speed>12 || advance<.012)continue;
        const delta=Math.abs(advance-(prev.speed||0)*dt)+
          Math.abs(obj.lateral-prev.lateral);
        if(delta<cost){best=prev;cost=delta;}
      }
      if(!best)continue;
      used.add(best);
      const measured=(position-(best.position??best.radial))/(time-best.time);
      item.speed=best.speed ? .6*measured+.4*best.speed : measured;
      if(position<.43)continue;
      const remaining=(1-position)/item.speed;
      // Vote once per outward trajectory, before filtering by the active chart.
      item.voted=best.voted;
      if(comparison && item.voted!==comparison && position>=.65 && remaining>=-.05 && remaining<=.18){
        comparison.observe(obj,time-lag+remaining);
        item.voted=comparison;
      }
      const predicted=chartTime+remaining;
      const choices=incoming.filter(n=>n.key===obj.key && n.type===obj.type && !assigned.has(n) &&
        (!best.target || n===best.target) &&
        (!obj.star || n.star) && (!obj.brk || n.brk) &&
        (!obj.tap || !n.star && !!n.brk===obj.brk) &&
        Math.abs(n.time-predicted)<.085)
        .sort((a,b)=>Math.abs(a.time-predicted)-Math.abs(b.time-predicted));
      if(choices.length && (!choices[1] || Math.abs(choices[1].time-predicted)-Math.abs(choices[0].time-predicted)>.025)){
        item.target=obj.note=choices[0];assigned.add(obj.note);
      }
    }
    for(const lane of tracks.values())for(const prev of lane)
      if(!prev.center && !used.has(prev) && time>prev.time && time-prev.time<.135 && (prev.position??prev.radial)<.95)store(prev);
    tracks=next;
    return objects.filter(obj=>obj.note);
  }
  function scan(image,time,lag,preview=false){
    if(owner!==source || ring && (ring.width!==image.width || ring.height!==image.height)){
      clear();owner=source;
    }
    const at=time-offset()-lag;
    if(!ring && !camera() && (time-lastProbe>=.09 || chart.notes.some(n=>{
      const delta=Math.abs(n.time+(n.duration||0)-at);
      return n.type==='TOUCH' ? delta<=.44 : n.type==='TOUCH_HOLD' ? delta<=.26 : n.brk && delta<=.10;
    }))){
      const guess=hiddenField(image,at,time);
      if(guess){
        const probes=touchProbes;
        assign(guess,image);lastEvidence=time;
        for(const [key,flash] of probes)if(zones.has(key))zones.get(key).flash=flash;
      }
      lastProbe=time;
    }
    if(!ring){search(image,time);return {regions:[],hits:[]};}
    if(ring.grid==='estimated')search(image,time);
    const followed=ring.pov && playfield.followPov(image,ring,time);
    if(followed)updateGeometry(followed,true);
    const lineVisible=ring.pov?!!followed:!!followed || !ring.grid && playfield.visible(image,ring);
    const povHold=!!(ring.pov && !lineVisible && playfield.canHoldPov(ring,time,.24));
    if(povHold){
      const message='第一人称跟踪 · 短时遮挡保持 · 34 个触区';
      if(status.textContent!==message)status.textContent=message;
    }
    // In auto mode a camera shot can occasionally be classified as a direct
    // circular capture. Do not let that geometry label silently disable the
    // hand worker: only the explicit "direct" mode disables hand tracking.
    const guard=mode()!=='direct' && el('guardHands').checked;
    const contactRing=guard?{...ring,direct:false}:{...ring,direct:true};
    const pose=guard?handStream?.sample(image,contactRing,time,zones):null;
    contact=contactTracker?.update(image,contactRing,zones,time,pose,
      chart.title==='示例谱面'?[]:chart.notes,at,{enabled:el('chartContactAssist').checked,
        rotation:setting('fieldRotation'),visual:segmentView?.segments,visualTime:segmentView?.time,visualHistory:segmentHistory});
    const covered=contact?.covered || (()=>false);
    const blockedWords=new Set();
    for(const k of keys){
      k.endpointBlocked=covered(k.endpoint,.18);
      if(covered(k.word,.18))blockedWords.add(k.key);
    }
    let result;
    if(ring.direct && !lineVisible){
      result=inspectScreen(image,ring,keys,zones,at,slides,false);
      if(evidence(result,at))lastEvidence=time;
      if(!ring.grid && (mode()==='direct' || time===lastEvidence)){
        ring={...ring,grid:'estimated'};
        status.textContent='判定线不可见 · 沿用内录位置 · 34 个触区';
      }
    }
    if(lineVisible && !ring.direct)lastEvidence=time;
    // A hand can hide much of the judgement line for a few frames. Keep
    // sampling the locked camera geometry, but never infer a blank MISS.
    const bridge=!ring.direct && !ring.pov && time>=lastEvidence && time-lastEvidence<=.16;
    // Fixed side-camera footage often loses registration dots behind a hand.
    // Preserve the locked geometry only with recent hand evidence and a hard
    // timeout. Never submit automatic judgements from this extra hold window.
    const fixedHold=!ring.direct && !ring.pov && !lineVisible && !bridge &&
      time>=lastEvidence && time-lastEvidence<=.42 &&
      !!(contact?.diagnostics?.hands || contact?.types?.has('前臂遮挡'));
    if(fixedHold){
      segmentView=null;segmentHistory=[];
      status.textContent='外拍跟踪 · 遮挡保持 · 暂停自动成绩识别';
      words.clear();tracks.clear();slides=slideTracker();
      for(const k of keys)delete k.flash;
      for(const z of zones.values())delete z.flash;
      view={objects:[],events:[]};
      if(preview)showContacts(time,[]);
      return {regions:[],hits:[],slideEvents:[],objects:[],covered,occluded:true};
    }
    if(lineVisible && !ring.direct && !ring.pov && status.textContent.includes('遮挡保持'))
      status.textContent='外拍判定环已恢复 · 34 个触区';
    if(!lineVisible && !bridge && !povHold && !(ring.direct && (mode()==='direct' || time-lastEvidence<.45 || result.touchRegions?.length))){
      missing??=time;
      slides=slideTracker();
      words.clear();tracks.clear();
      contact=null;contactTracker?.reset();el('touchLayer').hidden=true;lastTouchDraw='';
      el('contactStatus').textContent='机位暂时不可见';
      for(const k of keys)delete k.flash;
      for(const z of zones.values())delete z.flash;
      if(time-missing>(ring.pov ? .24 : .25)){clear();drawLiveRegions();}
      return {regions:[],hits:[],covered,occluded:true};
    }
    missing=null;
    result??=povHold?{events:[],objects:[],slideEvents:[],touchRegions:[],allowGold:()=>false}:
      inspectScreen(image,ring,keys,zones,at,slides,lineVisible);
    for(const z of result.touchRegions||[])if(covered(z.points) || covered(z.word,.18))blockedWords.add(z.key);
    result.events=result.events.filter(hit=>!blockedWords.has(hit.key));
    // This full-disc pass is opt-in through the existing visual debug overlay,
    // throttled independently; never run during a geometry hold.
    if(!povHold && (lineVisible || (mode()==='direct' && !!ring.direct)) && (el('showLiveRegions').checked || el('chartContactAssist').checked && chart.title!=='示例谱面' && chart.notes.some(n=>n.type==='SLIDE' && !n.judgement && at>=n.time-.2 && at<=n.time+n.duration+.15))){
      if(!segmentView || time<segmentView.time || time-segmentView.time>=.066){
        const segments=playfield.inspectSlideSegments(image,ring,samplePatch)
          .filter(s=>!covered(s.area,.12));
        segmentView={time,segments};
        segmentHistory.push(segmentView);segmentHistory=segmentHistory.filter(s=>time-s.time<=.65 && s.time<=time).slice(-12);
      }
      // Reproject only for the overlay between samples. No new detections
      // or scoring events are created from cached artwork. Recheck occlusion.
      const project=p=>playfield.project(ring,p.x,p.y);
      result.segments=segmentView.segments.map(s=>({...s,center:project(s.local),area:s.localArea.map(project),
        tip:s.localTip?project(s.localTip):null,notch:s.localNotch?project(s.localNotch):null}))
        .filter(s=>!covered(s.area,.12));
      result.slideGraph=playfield.linkSlideSegments(result.segments);
    }else {segmentView=null;segmentHistory=[];}
    result.objects=result.objects.filter(o=>o.center?!blockedWords.has(o.key):!covered(keys[Number(o.key)-1].lane,.22));
    for(const [id,state] of words)if(blockedWords.has(state.key))words.delete(id);
    const hits=[],seen=new Set();
    const slideEvents=result.slideEvents||[];
    let due;
    const comparison=typeof chartCheck!=='undefined' && chartCheck.current();
    if(chart.title!=='示例谱面' || comparison){
      result.objects=track(result.objects,time,at,comparison,lag);
      if(comparison)chartCheck.update(time);
      due=new Set(chart.notes.filter(n=>n.type!=='SLIDE' &&
        Math.abs(n.time+(n.duration||0)-at)<=(n.type==='TOUCH' && at>=n.time ? .44 : .18)).map(n=>n.key));
      result.events=result.events.filter(hit=>due.has(hit.key) ||
        (hit.name==='FAST'||hit.name==='LATE') && result.allowGold(hit.key,'slide'));
    }
    if(result.slides)showSlides(result,result.slides);
    for(const hit of preview?[]:result.events){
      const timing=hit.name==='FAST'||hit.name==='LATE';
      if(templates.some(t=>(!t.key || t.key===hit.key) &&
        (timing?(t.kind==='FAST'||t.kind==='LATE'):
          gradeNames.includes(t.kind) && goldGrade(t.kind)===goldGrade(hit.name) &&
          (!goldGrade(t.kind) || result.allowGold(t.key)))))continue;
      const id=hit.key+hit.name;
      if(seen.has(id))continue;
      seen.add(id);
      let state=words.get(id);
      if(!state || time-state.last>.11 || time<state.last || state.sent && state.gap && time-state.onset>=.065){
        state={key:hit.key,kind:hit.name,onset:time,score:hit.score,
          // Only isolated BREAK direction words can substitute for a ribbon.
          excludeSlides:!(timing && result.allowGold(hit.key,'slide') && result.allowGold(hit.key))};
        words.set(id,state);
      }else if(!state.sent && time>state.last){
        state.sent=true;
        const possible=key=>resolveObservation(chart.notes,state.onset-offset()-lag,key,1,state.kind).choices
          .some(c=>!state.excludeSlides || c.note.type!=='SLIDE');
        if(possible(state.key)){
          // Adjacent keys can see the very same word. Compare the glyph
          // positions, not the suffix: A1, B1 and 1 are distinct targets.
          const sameZone=result.events.some(other=>other.name===hit.name && other.key!==hit.key &&
            (other.center || hit.center) && Math.hypot((other.position.x-hit.position.x)*ring.width,
              (other.position.y-hit.position.y)*ring.height)<.10*Math.min(ring.xx,ring.yy) && possible(other.key));
          if(!sameZone || !timing && !hit.center)hits.push({t:state,score:sameZone?0:Math.min(hit.score,state.score)});
        }
      }
      state.last=time;state.gap=false;
    }
    for(const [id,state] of words)if(!seen.has(id)){
      state.gap=true;
      // A dense camera passage can expose a glyph for just one frame.
      // Accept only a strong, keyed loss with an isolated chart match.
      if(!ring.direct && !state.sent && time>state.last && time-state.last<=.085 &&
         state.score>=.97 && ['GREAT','GOOD','MISS'].includes(state.kind)){
        const at=state.onset-offset()-lag;
        const {match,choices}=resolveObservation(chart.notes,at,state.key,state.score,state.kind);
        if(match && choices[0].delta<=.035 && match.type!=='SLIDE' &&
           ![...words.values()].some(s=>s!==state && s.key===state.key &&
             gradeNames.includes(s.kind) && Math.abs(s.onset-state.onset)<=.035)){
          hits.push({t:state,score:state.score});state.sent=true;
        }
      }
      if(time-state.last>.055)words.delete(id);
    }
    const regions=(povHold?[]:feedback(result)).filter(k=>{
      if(!covered(k.points,.16))return true;
      delete k.flash;
      return false;
    });
    if(preview)for(const k of regions)
      detectFeedback(k,samplePatch(image,k.points,32,12,k,k.touch?2:0),time,result.allowGold(k.key,'word'));
    view=result;
    for(const k of regions)if((!due || due.has(k.key)) && k.flash?.sent && k.flash.index>=0 && time-k.flash.last<.12 &&
      (k.flash.index!==0 || k.flash.allowGold && result.allowGold(k.key,'word')) &&
      !view.events.some(ev=>ev.key===k.key))view.events.push({key:k.key,center:k.touch?k.center:undefined,name:['CP/P','GREAT','GOOD'][k.flash.index]});
    if(preview)showContacts(time,regions);
    if(time-lastDraw>=.066){
      display.textContent=describe(view);lastDraw=time;
      if(el('showLiveRegions').checked)drawLiveRegions();
    }
    return {regions,hits,slideEvents,covered,objects:result.objects,endpoints:result.endpoints,
      touchRegions:result.touchRegions,occluded:!lineVisible && !ring.direct};
  }
  function previewLive(time){
    if(!active())return;
    const inspect=el('vision').open || el('showLiveRegions').checked || el('showTouches').checked ||
      (typeof chartCheck!=='undefined' && chartCheck.current());
    if(time>=lastPreview && time-lastPreview<(ring && inspect ? .030 : .5))return;
    if(time<lastPreview)reset();
    lastPreview=time;
    const image=frameImage();
    if(!inspect && ring && !ring.grid && owner===source && ring.width===image.width && ring.height===image.height &&
       playfield.visible(image,ring))return;
    scan(image,time,Number(el('displayLag').value)/1000,true);
  }
  function draw(ctx,scale,live){
    const state=live?{ring,keys,zones,...view}:frozenView;
    if(!active() || !state?.ring)return;
    const {width:w,height:h}=ctx.canvas;
    ctx.save();ctx.font='bold '+12*scale+'px sans-serif';ctx.textAlign='center';
    ctx.textBaseline='middle';ctx.lineWidth=1.6*scale;
    if(state.zones){
      ctx.save();ctx.lineWidth=scale;
      ctx.font='bold '+10*scale+'px sans-serif';
      for(const sensor of state.zones.values()){
        if(!sensor.polygon.length)continue;
        const active=state.touchRegions?.some(t=>t===sensor || (t.key==='C' && sensor.key.startsWith('C')));
        ctx.strokeStyle=active?'#ffcf48':'#63d4ff88';
        ctx.beginPath();
        sensor.polygon.forEach((p,i)=>i?ctx.lineTo(p.x*w,p.y*h):ctx.moveTo(p.x*w,p.y*h));
        ctx.closePath();ctx.stroke();
        ctx.fillStyle=active?'#ffcf48':'#baf4ff';
        ctx.fillText(sensor.key,sensor.center.x*w,sensor.center.y*h);
      }
      ctx.restore();
    }
    for(const k of state.keys){
      const x=w*k.center.x,y=h*k.center.y;
      if(k.visible && !templates.some(t=>isColor(t)&&(!t.key || t.key===k.key))){
        ctx.strokeStyle='#68ffac';ctx.beginPath();
        k.points.forEach((p,i)=>i?ctx.lineTo(p.x*w,p.y*h):ctx.moveTo(p.x*w,p.y*h));
        ctx.closePath();ctx.stroke();
      }
      ctx.fillStyle='#101b28';ctx.strokeStyle='#60eaff';
      if(state.ring.direct){
        ctx.strokeStyle='#101b28';ctx.lineWidth=3*scale;ctx.strokeText(k.key,x,y);
      }else{
        ctx.beginPath();ctx.arc(x,y,9*scale,0,2*Math.PI);ctx.fill();ctx.stroke();
      }
      ctx.fillStyle='#94f5ff';ctx.fillText(k.key,x,y);
      const label=state.events.filter(ev=>ev.key===k.key).map(ev=>ev.name).join(' ');
      if(label){
        const px=(k.word[0].x+k.word[2].x)*w/2,py=(k.word[0].y+k.word[2].y)*h/2;
        ctx.strokeStyle='black';ctx.strokeText(label,px,py);ctx.fillStyle='white';ctx.fillText(label,px,py);
      }
    }
    for(const hit of state.events)if(hit.center){
      ctx.strokeStyle='black';ctx.fillStyle='white';
      ctx.strokeText(hit.name,hit.center.x*w,hit.center.y*h);
      ctx.fillText(hit.name,hit.center.x*w,hit.center.y*h);
    }
    for(const point of state.endpoints||[]){
      const hit=state.slides.find(h=>h.key===point.key && !h.blank);
      const x=point.center.x*w,y=point.center.y*h;
      ctx.save();
      ctx.strokeStyle=point.confirmed?'#65ffcc':'#a2b8cf';
      if(!point.confirmed)ctx.setLineDash([3*scale,3*scale]);
      ctx.strokeRect(x-11*scale,y-11*scale,22*scale,22*scale);
      ctx.setLineDash([]);
      const label=hit?[hit.grade,hit.timing].filter(Boolean).join(' '):point.confirmed?'SLIDE':'SLIDE 谱面';
      ctx.lineWidth=3*scale;ctx.strokeStyle='#101b28';ctx.fillStyle='#fff';
      const ty=y+(y<30*scale?22:-20)*scale;
      ctx.strokeText(label,x,ty);ctx.fillText(label,x,ty);ctx.restore();
    }
    // Draw directed tip-to-notch links, never as confirmed SLIDE grades.
    for(const [links,branch] of [[state.slideGraph?.edges||[],false],[state.slideGraph?.branches||[],true]]){
      ctx.save();ctx.strokeStyle=branch?'#ffbd65':'#67e8b3';
      if(branch)ctx.setLineDash([3*scale,3*scale]);
      for(const edge of links){
        const a=state.segments[edge.from].tip,b=state.segments[edge.to].notch;
        ctx.beginPath();ctx.moveTo(a.x*w,a.y*h);ctx.lineTo(b.x*w,b.y*h);ctx.stroke();
      }
      ctx.restore();
    }
    for(const seg of state.segments||[]){
      const x=seg.center.x*w,y=seg.center.y*h;
      ctx.save();ctx.strokeStyle='#a8b7ff';ctx.setLineDash([2*scale,3*scale]);
      ctx.strokeRect(x-5*scale,y-5*scale,10*scale,10*scale);ctx.setLineDash([]);
      if(seg.oriented){
        const tip=seg.tip,notch=seg.notch;
        ctx.strokeStyle='#a8b7ff';ctx.beginPath();ctx.moveTo(notch.x*w,notch.y*h);ctx.lineTo(tip.x*w,tip.y*h);ctx.stroke();
        for(const [p,color] of [[tip,'#67e8b3'],[notch,'#ffbd65']]){
          ctx.fillStyle=color;ctx.beginPath();ctx.arc(p.x*w,p.y*h,2.5*scale,0,2*Math.PI);ctx.fill();
        }
      }
      ctx.restore();
    }
    for(const obj of state.objects){
      let p=obj.center;
      if(!p){
        const a=state.keys[Number(obj.key)-1].angle,c=Math.cos(a),s=Math.sin(a);
        p=playfield.project(state.ring,c*obj.radial-s*obj.lateral,s*obj.radial+c*obj.lateral);
      }
      ctx.strokeStyle=obj.note?'#65ffcc':'#ffcf48';
      ctx.strokeRect(p.x*w-9*scale,p.y*h-9*scale,18*scale,18*scale);
    }
    ctx.restore();
  }
  el('findField').onclick=()=>{
    if(!active()){el('autoField').checked=true;saveProfile();}
    if(frozenAnalysis && (video.readyState<2 || (video.paused && video.currentTime===frozenAt)))previewField(frozenAnalysis);
    else freezeRegion();
  };
  function relocate(){
    clear();resetEdges();
    if(active() && frozenAnalysis)previewField(frozenAnalysis);
    else refreshRegions();
  }
  el('autoField').onchange=relocate;
  el('fieldMode').onchange=()=>{
    if(mode()!=='direct')setBounds(null);
    el('autoField').checked=true;
    relocate();
  };
  el('setDirectBounds').onclick=()=>{
    if(!frozenAnalysis || points.length!==4){
      status.textContent='请先定格并框住整个判定圆所在的正方形';return;
    }
    const xs=points.map(p=>p.x),ys=points.map(p=>p.y);
    const l=Math.min(...xs),r=Math.max(...xs),t=Math.min(...ys),b=Math.max(...ys);
    if(Math.min((r-l)*frozenAnalysis.width,(b-t)*frozenAnalysis.height)<64){
      status.textContent='选区过小，请框住完整游戏区域';return;
    }
    el('fieldMode').value='direct';el('autoField').checked=true;
    setBounds([l,t,r,b]);points=[];editingRegion=null;
    relocate();saveProfile();
  };
  el('clearDirectBounds').onclick=()=>{setBounds(null);relocate();saveProfile();};
  for(const id of ['fieldRotation','fieldRadius'])el(id).onchange=()=>{
    if(id!=='fieldRadius' || el(id).value)el(id).value=setting(id);
    resetEdges();
    if(ring)assign(ring);
    if(frozenView && frozenAnalysis && frozenView.ring===ring)inspectStill(frozenAnalysis);
    else refreshRegions();
  };
  el('slideHidden').onchange=()=>{resetEdges();if(frozenAnalysis && ring)inspectStill(frozenAnalysis);};
  return {active,direct,setBounds,bounds:()=>bounds?.slice()??null,previewField,previewLive,scan,draw,drawTouches,showContacts,reset,clear,located:()=>!!ring,
    blankSlide:note=>!!slides?.blank(note)};
})();
