'use strict';
const tracks=[], musicState=el('musicStatus'), difficultyPicker=el('pickMusicLevel');
let context,processor,fileNode,inputNode,connectedSource,buffer=new Float32Array(0);
let history=[],lastTime=null,nextMatch=0,proposal=null,lastHit=null,applied=null,visualEvidence=null;
let resamplePhase=0,resampleSum=0,resampleCount=0;
let libraryVersion=0;
const clicks=new ClickDetector();
let counting=false,countStart=null,countChart=null,beatLock=null;
function showCountSettings(){
  if(countChart===chart)return;
  countChart=chart;
  const {count,bpm}=countSettings(chart);
  el('beatCount').value=count;el('beatBpm').value=bpm||'';
  if(counting)cancelCount('谱面已更换，请重新监听');
}
showCountSettings();
document.addEventListener('chartrefresh',showCountSettings);
function cancelCount(message){
  counting=false;countStart=null;
  el('countListen').textContent='监听倒数拍';
  el('beatState').textContent=message;
}
function hasBeatLock(){
  return beatLock && beatLock.source===source && beatLock.chart===chart && beatLock.offset===offset();
}
function setChartZero(seconds,label){
  el('offset').value=seconds.toFixed(4);
  chartCheck.current();
  beatLock={source,chart,offset:offset()};
  calibrated=true;resetSession();activeSong=chart.title;
  cancelCount(label+' · 视频零点 '+offset().toFixed(3)+' 秒');
  if(el('review').open)loadReview();
}
function lockCount(seconds,label){
  setChartZero(seconds,label);
  if(el('armAfterCount').checked && !musicSync.on && hasGrades() && !enabled && !el('arm').disabled)el('arm').click();
}
function manualCount(){
  const count=Number(el('beatCount').value),bpm=Number(el('beatBpm').value);
  if(!source || chart===previewChart || chart===waitingChart)throw Error('请先载入谱面和视频');
  if(!(bpm>=30&&bpm<=480) || !Number.isInteger(count)||count<1||count>16)throw Error('请检查拍数和 BPM');
  return {count,bpm};
}
el('firstClick').onclick=()=>{
  try{
    const {count,bpm}=manualCount();
    lockCount(now()+count*60/bpm,'已按第一拍推算');
  }catch(e){el('beatState').textContent=e.message;}
};
el('align').onclick=()=>setChartZero(now(),'手动零点');
el('offset').onchange=()=>setChartZero(offset(),'手动零点');
el('countListen').onclick=async()=>{
  if(counting){cancelCount('已取消监听，沿用原零点');return;}
  try{
    const {count}=manualCount();
    if(count<2)throw Error('自动监听至少需要两拍，可手动标记第一拍');
    await startAudioInput();
    if(video.paused)await video.play();
    clicks.clear();counting=true;countStart=null;resetEdges();
    el('countListen').textContent='取消监听';
    el('beatState').textContent='等待 '+count+' 拍，请从第一拍之前原速播放';
  }catch(e){cancelCount(e.message);}
};
function resetCountSource(){
  chartCheck.clear();
  clicks.clear();beatLock=null;cancelCount('');
}
const musicSync={
  on:false,locked:false,
  visual(title){
    visualEvidence={title,time:video.currentTime};
    if(lastHit)resolveDifficulty(lastHit);
  }
};
const chartCheck=(()=>{
  const button=el('compareChart'),status=el('compareStatus');
  let check=null,manual=false,origin=null,lastUpdate=-Infinity;
  const describe=c=>[c.chart.chartType||'类型未知',c.chart.difficulty,c.chart.rating].filter(Boolean).join(' ');
  function clear(message=''){
    check=null;origin=message?{source,chart,offset:offset()}:null;lastUpdate=-Infinity;
    button.textContent='对照实拍谱面';
    status.textContent=message;
  }
  function begin(candidates,isManual){
    clear('等待画面中连续向外移动的音符…');
    manual=isManual;
    check=new ChartComparison(candidates);
    if(manual)button.textContent='停止对照';
  }
  function current(){
    if(origin && (origin.source!==source || origin.chart!==chart || origin.offset!==offset()))clear();
    return check;
  }
  function update(time){
    if(!current() || check.winner || time-lastUpdate<.2)return;
    lastUpdate=time;
    const {best,next,total,winner}=check.compare(time);
    if(!total){status.textContent='等待音符，请检查播放、机位和判定环定位';return;}
    const stats=describe(best.candidate)+' · 命中 '+best.hits+'/'+total+
      (next?'，次选 '+describe(next.candidate)+' '+next.hits+'/'+total:'');
    if(!winner){status.textContent='尚未确认 · '+stats;return;}
    if(manual){
      status.textContent=(winner.level===selectedLevel?'与当前谱面一致':'与当前难度不符，请切换难度')+' · '+stats;
      check=null;button.textContent='重新对照';
    }else{
      // Apply outside the frame scan. Switching charts resets the field tracker.
      status.textContent='实拍对照通过 · '+stats;
      check.winner=winner;
    }
  }
  function automatic(candidates){
    const prior=current()?.candidates;
    if(!prior || manual || prior.length!==candidates.length ||
      candidates.some((c,i)=>prior[i].chart!==c.chart || Math.abs(prior[i].offset-c.offset)>.12)){
      begin(candidates,false);
    }else{
      candidates.forEach((c,i)=>{prior[i].offset=c.offset;});
    }
    if(!detectField())status.textContent='开启「自动识别判定和音符」后可对照实拍';
    return check.winner;
  }
  button.onclick=()=>{
    if(musicSync.on && !musicSync.locked){status.textContent='匹配到曲目后会自动对照多个候选谱面';return;}
    if(current()){clear('已停止对照');return;}
    if(!source || !song){clear('请载入录像或直播，以及含难度的 maidata.txt，并对齐零点');return;}
    if(!detectField()){clear('请先开启「自动识别判定和音符」');return;}
    try{
      begin(song.levels.map(level=>({level,chart:song.parse(level),offset:offset()})),true);
    }catch(e){clear('无法对照谱面：'+e.message);}
  };
  document.addEventListener('chartrefresh',current);
  for(const id of ['offset','fieldMode','fieldRotation','displayLag','autoField'])
    el(id).addEventListener('change',()=>clear());
  return {clear,current,update,automatic,describe};
})();
function resetListening(){
  chartCheck.clear();
  buffer=new Float32Array(0);history=[];lastTime=null;nextMatch=0;
  resamplePhase=0;resampleSum=0;resampleCount=0;
  musicSync.locked=false;proposal=null;lastHit=null;visualEvidence=null;
  difficultyPicker.hidden=true;
}
el('musicLibrary').onchange=async e=>{
  const version=++libraryVersion,files=[...e.target.files],folders=new Map(),loaded=[],errors=[];
  e.target.value='';
  if(!files.length)return;
  for(const file of files){
    const path=file.webkitRelativePath,dir=path.slice(0,path.lastIndexOf('/'));
    if(!folders.has(dir))folders.set(dir,[]);
    folders.get(dir).push(file);
  }
  const decoder=new OfflineAudioContext(1,1,fpRate);
  for(const [dir,entries] of folders){
    const chartFile=entries.find(f=>/^maidata.txt$/i.test(f.name));
    if(!chartFile)continue;
    try{
      const audioFiles=entries.filter(f=>/.(wav|mp3|ogg|m4a|flac|aac|opus)$/i.test(f.name));
      const audioFile=audioFiles.find(f=>/^track./i.test(f.name)) || (audioFiles.length===1 && audioFiles[0]);
      if(!audioFile)throw Error('缺少唯一的参考音频，或请命名为 track.*');
      musicState.textContent='正在索引 '+dir;
      const song=openMaidata(await chartFile.text(),dir),levels=new Map();
      for(const level of song.levels)levels.set(level,song.parse(level));
      const audio=await decoder.decodeAudioData(await audioFile.arrayBuffer());
      const mono=new Float32Array(audio.length);
      for(let ch=0;ch<audio.numberOfChannels;ch++){
        const data=audio.getChannelData(ch);
        for(let i=0;i<data.length;i++)mono[i]+=data[i]/audio.numberOfChannels;
      }
      if(version!==libraryVersion)return;
      const index=indexAudio(mono);if(!index.size)throw Error('参考音轨无可用指纹');
      loaded.push({dir,song,levels,index});
    }catch(err){errors.push(dir+'：'+err.message);}
  }
  if(version!==libraryVersion)return;
  if(loaded.length){tracks.splice(0,tracks.length,...loaded);resetListening();applied=null;}
  musicState.textContent='本次导入 '+loaded.length+' 首。'+errors.join('；');
};
function applyMatch(hit,level,reason){
  const entry=hit.track;
  const report=reason==='实拍对照' ? el('compareStatus').textContent : '';
  const changed=applied?.track!==entry || applied.level!==level || chart!==applied.chart ||
    Math.abs(hit.offset-applied.audioOffset)>.45 || applied.source!==source;
  if(changed){
    const manual=hasBeatLock() && chart.title===entry.levels.get(level).title &&
      Math.abs(offset()-hit.offset)<.45 ? offset() : null;
    chart=structuredClone(entry.levels.get(level));song=entry.song;selectedLevel=level;
    difficultyCharts=new Map([[level,chart]]);
    el('level').replaceChildren(...song.levels.map(i=>new Option(song.label(i),i)));
    el('level').value=level;el('level').hidden=song.levels.length<2;
    const {count,bpm}=countSettings(chart);
    const end=manual??countEnd(clicks.peaks,count,bpm,hit.offset);
    setChartZero(end??hit.offset,end==null?'音频指纹定位':manual!=null?'沿用已标零点':'已对齐倒数拍结束');
    refreshChart();
    applied={track:entry,level,chart,audioOffset:hit.offset,source,reason:reason||applied?.reason};
  }
  calibrated=true;sessionOffset=offset();activeSong=chart.title;
  musicSync.locked=true;difficultyPicker.hidden=true;
  if(reason){applied.reason=reason;chartCheck.clear(report);}
  musicState.textContent='已同步 '+chart.title+' · '+applied.reason+' · 视频零点 '+offset().toFixed(3)+' 秒';
}
function chartCandidates(hit){
  return [...hit.variants].sort((a,b)=>tracks.indexOf(a.track)-tracks.indexOf(b.track))
    .flatMap(({track,offset})=>[...track.levels].map(([level,chart])=>({track,offset,level,chart})));
}
function resolveDifficulty(hit){
  const candidates=chartCandidates(hit);
  const previous=candidates.find(c=>applied?.track===c.track && applied.level===c.level &&
    applied.source===source && Math.abs(applied.audioOffset-c.offset)<.45);
  if(previous && (candidates.length===1 || applied.reason!=='唯一候选')){
    applyMatch(previous,previous.level);return;
  }
  if(candidates.length===1){applyMatch(candidates[0],candidates[0].level,'唯一候选');return;}
  if(visualEvidence && Math.abs(video.currentTime-visualEvidence.time)<8){
    const found=candidates.filter(c=>c.chart.title===visualEvidence.title);
    if(found.length===1){applyMatch(found[0],found[0].level,'画面模板');return;}
  }
  musicSync.locked=false;
  const winner=chartCheck.automatic(candidates);
  if(winner){applyMatch(winner,winner.level,'实拍对照');return;}
  const old=difficultyPicker.candidates;
  if(difficultyPicker.hidden || old?.length!==candidates.length || candidates.some((c,i)=>old[i].chart!==c.chart)){
    difficultyPicker.replaceChildren(new Option('确认类型与难度',''),...candidates.map((c,i)=>
      new Option(chartCheck.describe(c)+(hit.variants.length>1?' · '+c.track.dir:''),String(i))));
    difficultyPicker.hidden=false;
  }
  difficultyPicker.candidates=candidates;
  musicState.textContent='已匹配 '+hit.track.song.songTitle+' · '+candidates.length+' 份候选谱面，等待画面对照或手动确认';
}
difficultyPicker.onchange=()=>{
  const choice=difficultyPicker.candidates?.[difficultyPicker.value];
  if(lastHit && choice)applyMatch(choice,choice.level,'手动确认');
};
el('level').addEventListener('change',()=>{
  const hit=musicSync.on && lastHit?.variants.find(c=>c.track.song===song);
  if(hit && hit.track.levels.has(selectedLevel))applyMatch(hit,selectedLevel,'手动确认');
});
function consume(event){
  if((!musicSync.on && !counting) || !source || video.paused || video.seeking || video.playbackRate!==1)return;
  const raw=event.inputBuffer.getChannelData(0),rate=event.inputBuffer.sampleRate;
  let end=video.currentTime;
  if(lastTime!==null){
    // Timestamp contiguous sample blocks by sample count. Video time can
    // jump a frame when recognition or rendering holds the main thread.
    const predicted=lastTime+raw.length/rate;
    if(end<lastTime-.02 || Math.abs(end-predicted)>.24){
      resetListening();clicks.clear();countStart=null;
    }else end=predicted+.2*(end-predicted);
  }
  lastTime=end;
  const added=clicks.feed(raw,rate,end);
  if(counting){
    countStart??=end;
    const count=Number(el('beatCount').value),bpm=Number(el('beatBpm').value);
    const zero=added?countEnd(clicks.peaks,count,bpm):null;
    if(zero!=null)lockCount(zero,'已对齐 '+count+' 拍结束');
    else if(end-countStart>Math.max(12,count*60/bpm+4)){
      cancelCount('未找到连续倒数拍，已停止监听。可定位到第一拍手动标记');
      enabled=false;el('arm').textContent='开始识别';
    }
  }
  if(!musicSync.on)return;
  const data=[];
  for(const v of raw){
    resampleSum+=v;resampleCount++;resamplePhase+=fpRate;
    if(resamplePhase>=rate){data.push(resampleSum/resampleCount);resampleSum=0;resampleCount=0;resamplePhase-=rate;}
  }
  const joined=new Float32Array(buffer.length+data.length);
  joined.set(buffer);joined.set(data,buffer.length);
  let i=0;
  for(;i+fpSize<=joined.length;i+=fpHop)history.push({
    time:end-(joined.length-i-fpSize/2)/fpRate,hashes:frameHashes(joined,i)
  });
  buffer=joined.slice(i);
  history=history.filter(f=>f.time>=end-8);
  if(end<nextMatch)return;
  nextMatch=end+.5;
  const recent=history.filter(f=>f.time>=end-3);
  const hit=identifyAudio(tracks,recent) || identifyAudio(tracks,history);
  const holding=lastHit && end-lastHit.at<=3;
  if(!hit){
    if(!holding){proposal=null;musicSync.locked=false;lastHit=null;difficultyPicker.hidden=true;chartCheck.clear();musicState.textContent='正在监听曲目…';}
    return;
  }
  const agrees=prev=>prev?.variants.some(a=>hit.variants.some(b=>a.track===b.track && Math.abs(a.offset-b.offset)<.12));
  if(holding && agrees(lastHit) || agrees(proposal) && end-proposal.at<=1.1){
    lastHit={...hit,at:end};resolveDifficulty(lastHit);
  }else if(!holding){musicSync.locked=false;lastHit=null;difficultyPicker.hidden=true;chartCheck.clear();}
  proposal={...hit,at:end};
}
function connectMusicSource(){
  if(inputNode){inputNode.disconnect(processor);inputNode=null;}
  connectedSource=source;resetListening();
  if(!source)return;
  if(video.srcObject){
    if(!video.srcObject.getAudioTracks().length)throw Error('共享标签页时请勾选共享音频');
    inputNode=context.createMediaStreamSource(video.srcObject);
  }else{
    if(!fileNode){fileNode=context.createMediaElementSource(video);fileNode.connect(context.destination);}
    inputNode=fileNode;
  }
  inputNode.connect(processor);
}
function stopListening(message){
  musicSync.on=false;if(inputNode && !counting){inputNode.disconnect(processor);inputNode=null;}
  resetListening();el('listen').textContent='开始自动匹配';musicState.textContent=message;
}
async function startAudioInput(){
    if(!context){
      context=new AudioContext();
      processor=context.createScriptProcessor(4096,1,1);
      processor.onaudioprocess=consume;processor.connect(context.destination);
    }
    await context.resume();
    if(!inputNode || connectedSource!==source)connectMusicSource();
}
el('listen').onclick=async()=>{
  if(musicSync.on){stopListening('自动匹配已停止');return;}
  try{
    if(!source || !tracks.length)throw Error('请先导入曲库并选择视频源');
    await startAudioInput();resetListening();clicks.clear();autoPaused=false;musicSync.on=true;
    el('listen').textContent='停止自动匹配';musicState.textContent='正在监听曲目，请以原速播放视频';
  }catch(err){stopListening(err.message);}
};
video.addEventListener('seeking',()=>{resetListening();clicks.clear();countStart=null;});
video.addEventListener('ended',()=>{if(counting)cancelCount('录像结束，尚未找到倒数拍');});
video.addEventListener('loadedmetadata',()=>{
  if(musicSync.on && connectedSource!==source){
    try{connectMusicSource();}catch(err){stopListening(err.message);}
  }
});
