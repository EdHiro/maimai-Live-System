'use strict';
const regionLayer=el('regionLayer');
let frozenAt=0,dragRegion=null;
const withinUnit=v=>Math.max(0,Math.min(1,v));
function drawRegion(ctx,shape,label,color,scale,editing){
  if(!shape.length)return;
  const {width,height}=ctx.canvas;
  const pts=shape.map(p=>({x:p.x*width,y:p.y*height}));
  ctx.save();
  ctx.strokeStyle=color;ctx.lineWidth=2*scale;ctx.fillStyle=color;
  ctx.beginPath();ctx.moveTo(pts[0].x,pts[0].y);
  for(const p of pts.slice(1))ctx.lineTo(p.x,p.y);
  if(pts.length===4)ctx.closePath();
  ctx.stroke();
  if(editing)for(const p of pts){
    ctx.beginPath();ctx.arc(p.x,p.y,4*scale,0,Math.PI*2);ctx.fill();
  }
  ctx.font='bold '+12*scale+'px "Segoe UI",sans-serif';
  const size=Math.min(width,ctx.measureText(label).width+10*scale);
  const x=Math.max(0,Math.min(width-size,Math.min(...pts.map(p=>p.x))));
  const top=Math.min(...pts.map(p=>p.y));
  const y=top>=20*scale?top-20*scale:Math.min(height-19*scale,Math.max(...pts.map(p=>p.y))+2*scale);
  ctx.fillStyle='#090d14eb';ctx.fillRect(x,y,size,18*scale);
  ctx.fillStyle=color;ctx.fillText(label,x+4*scale,y+13*scale,size-6*scale);
  ctx.restore();
}
function drawSaved(ctx,scale,live){
  fieldMonitor.draw(ctx,scale,live);
  templates.forEach((t,i)=>{
    if(isColor(t) && !enabledColor(t))return;
    if(!live && (t===editingRegion || points.length && t.points.every((p,j)=>p===points[j])))return;
    const color=centerKinds.has(t.kind)?'#ffb95b':isColor(t)?'#74f590':'#5dd6ff';
    drawRegion(ctx,t.points,[i+1,t.kind,t.key].filter(Boolean).join(' · '),color,scale,false);
  });
}
function paintSample(){
  if(!frozen)return;
  if(preview.width!==frozen.width || preview.height!==frozen.height){
    preview.width=frozen.width;preview.height=frozen.height;
  }
  preview.hidden=false;
  const scale=preview.width/(preview.clientWidth||800);
  previewContext.putImageData(frozen,0,0);
  if(el('showRegions').checked)drawSaved(previewContext,scale,false);
  const label=[editingRegion?'编辑 '+(templates.indexOf(editingRegion)+1):'选区',el('sampleKind').value,el('sampleKey').value].filter(Boolean).join(' · ');
  drawRegion(previewContext,points,label,'#ffe052',scale,true);
  el('regionState').textContent='定格 '+frozenAt.toFixed(3)+' s · '+points.length+'/4 点'+(editingRegion?' · 编辑中':'');
}
function videoLayer(layer){
  // video uses object-fit:contain. Project into the active picture, excluding bars.
  const scale=Math.min(video.clientWidth/video.videoWidth,video.clientHeight/video.videoHeight);
  const w=video.videoWidth*scale,h=video.videoHeight*scale;
  if(!w||!h)return;
  const left=video.offsetLeft+(video.clientWidth-w)/2,top=video.offsetTop+(video.clientHeight-h)/2;
  Object.assign(layer.style,{left:left+'px',top:top+'px',width:w+'px',height:h+'px'});
  const width=Math.round(w*devicePixelRatio),height=Math.round(h*devicePixelRatio);
  if(layer.width!==width || layer.height!==height){layer.width=width;layer.height=height;}
  const ctx=layer.getContext('2d');
  ctx.clearRect(0,0,width,height);
  return ctx;
}
function drawLiveRegions(){
  fieldMonitor.drawTouches();
  regionLayer.hidden=!el('showLiveRegions').checked || video.hidden || !video.videoWidth || (!templates.length && !fieldMonitor.located());
  if(regionLayer.hidden)return;
  const ctx=videoLayer(regionLayer);
  if(ctx)drawSaved(ctx,devicePixelRatio,true);
}
function refreshRegions(){
  if(editingRegion && !templates.includes(editingRegion)){editingRegion=null;points=[];}
  el('saveSample').textContent=editingRegion?'更新标注':'保存模板';
  if(frozen)paintSample();else el('regionState').textContent='';
  drawLiveRegions();
}
function freezeRegion(){
  try{
    if(!video.srcObject)video.pause();
    frozen=frameImage(true);frozenAt=video.currentTime;
    frozenAnalysis=frameImage();
    points=[];editingRegion=null;
    if(fieldMonitor.active())fieldMonitor.previewField(frozenAnalysis);
    else refreshRegions();
    say('拖动框选或按顺时针点选四角，可拖动角点微调');
    return true;
  }catch(e){say(e.message);return false;}
}
function selectRegion(t){
  if(!frozen && !freezeRegion())return;
  editingRegion=t;points=t.points.map(({x,y})=>({x,y}));
  el('sampleKind').value=t.kind;el('sampleKey').value=t.key;
  if(t.kind==='开曲同步点')el('anchorTime').value=t.anchor;
  refreshRegions();preview.scrollIntoView({block:'nearest'});
}
el('freeze').onclick=freezeRegion;
el('newRegion').onclick=()=>{points=[];editingRegion=null;refreshRegions();};
el('undoPoint').onclick=()=>{points.pop();paintSample();};
el('showRegions').onchange=paintSample;
el('showLiveRegions').onchange=drawLiveRegions;
el('sampleKind').onchange=paintSample;el('sampleKey').oninput=paintSample;
video.addEventListener('resize',drawLiveRegions);
video.addEventListener('loadedmetadata',drawLiveRegions);
el('videoLayout').addEventListener('change',()=>requestAnimationFrame(drawLiveRegions));
const regionObserver=new ResizeObserver(()=>{paintSample();drawLiveRegions();});
regionObserver.observe(video);regionObserver.observe(preview);

function pointerPosition(e){
  const r=preview.getBoundingClientRect();
  return {x:withinUnit((e.clientX-r.left)/r.width),y:withinUnit((e.clientY-r.top)/r.height)};
}
preview.onpointerdown=e=>{
  if(e.button!==0 || dragRegion)return;
  const start=pointerPosition(e);
  const corner=points.findIndex(p=>Math.hypot((p.x-start.x)*preview.clientWidth,(p.y-start.y)*preview.clientHeight)<7);
  dragRegion={start,corner,prior:points.slice(),id:e.pointerId};
  preview.setPointerCapture(e.pointerId);
};
function dragTo(e){
  const d=dragRegion,p=pointerPosition(e);
  if(d.corner>=0)points[d.corner]=p;
  else if((!d.prior.length||d.prior.length===4) &&
    Math.abs(p.x-d.start.x)*preview.clientWidth>=3 && Math.abs(p.y-d.start.y)*preview.clientHeight>=3){
    const [x1,x2]=[p.x,d.start.x].sort((a,b)=>a-b),[y1,y2]=[p.y,d.start.y].sort((a,b)=>a-b);
    points=[{x:x1,y:y1},{x:x2,y:y1},{x:x2,y:y2},{x:x1,y:y2}];d.box=true;
  }
}
preview.onpointermove=e=>{
  if(dragRegion?.id!==e.pointerId)return;
  dragTo(e);paintSample();
};
preview.onpointerup=e=>{
  if(dragRegion?.id!==e.pointerId)return;
  dragTo(e);
  if(dragRegion.corner<0 && !dragRegion.box){
    if(points.length===4)points=[];
    points.push(pointerPosition(e));
  }
  dragRegion=null;paintSample();
};
preview.onlostpointercapture=e=>{
  if(dragRegion?.id!==e.pointerId)return;
  points=dragRegion.prior;dragRegion=null;paintSample();
};
