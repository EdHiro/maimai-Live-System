'use strict';
const visionState=el('visionState'), preview=el('sampleFrame');
const analysisCanvas=document.createElement('canvas');
const analysisContext=analysisCanvas.getContext('2d',{willReadFrequently:true});
const previewContext=preview.getContext('2d');
const catalog=new Map(), templates=[], captures=new Map();
let points=[], frozen=null, frozenAnalysis=null, editingRegion=null, enabled=false, ring=[], lastCapture=-Infinity, pendingCount=0;
let sessionChart=null,sessionSource=null,sessionOffset=0, calibrated=false;
let previousTime=-Infinity, activeSong='', replayTimer=0, lastScene=-Infinity;
const automatic=new Map();
const reviewed=new Set();
let autoPaused=false, autoState='', gradeQueue=[], directionQueue=[], unresolvedGrades=[];
let harvestSaved=0, lastHarvestSave=-Infinity;
const audioMode=()=>typeof musicSync!=='undefined' && musicSync.on;
const isColor=t=>t.kind==='反馈颜色';
const isTouchKey=key=>/^(?:C[12]?|[ABDE][1-8])$/.test(key);
const detectField=()=>typeof fieldMonitor!=='undefined' && fieldMonitor.active();
const useLamps=()=>typeof fieldMonitor==='undefined' || !fieldMonitor.direct();
const enabledColor=t=>isColor(t) && (isTouchKey(t.key) || useLamps());
const hasGrades=()=>detectField() || templates.some(t=>enabledColor(t)||centerKinds.has(t.kind)||
  gradeNames.includes(t.kind)||t.kind==='FAST'||t.kind==='LATE');
let watch=null;
let meter=null;
function autoRecognition(){
  return audioMode() && musicSync.locked && !autoPaused && hasGrades();
}
function updateAutoRecognition(){
  let state='';
  if(audioMode()){
    if(!musicSync.locked)state='等待曲目、难度与零点锁定';
    else if(autoPaused)state='自动判定已暂停';
    else state=autoRecognition()?'已同步，正在识别判定':'已同步，请添加该机位的判定模板';
  }
  if(state===autoState)return;
  autoState=state;resetEdges();
  el('arm').textContent=(audioMode()?autoRecognition():enabled)?'停止识别':'开始识别';
  if(state)say(state);
}
const say=text=>{visionState.textContent=text;};
const usesVisualAnchor=()=>templates.some(t=>t.kind==='开曲同步点' && t.title===chart.title) && !hasBeatLock();
const resultFields=['judgement','judgementTime','videoTime','timing','breakScore','loss','estimated','assumedCritical','slideShape','directionOnly'];
function rememberResult(note){
  if(automatic.has(note))return;
  const baseline={};
  for(const k of resultFields)if(Object.hasOwn(note,k))baseline[k]=note[k];
  automatic.set(note,baseline);
}
function clearAutomatic(){
  for(const [note,old] of automatic){
    for(const k of resultFields)delete note[k];
    Object.assign(note,old);
  }
  automatic.clear();reviewed.clear();refreshChart();
}
el('round').onclick=()=>{
  clearAutomatic();resetSession();calibrated=!usesVisualAnchor();
  say('新一局已就绪，请核对视频零点');
};
function resetEdges(){
  if(typeof fieldMonitor!=='undefined')fieldMonitor.reset();
  meterReader.reset();
  el('readerStatus').textContent='';
  gradeQueue=[];directionQueue=[];unresolvedGrades=[];watch=null;meter=null;
  el('centerReading').textContent='';el('centerEstimate').replaceChildren();el('estimateFeed').replaceChildren();
  for(const t of templates){t.frames=0;t.active=false;t.blank=0;delete t.flash;}
  lastScene=-Infinity;
}
function resetSession(){
  resetEdges(); captures.clear(); ring=[]; lastCapture=-Infinity; pendingCount=0;
  el('pendingEvents').replaceChildren();updatePendingCount(); previousTime=-Infinity; activeSong='';
  sessionChart=chart; sessionSource=source; sessionOffset=offset();
}
function disconnectCapture(){
  if(typeof fieldMonitor!=='undefined')fieldMonitor.clear();
  enabled=false; el('arm').textContent='开始识别';
  clearAutomatic();
  if(video.srcObject){
    for(const track of video.srcObject.getTracks()) track.stop();
    video.srcObject=null; video.muted=false;
  }
  frozen=frozenAnalysis=editingRegion=null; points=[]; preview.hidden=true; resetSession();
  resetCountSource();refreshRegions();
}
el('share').onclick=async()=>{
  try{
    const stream=await navigator.mediaDevices.getDisplayMedia({video:true,audio:true});
    disconnectCapture();
    if(source?.startsWith('blob:')) URL.revokeObjectURL(source);
    video.removeAttribute('src'); video.srcObject=stream; source='capture:'+stream.id;
    video.muted=true; video.hidden=false; el('empty').hidden=true; running=false;
    updateSourceChart();
    await video.play(); el('offset').value=0; resetSession();
    stream.getVideoTracks()[0].onended=()=>{
      if(video.srcObject!==stream) return;
      disconnectCapture(); source=''; video.hidden=true; el('empty').hidden=false;
      updateSourceChart();
      say('共享已结束');
    };
    say('直播采集中，请校准谱面零点');
  }catch(e){say('采集未启动：'+e.message);}
};
function frameImage(full=false,regionsOnly=false){
  const w=full?video.videoWidth:Math.min(video.videoWidth,960),h=Math.round(w*video.videoHeight/video.videoWidth);
  if(!w || !h) throw Error('等待可解码的视频帧');
  let left=0,top=0,right=w,bottom=h;
  if(regionsOnly){
    left=w;top=h;right=0;bottom=0;
    for(const t of templates){
      if(centerKinds.has(t.kind))continue;
      for(const p of t.points){
        left=Math.min(left,Math.floor(p.x*w));top=Math.min(top,Math.floor(p.y*h));
        right=Math.max(right,Math.ceil(p.x*w));bottom=Math.max(bottom,Math.ceil(p.y*h));
      }
    }
    if(right<=left || bottom<=top)return null;
  }
  const width=right-left,height=bottom-top;
  if(analysisCanvas.width!==width || analysisCanvas.height!==height){
    analysisCanvas.width=width;analysisCanvas.height=height;
  }
  // Clip to the union of configured regions without changing the registration
  // pixel grid. Full frame captures are only needed for calibration.
  analysisContext.drawImage(video,-left,-top,w,h);
  const image=analysisContext.getImageData(0,0,width,height);
  if(!regionsOnly)return image;
  return {data:image.data,width:w,height:h,stride:width,left,top};
}
el('saveSample').onclick=()=>{
  try{
    if(!frozen || points.length!==4) throw Error('先定格并选择四点');
    const pixels=samplePatch(frozenAnalysis||frozen,points);
    const luminance=[];
    for(let i=0;i<pixels.length;i+=3)luminance.push(.299*pixels[i]+.587*pixels[i+1]+.114*pixels[i+2]);
    const mean=luminance.reduce((a,b)=>a+b,0)/luminance.length;
    const kind=el('sampleKind').value;
    if(editingRegion && editingRegion.kind!==kind)throw Error('编辑时不能改变标注类型，请先新建选区');
    if(centerKinds.has(kind)){
      const label=el('centerValue').value.trim();
      const fresh=label?trainCenter(frozen,points,label,centerKinds.get(kind)):[];
      const index=templates.findIndex(t=>centerKinds.has(t.kind)),old=templates[index];
      const glyphs=[...(old?.kind===kind?old.glyphs:[]),...fresh].slice(-240);
      const region={kind,key:'',points:points.slice(),pixels,glyphs};
      // Orientation is only meaningful for the exact box it was trained on.
      const sameBox=old?.kind===kind && old.points.length===points.length &&
        old.points.every((p,i)=>Math.abs(p.x-points[i].x)<1e-9 && Math.abs(p.y-points[i].y)<1e-9);
      const shift=fresh.shift ?? (sameBox?old.shift:undefined);
      if(Number.isInteger(shift))region.shift=shift;
      if(index<0)templates.push(region);else templates[index]=region;
      const result=readCenter(frozen,region);
      editingRegion=null;resetEdges();saveProfile();
      el('centerValue').value='';
      say('已保存 '+kind+(result==null?' · 本帧未读清，播放后将继续自动识别':' · '+(label?'校正':'自动识别')+' '+(centerKinds.get(kind)==='dx'?result:(result/10000).toFixed(4)+'%')));
      return;
    }
    if(kind!=='反馈颜色' && luminance.reduce((sum,v)=>sum+(v-mean)**2,0)/luminance.length<144)throw Error('选区内需要清晰的文字或图案');
    const key=el('sampleKey').value.trim().toUpperCase();
    if(key && !/^(?:[1-8]|C[12]?|[ABDE][1-8])$/.test(key))throw Error('键位格式无效');
    if(kind==='反馈颜色' && !useLamps() && !isTouchKey(key))
      throw Error('内录反馈颜色需要指定内屏触区，例如 A1、B2、C、C1、C2、D3 或 E4');
    if(kind==='反馈颜色' && key && templates.some(t=>t!==editingRegion&&isColor(t)&&t.key===key))
      throw Error('此键位已有反馈颜色区域，请先移除旧区域再重新框选');
    if(kind==='曲名与难度'){
      if(!chart.notes.length || chart.title==='示例谱面')throw Error('请先载入对应曲目与难度');
      catalog.set(chart.title,{chart:structuredClone(chart),song,selectedLevel});
    }
    const item={kind,key,points:points.slice(),pixels,title:chart.title,anchor:Number(el('anchorTime').value)};
    if(editingRegion)templates[templates.indexOf(editingRegion)]=item;
    else templates.push(item);
    editingRegion=null;
    resetEdges();saveProfile();say('已添加 '+kind+' 模板');
  }catch(e){say(e.message);}
};
el('clearSamples').onclick=()=>{
  if(templates.length && !confirm('清除当前所有模板和本地保存的机位配置？'))return;
  templates.length=0;catalog.clear();el('displayLag').value=0;el('centerLag').value=0;
  el('fieldRotation').value=0;el('fieldRadius').value='';el('autoField').checked=true;
  el('slideHidden').checked=false;
  el('fieldMode').value='auto';fieldMonitor.setBounds(null);
  fieldMonitor.clear();
  resetEdges();saveProfile();say('已清除模板');
};
el('arm').onclick=()=>{
  if(audioMode()){
    if(!hasGrades()){say('请先添加判定文字、反馈颜色或中央分数模板');return;}
    autoPaused=autoRecognition();
    updateAutoRecognition();return;
  }
  if(!enabled && (!source || !chart.notes.length || !hasGrades() || chart.title==='示例谱面')){
    say('需要视频源、真实谱面和至少一个判定模板');return;
  }
  enabled=!enabled;resetEdges();sessionChart=chart;sessionSource=source;sessionOffset=offset();
  calibrated=!usesVisualAnchor();
  el('arm').textContent=enabled?'停止识别':'开始识别';
  say(enabled?(calibrated?'使用操作台谱面零点识别':'等待开曲同步点'):'识别已停止');
};
function keepFrames(time){
  if(!video.srcObject || time-lastCapture<.125)return;
  lastCapture=time;
  const image=document.createElement('canvas');image.width=320;image.height=Math.round(320*video.videoHeight/video.videoWidth);
  image.getContext('2d').drawImage(video,0,0,image.width,image.height);
  const f={time,image};ring.push(f);
  while(ring.length && ring[0].time<time-3)ring.shift();
  for(const capture of captures.values())if(time<=capture.until)capture.frames.push(f);
}
function commit(note,obs,deferRefresh=false){
  if(!note.brk && ordinaryRate[obs.grade]===1)return;
  if(obs.estimated && reviewed.has(note))return;
  if(note.judgement && !note.assumedCritical && !note.directionOnly && !(obs.estimated && automatic.has(note)))return;
  rememberResult(note);
  if(note.assumedCritical || note.directionOnly)for(const field of resultFields)delete note[field];
  Object.assign(note,{judgement:obs.grade,judgementTime:obs.chartTime,videoTime:obs.time,timing:obs.timing});
  if(obs.shape && note.type==='SLIDE')note.slideShape=obs.shape;
  if(obs.estimated){note.estimated=true;note.breakScore=obs.breakScore;}
  if(obs.assumedCritical)note.assumedCritical=true;
  if(obs.directionOnly)note.directionOnly=true;
  if(video.srcObject && isLoss(note)){
    captures.set(note.id,{until:obs.time+2,frames:ring.filter(f=>f.time>=obs.time-2)});
    if(captures.size>20)captures.delete(captures.keys().next().value);
  }
  if(!deferRefresh)refreshChart();
  if(isLoss(note))say((obs.directionOnly?'方向估算 ':obs.estimated?'达成率估算 ':'已确认 ')+note.id+' · '+obs.grade+(obs.timing?' '+obs.timing:''));
}
function updatePendingCount(){
  pendingCount=el('pendingEvents').children.length;
  el('reviewCount').textContent=pendingCount?'· '+pendingCount+' 条待复核':'';
}
function pending(obs,choices){
  const owner=chart;
  const row=document.createElement('div');
  function dismiss(){
    unresolvedGrades=unresolvedGrades.filter(item=>item.obs!==obs);
    row.remove();updatePendingCount();say('待复核 '+pendingCount+' 条');
  }
  if(!obs.absent && !obs.ambiguous && obs.score>=.92 && choices.length &&
     ['GREAT','GOOD','MISS'].includes(obs.grade)){
    unresolvedGrades.push({obs,choices,dismiss,owner});
  }
  row.append(stamp(obs.time)+' · '+(obs.absent?'无反馈，疑似 MISS':obs.grade+(obs.timing?' · '+obs.timing:'')+' · '+Math.round(obs.score*100)+'%')+' ');
  for(const {note} of choices.slice(0,4)){
    if(note.judgement && !note.assumedCritical)continue;
    const b=document.createElement('button');b.textContent=[note.id,note.type,note.key].filter(Boolean).join(' ');
    if(obs.absent)b.textContent='确认 MISS · '+b.textContent;
    b.onclick=()=>{
      if(owner!==chart || note.judgement && !note.assumedCritical){b.disabled=true;return;}
      reviewed.add(note);
      commit(note,obs);dismiss();
    };row.append(b);
  }
  const drop=document.createElement('button');drop.textContent='忽略';drop.onclick=dismiss;row.append(drop);
  const list=el('pendingEvents');list.prepend(row);if(list.children.length>80)list.lastChild.remove();
  updatePendingCount();say('待复核 '+pendingCount+' 条');
}
function selectSong(title){
  const entry=catalog.get(title);if(!entry)return;
  if(chart.title!==title || activeSong && activeSong!==title){
    chart=structuredClone(entry.chart);
    for(const n of chart.notes)for(const k of resultFields)delete n[k];
    song=entry.song;selectedLevel=entry.selectedLevel;difficultyCharts=new Map([[selectedLevel,chart]]);
    el('level').replaceChildren(...(song?.levels || []).map(i=>new Option(song.label(i),i)));
    el('level').hidden=!song || song.levels.length<2;if(song)el('level').value=selectedLevel;
    resetSession();refreshChart();calibrated=!usesVisualAnchor();
  }
  activeSong=title;
}
// Prefer explicit lettering for the same flash. Keep different keys independent.
function queueVerdict(obs){
  // Ignore gold before direction pairing. A nearby BREAK still needs the
  // full candidate set so an ordinary chord member cannot donate its grade.
  if(ordinaryRate[obs.grade]===1){
    const possible=obs.target?obs.target.brk:breakWindow(chart.notes,obs.chartTime-obs.lag)(
      obs.key,obs.excludeSlides?'word':'all');
    if(!possible){
      // A reliable gold flash can still establish that a feedback region
      // works, so a later silent MISS can be flagged for review.
      if(obs.color && obs.key && watch && resolveObservation(chart.notes,obs.chartTime-obs.lag,obs.key,obs.score).match)
        watch.proven.add(obs.key);
      return;
    }
  }
  const same=gradeQueue.find(g=>g.target===obs.target && g.color!==obs.color && g.key===obs.key && Math.abs(g.time-obs.time)<=.075);
  if(!same){gradeQueue.push(obs);return;}
  const color=obs.color?obs:same,word=obs.color?same:obs;
  const agrees=color.grade===word.grade || (color.grade==='CP/P' && ['PERFECT','CRITICAL PERFECT'].includes(word.grade));
  const ambiguous=!agrees || same.ambiguous || obs.ambiguous;
  Object.assign(same,word,{ambiguous});
}
// Keep direction-only evidence available to the meter. Without a readable
// score the least loss compatible with a BREAK FAST/LATE is a provisional P.
function inferBreakDirections(time,wait){
  const center=templates.some(t=>centerKinds.has(t.kind));
  for(const d of directionQueue){
    if(d.used || d.ambiguous || d.inferred || d.score==null || d.score<.92)continue;
    if(wait && time-d.detected<(center ? .48 : .16))continue;
    const at=d.time-offset()-d.lag;
    const note=d.target || d.bound;
    // A BREAK SLIDE has no PERFECT tier. A ring only gives the direction.
    if(!note?.brk || note.type==='SLIDE' || note.ex || Math.abs(note.time+(note.duration||0)-at)>.085 || reviewed.has(note) ||
       note.judgement || meter?.scoreCandidates?.has(note))continue;
    const near=g=>(g.target || g.bound)?(g.target || g.bound)===note:!(g.excludeSlides && note.type==='SLIDE') &&
      (!g.key || g.key===note.key) && Math.abs(g.time-d.time)<=.09;
    if(gradeQueue.some(near) || directionQueue.some(other=>other!==d && near(other)))continue;
    const settled=note.time+(note.duration||0)+(meter?.shift??0);
    if(meter?.direction==='loss' && meter.anchor?.since<=settled-.055 && meter.anchor.last>=settled+.15)continue;
    d.inferred=true;
    commit(note,{grade:'PERFECT',estimated:true,directionOnly:true,timing:d.timing,
      chartTime:d.time-offset(),time:d.time});
  }
}
// Pair distinct onsets, never borrowing a direction from a neighbouring chord.
function flushGrades(time,wait){
  unresolvedGrades=unresolvedGrades.filter(item=>time-item.obs.time<=1);
  // Bind isolated direction words independently of the presence of a
  // grade. Adjacent same-key notes can both fall inside the pairing window.
  for(const d of directionQueue){
    if(d.target || d.bound!==undefined || d.score==null)continue;
    const pool=d.excludeSlides?chart.notes.filter(n=>n.type!=='SLIDE'):chart.notes;
    d.bound=resolveObservation(pool,d.time-offset()-d.lag,d.key,d.score,d.timing).match;
  }
  function compatible(g,d){
    if(g.timing || g.grade==='CRITICAL PERFECT' || Math.abs(g.time-d.time)>.075 ||
       (d.target && d.target!==g.target) || (d.excludeSlides && g.target?.type==='SLIDE') ||
       (g.key && d.key && g.key!==d.key))return false;
    if(!d.bound || !g.key)return true;
    if(g.target)return g.target===d.bound;
    const pool=g.excludeSlides?chart.notes.filter(n=>n.type!=='SLIDE'):chart.notes;
    return resolveObservation(pool,g.chartTime-g.lag,g.key,1,g.grade).match===d.bound;
  }
  for(const d of directionQueue){
    const compatibleGrades=gradeQueue.filter(g=>compatible(g,d));
    if(compatibleGrades.length>1)d.ambiguous=true;
  }
  for(const obs of gradeQueue.filter(g=>time-g.detected>=wait)){
    const candidates=directionQueue.filter(d=>compatible(obs,d));
    if(candidates.length===1 && !candidates[0].used && !candidates[0].ambiguous){
      obs.timing=candidates[0].timing;candidates[0].used=true;
      // A direction alone cannot turn unkeyed lettering into a confirmed hit.
      // Use its key when checking the complete score equation below.
      if(!obs.key && candidates[0].key)obs.directionKey=candidates[0].key;
      if(obs.grade==='CP/P')obs.grade='PERFECT';
    }
    const pool=obs.target?[obs.target]:obs.excludeSlides?chart.notes.filter(n=>n.type!=='SLIDE'):chart.notes;
    const resolved=resolveObservation(pool,obs.chartTime-obs.lag,obs.key,obs.ambiguous?0:obs.score,obs.grade);
    if(resolved.match?.type==='TOUCH' && obs.timing==='FAST')delete obs.timing;
    // The tracker already verified direction, time and unique endpoint.
    if(obs.target?.type==='SLIDE' && !obs.ambiguous && obs.score>=.92 &&
       (obs.endpoint || resolved.choices[0]?.note===obs.target) && !reviewed.has(obs.target)){
      commit(obs.target,obs);
    }else if(resolved.match){
      commit(resolved.match,obs);
      if(obs.color && obs.key && watch)watch.proven.add(obs.key);
    }
    else if(ordinaryRate[obs.grade]===1){
      const breaks=resolved.choices.filter(c=>c.note.brk && (!c.note.judgement || c.note.assumedCritical));
      if(breaks.length)pending(obs,breaks);
    }else if(!resolved.choices.length || resolved.choices.some(c=>!c.note.judgement || c.note.assumedCritical))pending(obs,resolved.choices);
  }
  gradeQueue=gradeQueue.filter(g=>time-g.detected<wait);
  inferBreakDirections(time,wait);
  // A merged score change can arrive 380 ms after the first direction,
  // followed by the wait for visual evidence. Pairing still requires ±75 ms.
  directionQueue=directionQueue.filter(d=>time-d.detected<1);
}
// The on-screen feedback colour lingers for about half a second. When a note
// for that key lands, a colour that is still visible is that note's judgement,
// even when the colour index has not changed since the previous note (same
// grade back to back) and no fresh flash was emitted.
function settleColorNotes(time,regions,lag){
  // With direction templates configured, wait for their ±75 ms pairing window
  // so a lingering colour still carries FAST/LATE.
  const directions=templates.some(t=>t.kind==='FAST'||t.kind==='LATE');
  for(const region of regions){
    const state=region.flash;
    if(!region.key || !state || state.index<0 || !state.sent)continue;
    const grade=['CP/P','GREAT','GOOD'][state.index];
    for(const note of chart.notes){
      if(note.key!==region.key || note.judgement && !note.assumedCritical || !note.brk && grade==='CP/P')continue;
      if(note.type==='SLIDE')continue;
      const end=note.time+(note.duration||0);
      const at=end+offset()+lag;
      if(time<at || time-at>.5 || state.onset>at+.045 || at-state.onset>.5 || directions && time-at<.12)continue;
      const obs={grade,time:at,chartTime:end,key:region.key,score:state.score,color:true};
      const dir=directionQueue.find(d=>!d.used && !d.ambiguous && (!d.target || d.target===note) &&
        (!d.key || d.key===region.key) && Math.abs(d.time-at)<=.075);
      if(dir){
        obs.timing=dir.timing;dir.used=true;
        if(obs.grade==='CP/P')obs.grade='PERFECT';
      }
      commit(note,obs);
      if(watch)watch.proven.add(region.key);
    }
  }
}
// Missing feedback is only a review prompt. Require continuous coverage of
// the entire judgement window and a previously verified region on that key.
function watchSilence(time,regions,lag){
  if(!regions.length){watch=null;return;}
  const keys=new Set(regions.map(t=>t.key).filter(Boolean));
  if(!watch || watch.lag!==lag || time-watch.last>.105 || time<watch.last){
    const ends=chart.notes.map(note=>({
      note,at:note.time+(note.duration||0)+offset()+lag
    })).filter(c=>c.at>=time+.15).sort((a,b)=>a.at-b.at);
    watch={ends,index:0,proven:new Set(),since:new Map(),lag,last:time};
  }
  for(const key of watch.since.keys())if(!keys.has(key))watch.since.delete(key);
  for(const key of keys)if(!watch.since.has(key))watch.since.set(key,time);
  watch.last=time;
  while(watch.index<watch.ends.length && watch.ends[watch.index].at<=time-.34){
    const {note,at}=watch.ends[watch.index++];
    if(note.type==='SLIDE')continue;
    if(note.judgement || !watch.proven.has(note.key) || !(watch.since.get(note.key)<=at-.15))continue;
    if(regions.some(t=>t.key===note.key && t.flash?.activity>=at-.15))continue;
    const near=g=>(!g.key || g.key===note.key) && Math.abs(g.time-at)<=.15;
    if(gradeQueue.some(near) || directionQueue.some(near))continue;
    pending({grade:'MISS',absent:true,time:at,chartTime:at-offset()},[{note}]);
  }
}
// Read the small central digits at source resolution, independently of HUD scaling.
const digitCanvas=document.createElement('canvas');
const digitContext=digitCanvas.getContext('2d',{willReadFrequently:true});
const meterReader=new MeterReader((time,region,value)=>{
  if(sessionChart!==chart || sessionSource!==source || sessionOffset!==offset() || !templates.includes(region) ||
     video.seeking || (audioMode()?!autoRecognition():!enabled))return;
  processMeter(time,region,value);
  const harvested=region.glyphs?.harvested;
  if(harvested && harvested!==harvestSaved && time-lastHarvestSave>15){
    harvestSaved=harvested;lastHarvestSave=time;saveProfile();
  }
},message=>{el('readerStatus').textContent=message;});
function readVideoMeter(region,time){
  // Each observation must correspond to a distinct decoded frame.
  if(region===meterReader.region && time>=meterReader.last && time-meterReader.last<.015)return;
  const w=video.videoWidth,h=video.videoHeight;
  const xs=region.points.map(p=>p.x*w),ys=region.points.map(p=>p.y*h);
  const x=Math.floor(Math.min(...xs)),y=Math.floor(Math.min(...ys));
  const width=Math.ceil(Math.max(...xs))-x,height=Math.ceil(Math.max(...ys))-y;
  if(digitCanvas.width!==width || digitCanvas.height!==height){
    digitCanvas.width=width;digitCanvas.height=height;
  }
  digitContext.drawImage(video,x,y,width,height,0,0,width,height);
  const local=region.points.map(p=>({x:(p.x*w-x)/width,y:(p.y*h-y)/height}));
  meterReader.submit(time,region,local,digitContext.getImageData(0,0,width,height));
}
function obscureMeter(region,time){
  // Drop any in-flight result and its training samples. Do not teach the
  // digit reader a glove pattern, or let late results rewind the anchor.
  if(meterReader.region)meterReader.reset();
  processMeter(time,region,null);
}
// Achievement-rate readings yield grades through the delta solver. Surface
// them as colour-coded chips plus a short history: a single replaced line hid
// which notes were inferred and why a change was rejected.
const estimateModes={loss:'倒扣',earned:'累加',dx:'DX'};
const gradeColor=grade=>typeof grades==='object' && grades[grade] ? grades[grade] : '#d8c9a3';
function estimateChip(text,color,title,note){
  const chip=document.createElement(note?'button':'span');
  chip.className='est-chip';
  chip.style.color=color;chip.style.borderColor=color;
  chip.textContent=text;
  if(title)chip.title=title;
  if(note)chip.onclick=()=>focusReviewNote(note);
  return chip;
}
function estimateChips(step,head,tone,items){
  const delta=step.mode==='dx'?'DX +'+step.delta:(step.mode==='loss'?'−':'+')+(step.delta/10000).toFixed(4)+'%';
  return [estimateChip(head,'#bcae86'),estimateChip('Δ'+delta,tone||'#8f866f'),
    ...items.map(item=>estimateChip(item.text,item.color||gradeColor(item.grade),item.title,item.note))];
}
const estimateHistory=[];
function estimateReport(step,head,tone,items,at){
  el('centerEstimate').replaceChildren(...estimateChips(step,head,tone,items));
  const feed=el('estimateFeed');
  if(!feed)return;
  const row=document.createElement('div');
  row.className='est-row';
  const time=document.createElement('span');
  time.className='est-time';
  time.textContent=typeof stamp==='function'?stamp(at):at.toFixed(1)+'s';
  row.append(time,...estimateChips(step,head,tone,items));
  feed.prepend(row);
  estimateHistory.push(row);
  while(estimateHistory.length>5)estimateHistory.shift().remove?.();
}
function scoreNoteLabel(note){
  const end=note.time+(note.duration||0);
  const key=note.startKey?note.startKey+'→'+note.key:note.key;
  return [note.brk?'BREAK':'',note.slideHead?'SLIDE 头':note.type,key?'键 '+key:'',
    end.toFixed(3)+'s',note.id].filter(Boolean).join(' · ');
}
function defaultBreak(state,note,at){
  if(!note.brk || note.judgement || reviewed.has(note))return false;
  commit(note,{grade:'CRITICAL PERFECT',breakScore:2600,
    estimated:true,assumedCritical:true,time:at,chartTime:at-state.shift},true);
  return true;
}
function matchScoreWindow(state,step){
  const distance=t=>Math.max(0,step.from-t,t-step.to);
  // Only move the loss window for a specific, visually identified endpoint.
  // Widening it for all slides would steal drops from nearby TAPs.
  const visual=new Map();
  if(step.mode==='loss' && step.delta>0){
    for(const d of directionQueue)if(d.target?.type==='SLIDE' && !d.used && !d.ambiguous)
      visual.set(d.target,d.time-state.directionLag+state.lag);
  }
  const wide=[];
  for(const e of state.ends){
    const {note}=e;
    if(state.assigned.has(note))continue;
    let at=e.at;
    if(step.mode==='loss' && step.delta>0 && (note.type==='SLIDE' || note.type==='TOUCH')){
      if(note.judgement && !note.estimated && Number.isFinite(note.videoTime))
        at=note.videoTime-state.directionLag+state.lag;
      else if(visual.has(note))at=visual.get(note);
    }
    if(distance(at)<=.120001)wide.push(at===e.at?e:{note,at});
  }
  wide.sort((a,b)=>a.at-b.at);
  // An observed loss can be early/late relative to the chart. Compare the
  // actual flash with the score change using the two separate display lags.
  const observed=new Set(wide.filter(({note})=>step.mode==='loss' && step.delta>0 &&
    note.judgement && !note.estimated && isLoss(note) && Number.isFinite(note.videoTime) &&
    distance(note.videoTime-state.directionLag+state.lag)<=.045));
  const nearby=wide.filter(e=>observed.has(e) || distance(e.at)<=.055001);
  const hints=step.mode==='loss' && step.delta>0?unresolvedGrades.filter(({obs,choices,owner})=>
    owner===chart && distance(obs.time-obs.lag+state.lag)<=.06 &&
    choices.some(c=>c.delta<=.085 && wide.some(e=>e.note===c.note))):[];
  const near=(d,e)=>(d.target || d.bound)?(d.target || d.bound)===e.note:!(d.excludeSlides && e.note.type==='SLIDE') &&
    (!d.key||d.key===e.note.key) && Math.abs(d.time-(e.at-state.lag+state.directionLag))<=.075;
  function attempt(group,reason){
    if(!group.length || group.length>12)return {group,options:[],reason};
    const multi=group.at(-1).at-group[0].at>.008;
    const optional=group.map(e=>multi && !observed.has(e) && distance(e.at)>.008);
    const directions=group.map(e=>{
      if(e.note.judgement && !e.note.assumedCritical && !e.note.directionOnly)return null;
      const dirs=directionQueue.filter(d=>!d.used && !d.ambiguous && near(d,e) &&
        wide.filter(candidate=>near(d,candidate)).length===1);
      return dirs.length===1?dirs[0]:null;
    });
    // Do not delete provisional CPs while testing a different time window.
    const inputs=group.map(({note},i)=>{
      const n=note.assumedCritical || note.directionOnly?{...note,judgement:undefined,breakScore:undefined}:note;
      if(directions[i])return {...n,timing:directions[i].timing,slideRing:!!directions[i].target};
      if(!n.judgement && n.type==='SLIDE' && detectField() && fieldMonitor.blankSlide(note))
        return {...n,slideBlank:true};
      return n;
    });
    const observations=hints.map(hint=>({...hint,grade:hint.obs.grade,
      indices:group.flatMap(({note},i)=>
        (!hint.obs.directionKey || hint.obs.directionKey===note.key) &&
        hint.choices.some(c=>c.note===note && c.delta<=.085)?[i]:[])}));
    const result=state.solve.analyze(inputs,step.delta,step.mode,optional,observations);
    return {group,reason,multi,directions,observations,observed,...result};
  }
  if(!step.delta || step.mode!=='loss')return attempt(nearby.length || !step.delta?nearby:wide,nearby.length?'':'扩展窗口');
  // Treat an OCR jump as an interval. Two keys in that interval are tied,
  // even if one is closer to its midpoint. Only prefer a clearly isolated
  // settlement when the score also agrees with it.
  const inner=nearby.filter(e=>distance(e.at)<=.008);
  const outer=nearby.filter(e=>distance(e.at)>.008);
  if(inner.length && outer.length && outer.every(e=>distance(e.at)>=.045 &&
     (!e.note.judgement || e.note.assumedCritical) && !directionQueue.some(d=>!d.used && near(d,e)))){
    const exact=attempt(inner,'结算时间匹配');
    if(exact.options.length)return exact;
  }
  const standard=attempt(nearby,'');
  if(standard.options.length || wide.length===nearby.length || wide.length>12 && nearby.length)return standard;
  const extended=attempt(wide,'扩展窗口');
  return extended.options.length || !nearby.length?extended:standard;
}
function applyStep(state,step){
  state.assigned??=new WeakSet();
  const {group,multi,directions,observations,observed,options,losses,reason}=matchScoreWindow(state,step);
  if(step.delta>0){
    let cleared=false;
    state.scoreCandidates??=new WeakSet();
    for(const [i,{note}] of group.entries()){
      if(options[i] && !options[i].some(x=>isLoss({brk:note.brk,judgement:x.grade})))continue;
      // Even an early or ambiguous drop rules out a flat-window default.
      state.scoreCandidates.add(note);
      if(!options.length || !note.assumedCritical)continue;
      for(const field of resultFields)delete note[field];
      cleared=true;
    }
    if(cleared)refreshChart();
  }
  const at=group.length?group[0].at:step.to;
  if(!group.length){
    estimateReport(step,'达成率估算 · 无音符','#ffb122',[{text:'变化附近没有可分配的音符',color:'#ffb122'}],at);
    return;
  }
  if(group.length>12){
    estimateReport(step,'达成率估算 · 密集段','#ffb122',[{text:'超过 12 个候选，保留原判定',color:'#ffb122'}],at);
    return;
  }
  const results=state.solve.consensus(options);
  if(!results.length){
    const message=observations.length?'掉分与画面判定无法同时匹配，保留复核':'变化与候选分值不符，保留原判定';
    estimateReport(step,'达成率估算 · 不匹配','#ff6b70',[{text:message,color:'#ff6b70'}],at);
    return;
  }
  if(!state.direction)state.direction=step.mode;
  const changes=[],uncertain=[],verified=[];
  const paired=new Map();
  for(const hint of observations){
    const possible=hint.indices.filter(i=>options[i].some(x=>x.grade===hint.grade));
    if(possible.length===1 && results[possible[0]]?.grade===hint.grade)paired.set(possible[0],hint);
  }
  results.forEach((result,i)=>{
    const {note,at}=group[i];
    if(!result){
      const alternatives=[...new Set(options[i].filter(x=>x.grade && (note.brk || ordinaryRate[x.grade]<1) &&
        (step.mode!=='loss'||x.units>0)).map(x=>[x.grade,x.tier,
          step.mode==='loss'?'−'+(x.units/10000).toFixed(4)+'%':''].filter(Boolean).join(' ')))];
      const gap=Math.round(Math.max(0,step.from-at,at-step.to)*1000);
      if(alternatives.length)uncertain.push({text:scoreNoteLabel(note)+' · 可能 '+alternatives.join(' / '),
        note,title:(gap?'距跳分区间 '+gap+' ms':'在跳分区间内')+' · 点击复核此音符',color:'#ffb122'});
      return;
    }
    if(!note.brk && ordinaryRate[result.grade]===1){
      if(directions[i])directions[i].used=true;
      if(step.mode!=='loss')state.assigned.add(note);
      return;
    }
    if(!step.delta && !directions[i]?.target && !(note.brk && note.judgement==='CP/P' && automatic.has(note)))return;
    if(step.delta>0 && note.judgement && !note.assumedCritical)state.assigned.add(note);
    if(reviewed.has(note) || note.judgement && !note.directionOnly && (!automatic.has(note) || note.estimated ||
       (note.judgement===result.grade && note.breakScore===result.breakScore))){
      if(step.mode==='loss' && note.judgement && options[i].every(x=>x.units>0)){
        verified.push({note,grade:note.judgement,title:'点击复核此音符',
          text:[scoreNoteLabel(note),note.judgement,note.breakScore,note.timing,'已核对'].filter(Boolean).join(' · ')});
      }
      return;
    }
    if(gradeQueue.some(g=>g.target?g.target===note:
       (!g.key || !note.key || g.key===note.key) && Math.abs(g.chartTime-g.lag-(at-state.shift))<=.14))return;
    const hint=paired.get(i);
    let timing=note.timing??hint?.obs.timing;
    if(!timing && directions[i] && result.grade!=='MISS'){
      timing=directions[i].timing;directions[i].used=true;
    }
    commit(note,{...result,estimated:true,timing,time:note.videoTime??hint?.obs.time??at,
      chartTime:note.judgementTime??(at-state.shift)},true);
    if(hint)hint.dismiss();
    if(step.delta>0)state.assigned.add(note);
    const units=options[i][0].units;
    const loss=step.mode==='loss' && units>0?'−'+(units/10000).toFixed(4)+'%':'';
    changes.push({text:[scoreNoteLabel(note),result.grade,result.breakScore,timing,loss].filter(Boolean).join(' · '),
      grade:result.grade,title:'点击复核此音符',note});
  });
  if(changes.length)refreshChart();
  changes.unshift(...verified);
  if(uncertain.length && losses?.length){
    const summary=losses.map(l=>({text:[l.type,l.grade,l.tier,'×'+l.count].filter(Boolean).join(' '),grade:l.grade}));
    estimateReport(step,'达成率估算 · 扣分已知，音符待定','#ffb122',[...summary,...changes,...uncertain],at);
  }else if(uncertain.length)
    estimateReport(step,'达成率估算 · 多种判定均可解释','#ffb122',[...changes,...uncertain],at);
  else if(changes.length)
    estimateReport(step,['达成率估算',reason,multi?'连续音符':'',observations.length || observed.size?'画面判定匹配':''].filter(Boolean).join(' · '),'#78df87',changes,at);
}
function updateScreenScore(state,mode){
  const anchor=state.anchor;
  if(!anchor || mode==='dx' || anchor.last-anchor.since<(state.screen && state.direction==='loss' ? .159 : .099))return;
  const progress=state.progress(anchor.last);
  const {rank}=state;
  if(mode==='border' && !rank)return;
  const value=rank?borderRanks.get(rank)+anchor.value:anchor.value;
  let direction=state.direction;
  if(mode==='auto' && !direction){
    // When joining mid-song a ceiling can exceed all points played so far.
    // Otherwise wait for a stable change to distinguish the two displays.
    if(value>progress.settled+1)direction='loss';
    else if(state.steps.length)direction=state.steps.at(-1).mode;
  }
  if(!direction || value<0 || value>progress.maximum)return;
  if(mode==='auto' && !rank && direction==='loss' && value<=progress.maximum-borderRanks.get('S'))return;
  if(direction==='earned'?value>progress.settled+1:value<progress.maximum-progress.settled-1)return;
  state.direction=direction;
  state.screen={...progress,mode:direction,value,rank,time:anchor.last};
}
function screenScoreAt(time){
  const reading=meter?.screen;
  if(!reading || meter.notes!==chart.notes || meter.source!==source || meter.shift!==offset()+meter.lag ||
     time<reading.time-.05 || time-reading.time>(meter.holding ? 1.2 : .5))return null;
  return reading;
}
function processMeter(time,region,value){
  const mode=centerKinds.get(region.kind),lag=Number(el('centerLag').value)/1000;
  const shift=offset()+lag;
  // Rebuild only when the frame jumped backwards, the delay changed or the
  // region was retrained. A slow video source leaves gaps between callbacks,
  // and rebuilding on those gaps restarted the reading streak forever.
  if(!meter || time<meter.last || meter.shift!==shift || meter.region!==region ||
     meter.notes!==chart.notes || meter.source!==source){
    const ends=chart.notes.map(note=>({note,at:note.time+(note.duration||0)+shift})).sort((a,b)=>a.at-b.at);
    const rank=['auto','border'].includes(mode)?el('borderRank').value:'';
    const max=chart.notes.some(n=>n.brk)?1010000:1000000;
    meter={region,ends,lag,shift,notes:chart.notes,source,progress:achievementProgress(chart.notes,ends),
      solve:scoreDeltaSolver(chart.notes),steps:[],flatIndex:0,lastUnclear:-Infinity,
      max,rank,direction:rank||mode==='border'?'loss':mode==='auto'?null:mode};
  }
  if(meter.last===time)return;
  meter.last=time;meter.directionLag=Number(el('displayLag').value)/1000;
  if(value!=null && meter.anchor && meter.direction==='loss' &&
     Math.abs(meter.anchor.value-value)<meter.progress.minimumLoss && value!==meter.anchor.value){
    // A changed final digit smaller than any chart loss is missing
    // evidence. It cannot create a new baseline or prove a full combo.
    value=null;
  }
  if(value==null || meter.candidate!==value)meter.lastUnclear=time;
  const step=observeCenter(meter,value,time,meter.direction||mode);
  const stable=value!=null && meter.anchor?.last===time && meter.anchor.value===value;
  if(stable && (mode==='auto'||mode==='border') && !meter.rank){
    // Infer the border only from a known pre-note ceiling. Once play is
    // underway the target may be unknowable, but the delta remains useful.
    if(meter.ends.length && time<meter.ends[0].at){
      meter.rank=value===0 && mode==='auto'?null:inferRank(value,meter.max);
      if(value===meter.max || meter.rank)meter.direction='loss';
    }
    if(value<0)meter.direction='loss';
  }
  if(step)meter.steps.push({...step,value});
  // Discard transitory OCR changes that reverse before the evidence window closes.
  if(meter.anchor)meter.steps=meter.steps.filter(s=>s.mode==='loss'?meter.anchor.value<=s.value:meter.anchor.value>=s.value);
  if(stable)updateScreenScore(meter,mode);
  const display=el('centerReading');
  const held=!stable && meter.anchor && time-meter.anchor.last<=1.2;
  meter.holding=!!held;
  if(!stable && !held)display.textContent='中央读数待稳定';
  else{
    const shown=meter.anchor.value;
    let text;
    if(mode==='dx')text='中央 DX '+shown;
    else if(meter.rank || mode==='border' || shown<0){
      const absolute=meter.rank?borderRanks.get(meter.rank)+shown:NaN;
      text=(meter.rank||'目标差值')+' '+(shown>=0?'+':'')+(shown/10000).toFixed(4)+'%'+
        (absolute>=0 && absolute<=1010000?' · 折算 '+(absolute/10000).toFixed(4)+'%':'');
    }else text='中央 '+(shown/10000).toFixed(4)+'%';
    if(held)text+=' · 保持读数';
    display.textContent=text;
  }
  // Wait for any colour/lettering observations before narrowing their tiers.
  const delay=.29+Math.max(0,meter.directionLag-lag);
  while(meter.steps.length && time-meter.steps[0].to>=delay){
    if(!stable && time-meter.steps[0].to<delay+.12)break;
    const due=meter.steps.shift();
    if(meter.anchor && meter.anchor.last>=due.to+.10 && (!meter.direction || meter.direction===due.mode))applyStep(meter,due);
  }
  if(meter.direction!=='loss')return;
  let added=false;
  while(meter.flatIndex<meter.ends.length && meter.ends[meter.flatIndex].at<=time-delay){
    const {note,at}=meter.ends[meter.flatIndex++];
    if(!note.brk)continue;
    // Wait out both OCR and lettering latency. A flat, readable countdown
    // allows a replaceable CP; a gap or an unresolved drop does not.
    if(!meter.anchor || meter.anchor.since>at-.055 || meter.anchor.last<at+.15 ||
       meter.lastUnclear>=at-.055 || meter.frames<3 || reviewed.has(note))continue;
    if(note.judgement==='CP/P' && automatic.has(note)){
      applyStep(meter,{mode:'loss',delta:0,from:at,to:at});
      continue;
    }
    if(note.judgement || meter.scoreCandidates?.has(note))continue;
    if(note.type==='SLIDE' && directionQueue.some(d=>!d.used && d.target===note)){
      applyStep(meter,{mode:'loss',delta:0,from:at,to:at});
      continue;
    }
    const near=g=>g.target?g.target===note:!(g.excludeSlides && note.type==='SLIDE') &&
      (!g.key || g.key===note.key) && Math.abs(g.time-(at-lag+meter.directionLag))<=.075;
    if(gradeQueue.some(near) || directionQueue.some(d=>!d.used && near(d)))continue;
    if(defaultBreak(meter,note,at))added=true;
  }
  if(added)refreshChart();
}
function analyze(time){
  if(sessionChart!==chart || sessionSource!==source || sessionOffset!==offset()){
    resetSession();calibrated=!usesVisualAnchor();
  }
  if(counting)return;
  if(time<offset() && hasBeatLock()){
    const region=templates.find(t=>centerKinds.has(t.kind));
    if(region && time>=offset()-.35)readVideoMeter(region,time);
    return;
  }
  if(time<previousTime-.05 || time-previousTime>.45){resetEdges();ring=[];lastCapture=-Infinity;}
  previousTime=time;
  const image=frameImage(false,!detectField());
  keepFrames(time);
  const lag=Number(el('displayLag').value)/1000;
  const allowGold=breakWindow(chart.notes,time-offset()-lag);
  const hits=[];
  for(const t of templates){
    if(isColor(t)||centerKinds.has(t.kind))continue;
    if(goldGrade(t.kind) && !allowGold(t.key)){
      t.frames=0;t.active=false;t.blank=0;
      continue;
    }
    const score=matchRegion(image,t);
    if(t.kind==='游玩画面' && score>=.92)lastScene=time;
    if(score<.86){t.frames=0;if(++t.blank>=2)t.active=false;continue;}
    t.blank=0;if(!t.frames)t.onset=time;
    if(++t.frames>=2 && !t.active){t.active=true;hits.push({t,score});}
  }
  const songs=hits.filter(h=>h.t.kind==='曲名与难度' && h.score>=.94);
  if(new Set(songs.map(h=>h.t.title)).size===1){
    if(typeof musicSync!=='undefined' && musicSync.on)musicSync.visual(songs[0].t.title);
    else selectSong(songs[0].t.title);
  }
  if(audioMode() ? !autoRecognition() : !enabled){
    if(detectField() && typeof chartCheck!=='undefined' && chartCheck.current())
      fieldMonitor.scan(image,time,lag,true);
    return;
  }
  if(!audioMode() && !hasBeatLock() && templates.some(t=>t.kind==='曲名与难度') && activeSong!==chart.title){watch=null;meter=null;meterReader.reset();return;}
  const anchor=hits.find(h=>h.t.kind==='开曲同步点' && h.t.title===chart.title && h.score>=.94);
  if(!audioMode() && anchor && !calibrated){el('offset').value=(anchor.t.onset-anchor.t.anchor).toFixed(4);sessionOffset=offset();calibrated=true;}
  if((!audioMode() && !calibrated) || (templates.some(t=>t.kind==='游玩画面') && time-lastScene>.35)){
    if(detectField())fieldMonitor.reset();
    gradeQueue=[];directionQueue=[];unresolvedGrades=[];watch=null;meter=null;meterReader.reset();
    for(const t of templates)if(isColor(t))delete t.flash;
    return;
  }
  const detected=detectField()?fieldMonitor.scan(image,time,lag):null;
  const blocked=detected?.covered || (()=>false);
  for(let i=hits.length-1;i>=0;i--)if(blocked(hits[i].t.points,.16))hits.splice(i,1);
  if(detected?.covered)for(const t of templates){
    if(!centerKinds.has(t.kind) && blocked(t.points,.16)){
      t.frames=0;t.active=false;t.blank=0;delete t.flash;
    }
  }
  if(detected)hits.push(...detected.hits);
  for(const event of detected?.slideEvents||[]){
    const {target,key,grade,timing,shape,score}=event;
    const chartTime=event.onset+lag;
    const obs={target,key,time:chartTime+offset(),detected:time,timing,score,lag,endpoint:true};
    if(event.directionOnly)directionQueue.push(obs);
    else queueVerdict({...obs,grade,shape,score,lag,chartTime,color:false});
  }
  for(const {t,score} of hits){
    if((t.kind==='FAST'||t.kind==='LATE') && score>=.92)
      directionQueue.push({time:t.onset,detected:time,key:t.key,timing:t.kind,excludeSlides:t.excludeSlides,lag,score});
  }
  const manualRegions=templates.filter(t=>enabledColor(t) && !blocked(t.points,.16));
  for(const region of manualRegions){
    region.touch=isTouchKey(region.key);
    if(region.touch){
      const sensor=detected?.touchRegions?.find(s=>s.key===region.key);
      region.sprite=!!sensor?.sprite;
    }
  }
  const regions=manualRegions.concat(detected?.regions||[]);
  const verdicts=hits.filter(h=>gradeNames.includes(h.t.kind));
  for(const {t,score} of verdicts){
    const ambiguous=verdicts.some(h=>h.t!==t && (!t.key || !h.t.key || t.key===h.t.key));
    queueVerdict({time:t.onset,detected:time,chartTime:t.onset-offset(),grade:t.kind,score,key:t.key,
      lag,ambiguous,color:false,excludeSlides:t.excludeSlides});
  }
  for(const region of regions){
    // Button lamps cannot identify a SLIDE endpoint.
    const flash=detectFeedback(region,samplePatch(image,region.points,32,12,region,region.touch?2:0),time,
      allowGold(region.key,'word'));
    if(!flash){
      const state=region.flash;
      if(watch && region.key && state?.sent && state.index===0 && !state.allowGold &&
         time-state.onset<=.085 && !watch.proven.has(region.key) &&
         resolveObservation(chart.notes,state.onset-offset()-lag,region.key,state.score).match)watch.proven.add(region.key);
      continue;
    }
    const chartTime=flash.time-offset();
    const {choices}=resolveObservation(chart.notes,chartTime-lag,region.key,flash.score,flash.grade);
    if(!choices.some(c=>c.note.type!=='SLIDE'))continue;
    queueVerdict({...flash,detected:time,chartTime,key:region.key,lag,color:true,excludeSlides:true});
  }
  // Auto regions may also catch a passing sleeve or note effect. Require
  // a fresh onset for each note instead of carrying a colour forward.
  settleColorNotes(time,manualRegions.filter(r=>!r.touch),lag);
  if(detected)fieldMonitor.showContacts(time,regions);
  const center=templates.find(t=>centerKinds.has(t.kind));
  if(center){
    if(blocked(center.points,.10))obscureMeter(center,time);
    else readVideoMeter(center,time);
  }
  if(detected?.occluded)watch=null;
  else watchSilence(time,regions.filter(r=>!r.touch),lag);
  const hasDirectionTemplates=detectField() || templates.some(t=>t.kind==='FAST' || t.kind==='LATE');
  flushGrades(time,hasDirectionTemplates || regions.length ? .16 : 0);
}
function tick(_,meta){
  updateAutoRecognition();
  if((enabled || autoRecognition() || audioMode() && templates.some(t=>t.kind==='曲名与难度')) && video.readyState>=2){
    try{analyze(meta.mediaTime);}catch(e){enabled=false;autoPaused=true;updateAutoRecognition();el('arm').textContent='开始识别';say(e.message);}
  }else if(video.readyState>=2 && detectField()){
    // Preview can locate the machine and display observations before a
    // song is loaded. Only analyze() is allowed to submit judgements.
    try{fieldMonitor.previewLive(meta.mediaTime);}catch(e){say(e.message);}
  }
  video.requestVideoFrameCallback(tick);
}
if(video.requestVideoFrameCallback)video.requestVideoFrameCallback(tick);
else {el('arm').disabled=true;say('请使用支持视频帧回调的浏览器');}
video.addEventListener('seeking',resetEdges);
video.addEventListener('ended',()=>{
  if((audioMode()?autoRecognition():enabled) && sessionChart===chart && sessionSource===source)
    flushGrades(video.currentTime,0);
  const finalMeter=screenScoreAt(video.currentTime) && meter;
  resetEdges();
  if(finalMeter)meter=finalMeter;
});
function replayCapture(note){
  const data=captures.get(note.id);
  if(!data?.frames.length){say('此事件的直播回放已过期或尚无缓存');return;}
  const frames=data.frames.slice(), screen=document.createElement('canvas');
  screen.width=frames[0].image.width;screen.height=frames[0].image.height;
  screen.style.width='100%';clip.hidden=true;el('replay').append(screen);
  el('caption').textContent='直播回放 · ';appendVerdict(el('caption'),note);
  replayCue=null;el('replay').showModal();
  const start=performance.now();let idx=0;
  function playFrame(){
    const time=frames[0].time+(performance.now()-start)/1000;
    while(idx+1<frames.length && frames[idx+1].time<=time)idx++;
    screen.getContext('2d').drawImage(frames[idx].image,0,0);
    if(idx+1<frames.length)replayTimer=requestAnimationFrame(playFrame);
  }
  playFrame();el('replay').addEventListener('close',()=>{cancelAnimationFrame(replayTimer);screen.remove();clip.hidden=false;},{once:true});
}
function downloadJson(name,value){
  const url=URL.createObjectURL(new Blob([JSON.stringify(value)],{type:'application/json'}));
  const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
el('exportEvents').onclick=()=>{
  const rows=chart.notes.filter(isLoss).map(({id,judgement,judgementTime,timing,breakScore,estimated})=>({noteId:id,judgement,judgementTime,timing,breakScore,estimated}));
  downloadJson('judgements.json',rows);
};
