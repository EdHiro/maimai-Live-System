'use strict';

// Camera profiles contain only the 32 × 12 samples and their normalized coordinates.
const profileKey='maimai.camera.v1';
const cameraKinds=new Set([...gradeNames.filter(g=>g!=='CP/P'),'FAST','LATE','游玩画面','反馈颜色',...centerKinds.keys()]);
function cameraProfile(){
  const samples=templates.filter(t=>cameraKinds.has(t.kind)).map(({kind,key,pixels,points,glyphs,shift})=>
    ({kind,key,pixels,points,glyphs,shift}));
  const field={enabled:el('autoField').checked,mode:el('fieldMode').value,bounds:fieldMonitor.bounds(),
    showTouches:el('showTouches').checked,guardHands:el('guardHands').checked,
    debugContacts:el('debugContacts').checked,
    slideHidden:el('slideHidden').checked,rotation:Number(el('fieldRotation').value),
    radius:el('fieldRadius').value?Number(el('fieldRadius').value):null};
  return {version:1,displayLag:Number(el('displayLag').value),centerLag:Number(el('centerLag').value),samples,field};
}
function readCameraProfile(data){
  if(data?.version!==1 || !Number.isFinite(data.displayLag) || !Array.isArray(data.samples))
    throw Error('机位配置格式不正确');
  const samples=data.samples.map((item,i)=>{
    const {kind,key,points,pixels}=item || {};
    if(!cameraKinds.has(kind) || typeof key!=='string' || (key && !/^(?:[1-8]|C[12]?|[ABDE][1-8])$/.test(key)) ||
       !Array.isArray(points) || points.length!==4 ||
       !points.every(p=>[p?.x,p?.y].every(v=>Number.isFinite(v) && v>=0 && v<=1)) ||
       !Array.isArray(pixels) || pixels.length!==32*12*3 ||
       !pixels.every(v=>Number.isInteger(v) && v>=0 && v<=255))
      throw Error('第 '+(i+1)+' 个模板无效');
    // Exercise the same geometry validation used by live frame sampling.
    samplePatch({width:1,height:1,data:[0,0,0,255]},points);
    if(centerKinds.has(kind)){
      if(!Array.isArray(item.glyphs)||item.glyphs.length>240||
        !item.glyphs.every(g=>typeof g?.digit==='string' && /^\d$/.test(g.digit) && typeof g.mask==='string' && /^[01]{216}$/.test(g.mask)))
        throw Error('中央数字模板无效');
      return {kind,key:'',points,pixels,glyphs:item.glyphs,
        shift:Number.isInteger(item.shift)&&item.shift>=0&&item.shift<4?item.shift:undefined};
    }
    return {kind,key,points,pixels};
  });
  if(samples.filter(t=>centerKinds.has(t.kind)).length>1 || !Number.isFinite(data.centerLag??0))throw Error('中央读数配置无效');
  const field={mode:'auto',bounds:null,...(data.field??{enabled:true,rotation:0,radius:null})};
  const box=field.bounds;
  if(!['auto','camera','direct','pov'].includes(field.mode) || (box!==null &&
     (field.mode!=='direct' || !Array.isArray(box) || box.length!==4 ||
      !box.every(n=>Number.isFinite(n) && n>=0 && n<=1) || box[0]>=box[2] || box[1]>=box[3])))
    throw Error('画面类型或内录范围无效');
  if(typeof field.enabled!=='boolean' || typeof (field.slideHidden??false)!=='boolean' ||
     typeof (field.showTouches??true)!=='boolean' || typeof (field.guardHands??true)!=='boolean' ||
     typeof (field.debugContacts??true)!=='boolean' ||
     !Number.isFinite(field.rotation) || Math.abs(field.rotation)>180 ||
     (field.radius!==null && (!Number.isFinite(field.radius) || field.radius<75 || field.radius>175)))
    throw Error('自动键位配置无效');
  return {samples,displayLag:data.displayLag,centerLag:data.centerLag??0,field};
}
function showTemplates(){
  const list=el('sampleList');
  list.replaceChildren(...templates.map((t,index)=>{
    const group=document.createElement('span'),edit=document.createElement('button');
    const remove=document.createElement('button');
    const detail=centerKinds.has(t.kind)?(t.glyphs?.length?'离线 OCR · 已校正':'离线 OCR · 自动'):
      cameraKinds.has(t.kind)?t.key:t.title;
    edit.textContent=[index+1,t.kind,detail].filter(Boolean).join(' · ');
    edit.title='在定格帧中调整区域';edit.onclick=()=>selectRegion(t);
    remove.textContent='×';remove.setAttribute('aria-label','删除 '+edit.textContent);
    remove.title='移除此模板';
    remove.onclick=()=>{
      const index=templates.indexOf(t);
      if(index<0)return;
      templates.splice(index,1);
      if(t.kind==='曲名与难度' && !templates.some(item=>item.kind===t.kind && item.title===t.title))
        catalog.delete(t.title);
      resetEdges();saveProfile();
    };
    group.append(edit,remove);return group;
  }));
  refreshRegions();
}
function saveProfile(){
  const data=cameraProfile();
  showTemplates();
  try{
    if(data.samples.length || data.displayLag || data.centerLag || !data.field.enabled ||
       !data.field.showTouches || !data.field.guardHands || !data.field.debugContacts ||
       data.field.mode!=='auto' || data.field.rotation || data.field.radius || data.field.slideHidden)localStorage.setItem(profileKey,JSON.stringify(data));
    else localStorage.removeItem(profileKey);
    el('profileState').textContent='已在本机保存 '+data.samples.length+' 个机位模板';
  }catch{
    el('profileState').textContent='本地存储不可用，可导出机位文件保存';
  }
}
function applyProfile(profile){
  const songTemplates=templates.filter(t=>!cameraKinds.has(t.kind));
  templates.splice(0,templates.length,...songTemplates,...profile.samples);
  el('displayLag').value=profile.displayLag;
  el('centerLag').value=profile.centerLag;
  el('fieldRotation').value=profile.field.rotation;
  el('fieldRadius').value=profile.field.radius??'';
  el('autoField').checked=profile.field.enabled;
  el('fieldMode').value=profile.field.mode;
  fieldMonitor.setBounds(profile.field.bounds);
  el('slideHidden').checked=profile.field.slideHidden??false;
  el('showTouches').checked=profile.field.showTouches??true;
  el('guardHands').checked=profile.field.guardHands??true;
  el('debugContacts').checked=profile.field.debugContacts??true;
  fieldMonitor.clear();
  resetEdges();showTemplates();
}
el('displayLag').addEventListener('change',saveProfile);
el('centerLag').addEventListener('change',()=>{resetEdges();saveProfile();});
for(const id of ['fieldMode','fieldRotation','fieldRadius','autoField','slideHidden','showTouches','guardHands','debugContacts'])el(id).addEventListener('change',saveProfile);
el('borderRank').onchange=()=>{meter=null;el('centerEstimate').textContent='';};
el('exportProfile').onclick=()=>downloadJson('maimai-camera.json',cameraProfile());
el('importProfile').onchange=async e=>{
  const file=e.target.files[0];
  if(!file)return;
  e.target.value='';
  try{
    const profile=readCameraProfile(JSON.parse(await file.text()));
    if(templates.some(t=>cameraKinds.has(t.kind)) && !confirm('用导入的机位模板和显示延迟替换当前配置？'))return;
    applyProfile(profile);saveProfile();
  }catch(err){el('profileState').textContent='导入失败：'+err.message;}
};
try{
  const saved=localStorage.getItem(profileKey);
  if(saved){
    const profile=readCameraProfile(JSON.parse(saved));
    applyProfile(profile);
    el('profileState').textContent='已恢复 '+profile.samples.length+' 个机位模板';
  }
}catch{el('profileState').textContent='未能恢复上次机位，可重新导入';}

const notePicker=el('reviewNote'), gradePicker=el('editGrade'), tierPicker=el('editTier');
gradePicker.replaceChildren(new Option('选择等级',''),...gradeNames.map(name=>new Option(name,name)));
let reviewChart=null, selectedNote=null, filteredNotes=[], dirty=false;
function settlement(n){return n.time+(n.duration || 0);}
function reviewLabel(n){
  return [settlement(n).toFixed(3)+'s',n.id,n.brk?'BREAK':'',n.type,n.key,n.judgement || (n.brk?'未判定':'默认 CP/P'),n.timing,n.assumedCritical?'默认 CP':n.directionOnly?'方向估算':n.estimated?'达成率估算':''].filter(Boolean).join(' · ');
}
function editOptions(){
  const grade=gradePicker.value;
  el('editTiming').disabled=!grade || grade==='CRITICAL PERFECT' || grade==='CP/P';
  if(el('editTiming').disabled)el('editTiming').value='';
  const tiers=selectedNote?.brk && grade && grade!=='CP/P' ? breakTable[grade] : [];
  el('tierLabel').hidden=tiers.length<2;
  tierPicker.replaceChildren(new Option('未知',''),...tiers.map(([score])=>new Option(score,score)));
  if(grade===selectedNote?.judgement && selectedNote.breakScore!=null)tierPicker.value=selectedNote.breakScore;
  el('saveNote').disabled=!selectedNote || !grade;
}
function pickNote(){
  dirty=false;
  const index=notePicker.selectedIndex;
  selectedNote=filteredNotes[index];
  el('prevNote').disabled=index<=0;
  el('nextNote').disabled=index<0 || index+1>=filteredNotes.length;
  el('jumpNote').disabled=!selectedNote || !!video.srcObject;
  el('eraseNote').disabled=!selectedNote?.judgement;
  gradePicker.value=selectedNote?.judgement || '';
  gradePicker.disabled=!selectedNote;
  el('editTiming').value=selectedNote?.timing || '';
  editOptions();
  el('editStatus').textContent=selectedNote?'':'当前筛选没有匹配音符';
}
function loadReview(keepSelection=false){
  reviewChart=chart;
  const time=now()-offset(), filter=el('reviewFilter').value;
  filteredNotes=chart.notes.filter(n=>{
    if(filter==='loss')return n.judgement && isLoss(n) && judgeAt(n)<=time;
    if(filter==='missing')return n.brk && !n.judgement && settlement(n)<=time;
    if(filter==='gold')return n.brk && n.judgement==='CP/P' && judgeAt(n)<=time;
    if(filter==='default')return n.assumedCritical ? judgeAt(n)<=time : !n.brk && !n.judgement && settlement(n)<=time;
    if(filter==='estimated')return n.estimated && judgeAt(n)<=time;
    if(filter==='direction')return n.directionOnly && judgeAt(n)<=time;
    if(filter==='break')return n.brk;
    return true;
  }).sort((a,b)=>settlement(a)-settlement(b));
  const options=document.createDocumentFragment();
  let nearest=0;
  filteredNotes.forEach((n,i)=>{
    options.append(new Option(reviewLabel(n),n.id));
    if(Math.abs(settlement(n)-time)<Math.abs(settlement(filteredNotes[nearest])-time))nearest=i;
  });
  notePicker.replaceChildren(options);
  notePicker.selectedIndex=keepSelection && filteredNotes.includes(selectedNote)?filteredNotes.indexOf(selectedNote):nearest;
  pickNote();
}
let reviewTarget=null;
function focusReviewNote(note){
  if(!chart.notes.includes(note))return;
  const review=el('review');
  el('reviewFilter').value='all';
  if(!review.open){reviewTarget=note;review.open=true;return;}
  selectedNote=note;loadReview(true);
  notePicker.focus();review.scrollIntoView({block:'nearest'});
}
el('review').ontoggle=()=>{
  if(!el('review').open)return;
  if(reviewTarget){
    const target=reviewTarget;reviewTarget=null;focusReviewNote(target);
  }else loadReview();
};
el('reviewNow').onclick=()=>loadReview();
el('reviewFilter').onchange=()=>loadReview();
notePicker.onchange=pickNote;
gradePicker.onchange=()=>{dirty=true;editOptions();};
el('editTiming').onchange=tierPicker.onchange=()=>{dirty=true;};
el('prevNote').onclick=()=>{notePicker.selectedIndex--;pickNote();};
el('nextNote').onclick=()=>{notePicker.selectedIndex++;pickNote();};
el('jumpNote').onclick=()=>{
  if(!selectedNote || video.srcObject)return;
  if(source)video.pause();else running=false;
  seek(settlement(selectedNote)+offset());
};
function editVerdict(erase){
  const note=selectedNote;
  if(!note || reviewChart!==chart)return;
  const result={};
  if(!erase){
    result.judgement=gradePicker.value;
    result.judgementTime=note.judgement ? judgeAt(note) : settlement(note);
    if(el('editTiming').value)result.timing=el('editTiming').value;
    if(tierPicker.value)result.breakScore=Number(tierPicker.value);
    if(note.videoTime!=null)result.videoTime=note.videoTime;
    normalizeJudgement(result);
    validateScore({brk:note.brk,...result});
  }
  rememberResult(note);
  reviewed.add(note);
  for(const field of resultFields)delete note[field];
  Object.assign(note,result);
  refreshChart();loadReview(true);
  el('editStatus').textContent=note.id+(erase?' 已撤销判定':' 已更新 · '+note.judgement);
}
el('saveNote').onclick=()=>editVerdict(false);
el('eraseNote').onclick=()=>editVerdict(true);
document.addEventListener('chartrefresh',()=>{
  if(sessionChart && sessionChart!==chart)resetSession();
  if(!el('review').open)return;
  if(reviewChart!==chart)loadReview();
  else if(!dirty && ['loss','direction'].includes(el('reviewFilter').value))loadReview(true);
  else if(selectedNote){
    // Keep the operator's selection stable while live observations arrive.
    const option=notePicker.selectedOptions[0];
    const label=reviewLabel(selectedNote);
    if(option.textContent===label)return;
    option.textContent=label;
    el('eraseNote').disabled=!selectedNote.judgement;
    if(!dirty)pickNote();
  }
});
