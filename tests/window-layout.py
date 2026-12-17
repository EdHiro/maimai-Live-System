"""Check the actual HUD layout while verdict cards accumulate in Edge."""
import json
from contextlib import ExitStack
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread, Event
from queue import Queue, Empty
import subprocess
import tempfile
from pathlib import Path
root=Path(__file__).resolve().parents[1]
html=(root/'index.html').read_text(encoding='utf-8').replace('<meta charset="utf-8">','<meta charset="utf-8"><script>window.onerror=(msg,url,line)=>fetch("/result",{method:"POST",body:JSON.stringify({msg,url,line})});</script>')
js="""<img hidden src="/wait"><script>
// Tests below explicitly step the HUD clock. Avoid starting another permanent
// animation loop per test frame in a headless browser.
window.requestAnimationFrame=()=>0;
const dims=()=>[document.querySelector('.screen'),video,document.querySelector('.panel')].map(e=>[e.offsetWidth,e.offsetHeight,e.offsetTop]);
video.hidden=false;
const outcomes=[];
for(const air of [false,true]){
 document.body.classList.toggle('air',air);
 chart.notes=Array.from({length:20},(_,i)=>({id:String(i),time:i+1,type:'TAP',judgement:i%2?'GREAT':'MISS',timing:i%2?'FAST':'LATE'}));
 refreshChart(); const steps=[];
 for(let val=0;val<=20;val++){
   demo=val;frame(performance.now());steps.push(dims());
   if(Number(el('count').textContent)!==val)throw Error('Expected '+val+' verdicts');
 }
 demo=0;frame(performance.now());steps.push(dims());
 outcomes.push({stable:steps.every(d=>JSON.stringify(d)===JSON.stringify(steps[0])),before:steps[0],after:steps[20]});
}
document.body.classList.remove('air');
const check=(ok,name)=>{if(!ok)throw Error(name)};
const out=document.createElement('output');out.id='layout-result';document.body.append(out);
(async()=>{
try{
  if(innerWidth>1300 && innerWidth<1450){
    const decoder=new OfflineAudioContext(1,1,fpRate),library=[];
    for(let i=0;i<3;i++){
      const audio=await decoder.decodeAudioData(await (await fetch('/audio'+i+'.mp3')).arrayBuffer());
      const pcm=new Float32Array(audio.length);
      for(let c=0;c<audio.numberOfChannels;c++){
        const ch=audio.getChannelData(c);
        for(let j=0;j<pcm.length;j++)pcm[j]+=ch[j]/audio.numberOfChannels;
      }
      library.push({pcm,index:indexAudio(pcm)});
    }
    let seed=777;
    const noise=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/2147483648-1);
    for(const [i,track] of library.entries()){
      const start=fpRate*28+139,clip=track.pcm.slice(start,start+6*fpRate);
      const rms=Math.sqrt(clip.reduce((s,x)=>s+x*x,0)/clip.length);
      for(const mode of ['clean','noise','gap']){
        const audio=clip.map((x,j)=>mode==='clean'?x:mode==='gap' && j>13000 && j<25000?0:
          .4*(x+rms*(.55*noise()+.65*Math.sin(j*2*Math.PI*710/fpRate))));
        const frames=[];
        for(let j=0;j+fpSize<=audio.length;j+=fpHop)frames.push({
          time:4+(start+j+fpSize/2)/fpRate+.012*noise(),hashes:frameHashes(audio,j)});
        const hit=identifyAudio(library,frames);
        check(hit?.track===track && Math.abs(hit.offset-4)<.03,'audio '+i+' '+mode+' '+hit?.offset);
        if(mode==='clean')check(identifyAudio([track,{index:track.index}],frames)===null,'ambiguous duplicate track');
      }
    }
  }
  check(typeof breakWindow==='function' && typeof goldGrade==='function','recognition helpers loaded');
  const allowGold=breakWindow([{time:1,key:'1',brk:true},{time:1,key:'2'}],1);
  check(allowGold('1') && !allowGold('2'),'BREAK window after browser startup');
  const stage=document.querySelector('.broadcast');
  const rect=selector=>document.querySelector(selector).getBoundingClientRect();
  const overlap=(a,b)=>Math.min(rect(a).right,rect(b).right)-Math.max(rect(a).left,rect(b).left);
  fitMonitor();fitWelcome();
  outcomes[0].layout=[innerWidth,innerHeight,rect('.broadcast').bottom,rect('.transport').bottom];
  check(rect('.transport').bottom<=innerHeight,'playback outside monitor');
  check(document.documentElement.scrollWidth<=innerWidth,'horizontal scrolling');
  check(overlap('.overlay','#video')<=0,'covered video');
  check(getComputedStyle(video).objectFit==='contain','video must not crop');
  const select=(id,value)=>{el(id).value=value;el(id).onchange()};
  const splitWidth=rect('#video').width;
  select('videoLayout','overlay');
  check(rect('#video').width>splitWidth && overlap('.overlay','#video')>0,'overlay mode');
  select('videoLayout','clean');
  check(rect('.overlay').width===0 && rect('#video').width>splitWidth,'clean mode');
  select('videoLayout','beside');
  select('previewSize','width');
  check(Math.abs(rect('.broadcast').width-rect('main').width)<1,'width mode');
  select('previewSize','fit');
  el('editWelcome').value='WWW欢迎'.repeat(12);el('editWelcome').oninput();frame(performance.now());
  for(const air of [true,false]){
    document.body.classList.toggle('air',air);fitWelcome();
    check(overlap('.headline-title','#greeting')<=0 && overlap('#channel','#greeting')<=0,'banner collision');
    check(rect('.broadcast').bottom<=innerHeight+.5 && rect('.broadcast').left>=-.5,'viewport bounds');
    check(rect('.screen').right<rect('aside').left && rect('.screen').bottom<rect('.ribbon').top,'panel collision');
  }
  const fits=e=>e.scrollWidth<=e.clientWidth+1 && (e.id==='ceiling'||e.scrollHeight<=e.clientHeight+1);
  check(Math.abs(stage.offsetHeight-stage.offsetWidth*9/16)<1,'16:9 stage');
  for(const e of [el('ceiling'),document.querySelector('.achievement')]){
    check(fits(e),[e.className,e.id,e.scrollWidth,e.clientWidth,e.scrollHeight,e.clientHeight].join(' '));
  }
  check(!el('comments').hidden && el('ranking').children.length===5,'sample content');
  source='test';updateSourceChart();frame(performance.now());
  check(!chart.notes.length && el('ceiling').textContent==='—' && el('title').textContent==='等待谱面','waiting for chart');
  check(el('comments').hidden && !el('distribution').hidden && !el('ranking').children.length,'no demo ranks or chat');
  source='';updateSourceChart();
  chart=openMaidata('&title=Demo\\n&artist=Artist\\n&lv_5=14+\\n&inote_5=(180){4}1,2,E').parse('5');
  refreshChart();frame(performance.now());
  check(el('title').textContent==='Demo' && el('artist').textContent==='Artist' && el('rating').textContent==='14+','simai metadata');
  check(el('beatCount').value==='4' && el('beatBpm').value==='180','read count-in settings');
  source='fixture';
  el('firstClick').click();
  check(Math.abs(offset()-4/3)<.001 && hasBeatLock() && calibrated,'mark start of four beats');
  counting=true;clicks.clear();
  Object.defineProperty(video,'paused',{value:false,configurable:true});
  Object.defineProperty(video,'currentTime',{value:0,writable:true,configurable:true});
  const pulseTrack=new Float32Array(96000);
  for(let i=0;i<4;i++)for(let m=0;m<800;m++)pulseTrack[9600+16000*i+m]=.5*Math.sin(m*.15);
  for(let i=0;i<pulseTrack.length;i+=4096){
    const block=pulseTrack.subarray(i,i+4096);
    video.currentTime=(i+block.length)/48000;
    consume({inputBuffer:{sampleRate:48000,getChannelData:()=>block}});
  }
  check(!counting && Math.abs(offset()-(.2+4/3))<.006 && sessionOffset===offset(),'audio countdown clock');
  delete video.currentTime;delete video.paused;
  source='';el('offset').value=0;resetCountSource();
  el('pcStart').click();frame(performance.now());
  check(el('remaining').textContent==='12:00','PC start');
  el('pcStop').click();
  chart.notes=[{id:'a',type:'TAP',time:1,brk:true},{id:'b',type:'TAP',time:2}];
  demo=1.5;refreshChart();
  el('review').open=true;el('reviewFilter').value='missing';el('reviewNow').click();
  check(el('reviewNote').length===1,'missing filter');
  el('editGrade').value='PERFECT';el('editGrade').onchange();
  el('editTier').value='2550';el('editTiming').value='LATE';el('saveNote').click();
  frame(performance.now());
  check(el('ceiling').textContent==='100.7500%' && el('lateTotal').textContent==='1','break tier');
  el('reviewFilter').value='loss';el('reviewNow').click();
  check(el('reviewNote').value==='a','loss filter');
  el('editGrade').value='CRITICAL PERFECT';el('editGrade').onchange();el('saveNote').click();
  frame(performance.now());
  check(el('count').textContent==='0' && el('lateTotal').textContent==='0' && el('ceiling').textContent==='101.0000%','correction');
  el('reviewFilter').value='all';el('reviewNow').click();el('eraseNote').click();
  frame(performance.now());check(el('earned').textContent==='0.0000%','erase grade');
  commit(chart.notes[0],{grade:'CP/P',time:1,chartTime:1});
  frame(performance.now());
  check(el('earned').textContent==='83.8333–84.3333%' && el('count').textContent==='0','uncertain gold score');
  el('reviewFilter').value='gold';el('reviewNow').click();
  check(el('reviewNote').length===1 && el('editTiming').disabled && el('tierLabel').hidden,'gold review');
  el('editGrade').value='PERFECT';el('editGrade').onchange();el('editTier').value='2500';el('saveNote').click();
  frame(performance.now());
  check(el('breakLoss').textContent==='1' && el('ceiling').textContent==='100.5000%','gold correction');
  el('reviewFilter').value='all';el('reviewNow').click();el('eraseNote').click();
  const corners=[{x:0,y:0},{x:1,y:0},{x:1,y:1},{x:0,y:1}];
  frozen=new ImageData(64,32);points=corners.slice();
  el('sampleKind').value='反馈颜色';el('sampleKey').value='1';el('saveSample').click();
  check(templates[0].kind==='反馈颜色' && hasGrades(),'uniform color region');
  const digits=document.createElement('canvas');digits.width=192;digits.height=36;
  const ink=digits.getContext('2d',{willReadFrequently:true});
  function renderDigits(value){
    ink.fillStyle='#161222';ink.fillRect(0,0,192,36);
    ink.font='bold 34px Arial';ink.fillStyle='#ffdf88';
    [...value].forEach((letter,i)=>ink.fillText(letter,i*24+1,30));
    return ink.getImageData(0,0,192,36);
  }
  frozen=renderDigits('101.0000');el('sampleKind').value='中央达成率（倒扣）';
  el('centerValue').value='';el('saveSample').click();
  check(templates[1]?.glyphs.length===0 && el('visionState').textContent.includes('101.0000%'),'empty label calibration '+el('visionState').textContent);
  const blankProfile={...templates[1],kind:'中央百分比（自动）'};
  for(const text of ['100.9750','99.2486','97.5312','+1.0000','-0.0055','0.0000','98.7384']){
    const value=readCenter(renderDigits(text),blankProfile);
    check(value===Math.round(Number(text)*10000),'unlabelled '+text+' got '+value);
  }
  check(readCenter(renderDigits('358'),{...blankProfile,kind:'中央 DX 分（累加）'})===358,'unlabelled DX');
  check(readCenter(renderDigits('142.0000'),blankProfile)===null,'invalid percentage');
  check(readCenter(renderDigits('99.12'),blankProfile)===null,'incomplete percentage');
  check(readCenter(new ImageData(192,36),blankProfile)===null,'blank rejected without labels');
  const failures=[];
  for(const font of ['bold 30px Arial','900 30px "Segoe UI"','bold 29px Verdana','bold 27px Tahoma']){
    for(const text of ['100.9723','99.4865','97.5312','+1.0000','-0.0255','0.0000','98.7384','100.3456%']){
      ink.fillStyle='#171426';ink.fillRect(0,0,192,36);
      ink.fillStyle='#ffc565';ink.font=font;
      ink.fillText(text,6,29);
      const value=readCenter(ink.getImageData(0,0,192,36),blankProfile);
      if(value!==Math.round(parseFloat(text)*10000))failures.push([font,text,value]);
    }
  }
  check(!failures.length,'compact scores '+JSON.stringify(failures));
  el('centerValue').value='101.0000';el('saveSample').click();
  check(templates[1]?.glyphs.length===7,'center train '+el('visionState').textContent);
  check(readCenter(frozen,templates[1])===1010000,'central 101.0000');
  frozen=renderDigits('100.9755');el('centerValue').value='100.9755';el('saveSample').click();
  check(readCenter(renderDigits('100.9750'),templates[1])===1009750,'central recombination');
  check(readCenter(new ImageData(192,36),templates[1])===null,'blank rejected');
  el('centerLag').value='28';
  el('displayLag').value='53';saveProfile();
  const savedProfile=readCameraProfile(JSON.parse(localStorage.getItem(profileKey)));
  templates.length=0;applyProfile(savedProfile);
  check(templates[0].kind==='反馈颜色' && templates[0].key==='1' && el('displayLag').value==='53','profile recovery');
  check(readCenter(frozen,templates[1])===1009755 && el('centerLag').value==='28','restore digits');
  const autoRegion={...templates[1],kind:'中央百分比（自动）'};
  check(readCenter(renderDigits('+1.0000'),autoRegion)===10000,'signed positive border');
  check(readCenter(renderDigits('-0.0055'),autoRegion)===-55,'signed negative border');
  check(readCenter(renderDigits('101.0000'),{...autoRegion,glyphs:[]})===1010000,'automatic digits');
  await new Promise((resolve,reject)=>{
    const reader=new MeterReader((time,region,value)=>{
      try{
        check(reader.worker && !reader.disabled,'worker did not start');
        check(time===2.06 && value===1009750,'stale or out of order OCR result');
        reader.worker.terminate();resolve();
      }catch(error){reject(error);}
    },()=>{});
    reader.submit(1,autoRegion,corners,renderDigits('101.0000'));
    reader.reset();
    reader.submit(2,blankProfile,corners,renderDigits('100.9755'));
    reader.submit(2.06,blankProfile,corners,renderDigits('100.9750'));
  });
  let synchronous=null;
  const fallback=new MeterReader((time,region,value)=>{synchronous=value},()=>{});
  fallback.disabled=true;fallback.submit(2,autoRegion,corners,renderDigits('100.9750'));
  check(synchronous===1009750,'synchronous fallback');
  async function loadFrame(file){
    const raw=new Uint8Array(await (await fetch(file)).arrayBuffer());
    const header=new DataView(raw.buffer);
    const frame=new ImageData(header.getUint32(0,true),header.getUint32(4,true));
    for(let i=8,j=0;i<raw.length;i+=3,j+=4){
      frame.data.set(raw.subarray(i,i+3),j);frame.data[j+3]=255;
    }
    return frame;
  }
  async function verifyFrame(file,points,expected){
    const frame=await loadFrame(file);
    const profile={...blankProfile,points};
    check(readCenter(frame,profile)===expected,file+' calibration preview');
    await new Promise((resolve,reject)=>{
      const reader=new MeterReader((time,region,value)=>{
        reader.worker?.terminate();
        if(reader.disabled || value!==expected)reject(Error(file+' worker result '+value));
        else resolve();
      },()=>{});
      reader.submit(3,profile,points,frame);
    });
  }
  await verifyFrame('/gold.rgb',corners,1009456);
  await verifyFrame('/angle.rgb',[[30,76],[199,24],[206,74],[39,127]].map(([x,y])=>({x:x/240,y:y/150})),1010000);
  const camera=await loadFrame('/screen.rgb');
  if(innerWidth>1300 && innerWidth<1450)await new Promise((resolve,reject)=>{
    const task=new Worker('hand-worker.js');
    const timer=setTimeout(()=>reject(Error('hand worker timeout')),20000);
    task.onerror=e=>reject(Error('hand worker '+e.message));
    task.onmessage=({data})=>{
      if(data.ready)return task.postMessage({width:camera.width,height:camera.height,pixels:camera.data,id:1,time:1});
      clearTimeout(timer);task.terminate();
      if(!Array.isArray(data.hands))reject(Error('hand tracking '+data.error));
      else resolve();
    };
  });
  const field=await new Promise((resolve,reject)=>{
    const task=new Worker('field-worker.js');
    task.onmessage=ev=>{task.terminate();resolve(ev.data)};
    task.onerror=ev=>reject(Error(ev.message));
    task.postMessage({image:camera});
  });
  check(field && Math.abs(field.x-390)<4,'playfield worker');
  await slideVerdict.ready;
  const slideFailures=[];
  const endKeys=playfield.geometry(field);
  const projected=document.createElement('canvas');
  projected.width=960;projected.height=540;
  const screenInk=projected.getContext('2d',{willReadFrequently:true});
  const targetKeys=playfield.geometry({x:451,y:270,xx:240,yy:240,xy:0,dx:0,dy:0,
    phase:7,width:960,height:540,direct:true});
  let endpointIndex=0;
  const banner=document.createElement('canvas');banner.width=168;banner.height=132;
  const slideInk=banner.getContext('2d',{willReadFrequently:true});
  for(const item of slideVerdict.catalog){
    const img=item.image;
    check(img && item.refs?.length,'Missing SLIDE template '+item.file);
    slideInk.fillStyle='#191924';slideInk.fillRect(0,0,168,132);
    slideInk.imageSmoothingQuality='high';
    const w=Math.round(img.width/5),h=Math.round(img.height/5);
    slideInk.drawImage(img,Math.floor((168-w)/2),Math.floor((132-h)/2),w,h);
    const rgba=slideInk.getImageData(0,0,168,132).data;
    const rgb=rgba.filter((_,i)=>i%4!==3);
    const hit=slideVerdict.recognize(rgb,168,132);
    if(hit?.grade!==item.grade || hit?.timing!==item.timing || hit?.score<.92)
      slideFailures.push([item.file,hit]);
    const ordinary=slideVerdict.recognize(rgb,168,132,false,false);
    const path={key:'2',type:'SLIDE',time:.6,duration:.4,brk:goldGrade(item.grade)};
    const tracker=slideVerdict.tracker();
    const scan=t=>tracker.scan(null,endKeys,[path],t,false,()=>rgb);
    check(!scan(.99).events.length && scan(1.02).events[0]?.target===path &&
      !scan(1.05).events.length,'slide endpoint '+item.file);
    if(item.timing){
      const delayed=slideVerdict.tracker();
      const onset=1+(item.timing==='FAST'?-1:1)*({GREAT:.35,GOOD:.5,MISS:.60})[item.grade];
      const at=t=>delayed.scan(null,endKeys,[path],t,false,()=>rgb).events;
      check(!at(onset).length && at(onset+.033)[0]?.target===path,'offset endpoint '+item.file);
    }
    check(goldGrade(item.grade)?ordinary===null:ordinary?.grade===item.grade,'ordinary slide '+item.file);
    const note={type:'SLIDE',slideShape:item.shape,judgement:item.grade,timing:item.timing,brk:item.brk};
    check(slideVerdict.art(note)===item && verdictBadge(note).height===120,'slide art '+item.file);
    check(verdictBadge(note).width===Math.ceil(120*img.width/img.height),'slide aspect '+item.file);
    const key=targetKeys[endpointIndex++%8];
    screenInk.fillStyle='#191924';screenInk.fillRect(0,0,960,540);
    screenInk.save();screenInk.translate(key.center.x*960,key.center.y*540);
    screenInk.rotate(key.angle+Math.PI/2);
    screenInk.drawImage(img,-img.width/4,-img.height/4,img.width/2,img.height/2);
    screenInk.restore();
    const sourcePixels=screenInk.getImageData(0,0,960,540);
    const actual=slideVerdict.recognize(samplePatch(sourcePixels,key.banner,168,132,key,3),168,132);
    if(actual?.grade!==item.grade || actual.score<.92 || actual.timing && actual.timing!==item.timing)
      slideFailures.push(['projected',item.file,actual]);
  }
  check(!slideFailures.length,'SLIDE detection '+JSON.stringify(slideFailures));
  const savedTemplates=templates.splice(0),prevFrame=frozen;
  const outline=new Image();
  outline.src='/outline.png';
  await outline.decode();
  const game=document.createElement('canvas');
  game.width=game.height=540;
  const gc=game.getContext('2d',{willReadFrequently:true});
  gc.fillStyle='#1b2843';gc.fillRect(0,0,540,540);
  const noRing=gc.getImageData(0,0,540,540);
  gc.globalAlpha=.35;gc.drawImage(outline,0,0,540,540);
  const direct=gc.getImageData(0,0,540,540);
  fieldMonitor.clear();
  fieldMonitor.scan(direct,0,0,true);
  for(let n=0;n<100 && !fieldMonitor.located();n++)await new Promise(resolve=>setTimeout(resolve,20));
  check(fieldMonitor.located() && el('fieldStatus').textContent.includes('内录判定线已定位'),'automatic direct recording worker');
  check(fieldMonitor.scan(direct,.1,0,true).regions.every(r=>r.touch) && el('lampControl').hidden,'no physical buttons on recordings');
  check(el('fieldStatus').textContent.includes('34 个触区'),'automatic direct touch overlay');
  fieldMonitor.draw(gc,1,true);
  fieldMonitor.scan(noRing,.2,0,true);fieldMonitor.scan(noRing,.55,0,true);
  check(!fieldMonitor.located(),'recording scene change');
  frozenAnalysis=frozen=noRing;
  select('fieldMode','direct');
  check(fieldMonitor.direct() && fieldMonitor.located() && el('fieldStatus').textContent.includes('估算'),'hidden line uses provisional geometry');
  el('sampleKind').value='反馈颜色';
  check(!el('sampleKind').selectedOptions[0].disabled,'direct touch feedback option');
  points=corners.slice();el('sampleKey').value='1';el('saveSample').click();
  check(!templates.length,'physical feedback rejected on direct video');
  el('sampleKey').value='C2';el('saveSample').click();
  check(templates.length===1 && enabledColor(templates[0]) && readCameraProfile(cameraProfile()).samples[0].key==='C2','manual direct touch feedback');
  templates.length=0;
  fieldMonitor.draw(gc,1,false);
  points=[{x:.1,y:.1},{x:.9,y:.1},{x:.9,y:.9},{x:.1,y:.9}];
  el('setDirectBounds').click();
  const fixed=readCameraProfile(cameraProfile());
  check(fixed.field.mode==='direct' && fixed.field.bounds[2]===.9 && el('fieldStatus').textContent.includes('固定'),'manual direct grid');
  el('clearDirectBounds').click();
  check(!fieldMonitor.bounds(),'clear fixed grid');
  applyProfile(fixed);
  check(fieldMonitor.bounds()[0]===.1 && fieldMonitor.scan(noRing,.8,0,true).regions.length===0,'restore hidden grid');
  const savedChart=chart;
  chart={title:'contact fixture',notes:[{id:'zone',key:'B2',type:'TOUCH',time:1}]};
  Object.defineProperty(video,'videoWidth',{value:540,configurable:true});
  Object.defineProperty(video,'videoHeight',{value:540,configurable:true});
  const touchFrame=new ImageData(noRing.data.slice(),540,540);
  const region=fieldMonitor.scan(noRing,.94,0,true).regions.find(z=>z.key==='B2');
  check(region,'zone available');
  for(let y=-13;y<=13;y++)for(let x=-13;x<=13;x++)
    touchFrame.data.set([235,100,172],4*((Math.round(region.center.y*540)+y)*540+Math.round(region.center.x*540)+x));
  fieldMonitor.scan(touchFrame,1,0,true);
  fieldMonitor.scan(touchFrame,1.04,0,true);
  const layer=el('touchLayer');
  check(!layer.hidden && el('contactStatus').textContent.includes('B2'),'contact highlighted');
  check(layer.getContext('2d').getImageData(region.center.x*layer.width,region.center.y*layer.height,1,1).data[3]>0,'polygon filled');
  el('showTouches').click();check(layer.hidden,'turn off touch overlay');el('showTouches').click();
  fieldMonitor.scan(noRing,1.21,0,true);
  check(layer.hidden && !chart.notes[0].judgement,'release without grading');
  chart.notes=[{id:'centre',key:'C',type:'TOUCH',time:1.48}];
  const centreZone=fieldMonitor.scan(noRing,1.42,0,true).regions.find(z=>z.key==='C');
  const halfFrame=new ImageData(noRing.data.slice(),540,540);
  const [tl,tr,,bl]=centreZone.area;
  for(let y=.31;y<.69;y+=.007)for(let x=.68;x<.97;x+=.007){
    const px=Math.round(540*(tl.x+x*(tr.x-tl.x)+y*(bl.x-tl.x)));
    const py=Math.round(540*(tl.y+x*(tr.y-tl.y)+y*(bl.y-tl.y)));
    halfFrame.data.set([251,198,30],4*(py*540+px));
  }
  fieldMonitor.scan(halfFrame,1.46,0,true);
  check(layer.hidden,'single-frame gold flash');
  fieldMonitor.scan(halfFrame,1.50,0,true);
  check(!layer.hidden && el('contactStatus').textContent.endsWith(' C'),'unified centre contact');
  for(const side of [-1,1]){
    const px=centreZone.center.x+side*(tr.x-tl.x)*.31;
    check(layer.getContext('2d').getImageData(px*layer.width,centreZone.center.y*layer.height,1,1).data[3]>0,
      'both centre halves highlighted');
  }
  check(chart.notes[0].key==='C' && !chart.notes[0].judgement,'contact overlay leaves chart alone');
  fieldMonitor.scan(noRing,1.65,0,true);
  check(layer.hidden,'centre contact released');
  chart=savedChart;
  frozenAnalysis=frozen=null;
  select('fieldMode','auto');
  check(!el('lampControl').hidden && !fieldMonitor.bounds(),'return to auto');
  frozenAnalysis=frozen=camera;
  el('findField').click();
  check(fieldMonitor.located() && el('fieldStatus').textContent.includes('8 键'),'camera registration');
  check(el('fieldStatus').textContent.includes('34 个触区'),'fixed camera touch overlay');
  fieldMonitor.draw(gc,1,false);
  check(el('fieldEvents').textContent.includes('TAP'),'visible notes');
  check(!templates.length,'automatic regions leaked into saved profile');
  select('fieldMode','pov');
  check(fieldMonitor.located() && !fieldMonitor.direct() && el('fieldStatus').textContent.includes('34 个触区'),'first-person camera');
  check(readCameraProfile(cameraProfile()).field.mode==='pov','first-person profile');
  fieldMonitor.draw(gc,1,false);
  fieldMonitor.scan(camera,1,0,true);
  fieldMonitor.draw(gc,1,true);
  select('fieldMode','auto');
  el('fieldRotation').value=3;el('fieldRotation').dispatchEvent(new Event('change'));
  check(readCameraProfile(cameraProfile()).field.rotation===3,'rotation recovery');
  el('fieldRotation').value=0;el('fieldRotation').dispatchEvent(new Event('change'));
  check(readCameraProfile({version:1,displayLag:0,samples:[]}).field.enabled,'old profile compatibility');
  el('autoField').click();
  check(!fieldMonitor.located(),'automatic region cleanup');
  frozenAnalysis=null;frozen=prevFrame;templates.push(...savedTemplates);el('autoField').click();
  // Mixed-size pale strokes, a light decimal, and unseen fractional digits.
  const counter=document.createElement('canvas');
  counter.width=204;counter.height=56;
  const pen=counter.getContext('2d');
  for(const text of ['100.9456','100.3218','99.8572']){
    pen.fillStyle='#302738';pen.fillRect(0,0,204,56);
    pen.lineWidth=3;pen.strokeStyle='#f5e9c5';pen.fillStyle='#c4ab62';
    const [whole,fraction]=text.split('.');
    pen.font='900 52px Arial';
    for(let i=0;i<whole.length;i++){
      const x=99-(whole.length-i)*32;
      pen.strokeText(whole[i],x,47);pen.fillText(whole[i],x,47);
    }
    pen.strokeText('.',98,47);pen.fillText('.',98,47);
    pen.font='900 36px Arial';
    for(let i=0;i<4;i++){
      pen.strokeText(fraction[i],116+i*22,47);pen.fillText(fraction[i],116+i*22,47);
    }
    const result=readCenter(pen.getImageData(0,0,204,56),blankProfile);
    check(result===Math.round(Number(text)*10000),'mixed gold '+text+' got '+result);
  }
  let rejected=false;
  try{readCameraProfile({...savedProfile,samples:[{}]})}catch{rejected=true}
  check(rejected && templates.length===2,'invalid template guard');
  el('vision').open=true;
  el('sampleList').querySelector('button').click();
  check(editingRegion===templates[0] && points.length===4,'select saved region');
  el('newRegion').click();
  preview.setPointerCapture=()=>{};
  const gesture=(type,x,y)=>{
    const r=preview.getBoundingClientRect();
    preview.dispatchEvent(new PointerEvent('pointer'+type,{pointerId:7,clientX:r.left+x*r.width,clientY:r.top+y*r.height}));
  };
  gesture('down',.1,.15);gesture('move',.7,.85);gesture('up',.7,.85);
  check(points.length===4 && Math.abs(points[1].x-.7)<.01,'drag selection');
  gesture('down',.7,.15);gesture('up',.65,.25);
  check(Math.abs(points[1].y-.25)<.01,'perspective handle');
  el('sampleKey').value='2';el('saveSample').click();
  const rawPatch=samplePatch(frozen,points);
  check(templates.length===3 && templates[2].pixels.every((n,i)=>n===rawPatch[i]),'unpainted sample');
  el('sampleList').lastChild.querySelector('button').click();
  el('sampleKey').value='3';el('saveSample').click();
  check(templates.length===3 && templates[2].key==='3','update region in place');
  el('undoPoint').click();check(points.length===3,'undo corner');
  Object.defineProperty(video,'videoWidth',{value:1920,configurable:true});
  Object.defineProperty(video,'videoHeight',{value:1080,configurable:true});
  el('showLiveRegions').checked=true;drawLiveRegions();
  check(!el('regionLayer').hidden && Math.abs(rect('#regionLayer').width/rect('#regionLayer').height-16/9)<.01,'contained annotation geometry');
  check(Math.abs(rect('#regionLayer').top+rect('#regionLayer').height/2-rect('#video').top-rect('#video').height/2)<2,'vertical centering');
  document.body.classList.add('air');check(!el('regionLayer').offsetWidth,'clean broadcast');
  document.body.classList.remove('air');
  pending({time:1,grade:'GOOD',score:.9},[{note:chart.notes[0]}]);
  check(pendingCount===1,'review queue');
  el('pendingEvents').querySelector('button').click();
  check(pendingCount===0 && chart.notes[0].judgement==='GOOD','manual commit');
  estimateReport({mode:'loss',delta:123},'达成率估算','',[{text:'TAP',note:chart.notes[1]}],2);
  el('centerEstimate').querySelector('button').click();
  check(el('reviewNote').value==='b','open candidate in review');
  chart.notes=[{id:'long',type:'HOLD',key:'4',time:1,duration:2,judgementTime:3,judgement:'GOOD',estimated:true}];
  demo=3.6;refreshChart();frame(performance.now());
  check(markers.some(m=>m.n.id==='long' && m.n.time===3),'long note marker at settlement');
  check(el('events').textContent.includes('键 4') && el('events').textContent.includes('HOLD'),'loss detail');
  // Two equally weighted notes fall on the same frame. The total can be
  // known even if attributing the loss to a key would be a guess.
  resetEdges();el('offset').value=0;el('centerLag').value=0;el('borderRank').value='';
  chart.notes=[{id:'l',type:'TAP',key:'1',time:1},{id:'r',type:'TAP',key:'2',time:1},
    {id:'last',type:'HOLD',key:'3',time:1.1,duration:.9}];
  refreshChart();
  function sendReading(region,text,start,n=12){
    const value=readCenter(renderDigits(text),region);
    check(value===Math.round(Number(text)*10000),'HUD OCR input '+text);
    for(let i=0;i<n;i++)processMeter(demo=start+i/30,region,value);
    frame(performance.now());
  }
  const scoreIs=(main,earned,where)=>check(el('ceiling').textContent===main && el('earned').textContent===earned,
    where+' '+el('ceiling').textContent+' / '+el('earned').textContent);
  sendReading(blankProfile,'100.0000',.6);
  sendReading(blankProfile,'95.0000',1);
  scoreIs('95.0000%','45.0000%','ambiguous loss reaches both displays');
  check(displayedScore===2 && !chart.notes.some(n=>n.judgement) && el('scoreBasis').textContent.includes('倒扣'),'no invented verdicts');
  sendReading(blankProfile,'91.0000',1.4,2);
  scoreIs('95.0000%','45.0000%','reject unstable change');
  sendReading(blankProfile,'95.0000',2);
  scoreIs('95.0000%','95.0000%','flat total advances on HOLD tail');
  el('recordSong').click();
  check(el('showStatus').textContent.includes('待定失分'),'unconfirmed screen total cannot be recorded');
  resetEdges();frame(performance.now());
  scoreIs('100.0000%','100.0000%','reset clears screen totals, ordinary defaults remain');
  sendReading({...blankProfile,kind:'中央达成率（累加）'},'45.0000',1);
  scoreIs('95.0000%','45.0000%','earned to ceiling');
  el('borderRank').value='SS';
  sendReading({...blankProfile,kind:'中央目标差值（倒扣）'},'-4.0000',1);
  scoreIs('95.0000%','45.0000%','signed target conversion');
  check(el('scoreBasis').textContent.includes('SS 差值'),'rank source label');
  demo=1.99;frame(performance.now());
  scoreIs('100.0000%','50.0000%','stale score expires before HOLD settlement');
  resetEdges();el('borderRank').value='';
  chart.notes=[{id:'default',type:'TAP',time:1,brk:true}];refreshChart();
  sendReading(blankProfile,'101.0000',.6,24);
  scoreIs('101.0000%','101.0000%','default break');
  check(el('coverage').textContent.includes('默认满分 1') && !el('gradeCounts').textContent.includes('CRITICAL PERFECT'),'provisional CP excluded from losses');
  el('showStatus').textContent='';el('recordSong').click();
  check(el('showStatus').textContent.includes('待定失分'),'provisional CP cannot finalize a song');
  select('reviewFilter','default');
  check(el('reviewNote').value==='default' && el('editGrade').value==='CRITICAL PERFECT','default CP review');
  select('editGrade','GOOD');el('saveNote').click();frame(performance.now());
  check(!chart.notes[0].assumedCritical && el('count').textContent==='1','manual override of provisional CP');
  scoreIs('40.3000%','40.3000%','confirmed break overrides screen');
  resetEdges();el('displayLag').value=0;
  chart.notes=[{id:'tap',type:'TAP',key:'1',time:1},{id:'hold',type:'HOLD',key:'5',time:.5,duration:.5}];
  refreshChart();
  sendReading(blankProfile,'100.0000',.6);
  queueVerdict({grade:'GOOD',key:'',time:1,chartTime:1,lag:0,detected:1.02,color:true,score:.97});
  flushGrades(1.2,.16);
  check(pendingCount===1,'GOOD needs a key before score change');
  sendReading(blankProfile,'66.6666',1);
  check(pendingCount===0 && chart.notes[1].judgement==='GOOD' && !chart.notes[0].judgement,'resolve hold by grade and loss');
  check(el('events').textContent.includes('键 5') && el('centerEstimate').textContent.includes('画面判定匹配'),'HUD resolved loss');
  scoreIs('66.6666%','66.6666%','matched hold loss');
  resetSession();
  chart.notes=[
    {id:'loss',type:'TAP',time:1,judgement:'GREAT',timing:'LATE'},
    {id:'quiet',type:'TAP',time:1.1,judgement:'PERFECT',timing:'FAST',loss:true},
    {id:'cp',type:'TOUCH',time:1.2,judgement:'CRITICAL PERFECT'},
    {id:'auto',type:'TOUCH_HOLD',time:1.3,duration:.7}
  ];
  demo=1.6;refreshChart();frame(performance.now());
  scoreIs('96.0000%','56.0000%','full credit at settlement only');
  check(el('count').textContent==='1' && el('lateTotal').textContent==='1' && el('fastTotal').textContent==='0','loss-only directions');
  check(el('latest').querySelector('canvas').getAttribute('aria-label').includes('GREAT'),'ordinary gold does not overwrite latest loss');
  let exported;
  downloadJson=(_,rows)=>exported=rows;
  el('exportEvents').click();
  check(exported.length===1 && exported[0].noteId==='loss','export only losses');
  demo=2.1;frame(performance.now());
  scoreIs('96.0000%','96.0000%','default touch hold full credit');
  el('recordSong').click();
  check(el('showStatus').textContent.includes('估算'),'defaults disclosed on recording');
  demo=.9;frame(performance.now());
  scoreIs('100.0000%','0.0000%','rewind removes losses and defaults');
  check(el('count').textContent==='0' && el('latest').textContent==='—','rewind clears badges');
  {
    const fixture=(type,pattern)=>{
      const song=openMaidata('&title=['+type+'] Test\\n&artist=A\\n&inote_5=(120){4}'+pattern+',E\\n&inote_4=(120){4}1,1,1,1,1,1,1,1,E');
      return {song,dir:type,levels:new Map(song.levels.map(i=>[i,song.parse(i)]))};
    };
    const st=fixture('ST','1,2,3,4,5,6,7,8'),dx=fixture('DX','8,7,6,5,4,3,2,1');
    tracks.push(st,dx);
    source='camera';musicSync.on=true;
    const hit=lastHit={track:st,offset:2,variants:[{track:st,offset:2},{track:dx,offset:3}]};
    resolveDifficulty(hit);
    check(!musicSync.locked && difficultyPicker.options.length===5,'multiple editions await visual evidence');
    for(const n of dx.levels.get('5').notes)chartCheck.current().observe(n,3+n.time);
    chartCheck.update(7);
    resolveDifficulty(hit);frame(performance.now());
    check(musicSync.locked && chart.chartType==='DX' && selectedLevel==='5' && offset()===3,'lock matching edition and level');
    check(!el('edition').hidden && el('edition').textContent==='DX' && el('compareStatus').textContent.includes('8/8'),'show edition and evidence');
    stopListening('');
    el('compareChart').click();
    for(const n of dx.levels.get('4').notes)chartCheck.current().observe(n,3+n.time);
    chartCheck.update(7);
    check(selectedLevel==='5' && el('compareStatus').textContent.includes('EXPERT'),'manual comparison preserves selection');
    el('compareChart').click();video.dispatchEvent(new Event('seeking'));
    check(!chartCheck.current(),'discard comparison on seek');
  }
  out.textContent=JSON.stringify(outcomes);
}catch(error){out.textContent=JSON.stringify({error:String(error),stack:error.stack});}
fetch('/result',{method:'POST',body:out.textContent});
})();
</script>"""

responses=Queue()
finished=Event()
assets={'/'+f.name:f for f in root.iterdir() if f.suffix in ('.js','.css','.png')}
assets.update({'/slide-ok/'+f.name:f for f in (root/'slide-ok').glob('*.png')})
assets['/outline.png']=root/'tests'/'outline.png'
assets.update({'/'+f.relative_to(root).as_posix():f for f in (root/'vendor'/'hand').rglob('*') if f.suffix in ('.js','.task','.wasm')})
assets.update({'/audio%d.mp3'%i:f for i,f in enumerate(sorted((root/'test').rglob('track.mp3'))[:3])})

class TestPage(BaseHTTPRequestHandler):
    def do_GET(self):
        self.path=self.path.partition('?')[0]
        if self.path=='/':
            data=html.replace('</html>',js+'</html>').encode()
            mime='text/html; charset=utf-8'
        elif self.path=='/screen.rgb':
            data=(root/'tests'/'_screen2.rgb').read_bytes()
            mime='application/octet-stream'
        elif self.path in ('/gold.rgb','/angle.rgb'):
            data=(root/'tests'/('_digits_'+self.path[1:])).read_bytes()
            mime='application/octet-stream'
        elif self.path=='/favicon.ico':
            self.send_response(204)
            self.end_headers()
            return
        elif self.path=='/wait':
            # Keep --dump-dom on the page until the worker returns.
            finished.wait(timeout=45)
            self.send_response(204)
            self.end_headers()
            return
        elif self.path in assets:
            data=assets[self.path].read_bytes()
            mime={'.css':'text/css','.js':'text/javascript','.png':'image/png','.mp3':'audio/mpeg',
                  '.task':'application/octet-stream','.wasm':'application/wasm'}[assets[self.path].suffix]
        else:
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header('Content-Type',mime)
        self.end_headers()
        try:
            self.wfile.write(data)
        except (ConnectionAbortedError, ConnectionResetError, BrokenPipeError):
            # Closing a test tab also cancels any pending worker assets.
            pass

    def do_POST(self):
        if self.path!='/result':
            self.send_error(404)
            return
        responses.put(json.loads(self.rfile.read(int(self.headers['Content-Length']))))
        finished.set()
        self.send_response(204)
        self.end_headers()

    def log_message(self,*args):
        pass

# Windows can keep individual cache files locked until the Edge helper exits.
with ThreadingHTTPServer(('127.0.0.1',0),TestPage) as server, tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as d, ExitStack() as cleanup:
    Thread(target=server.serve_forever,daemon=True).start()
    cleanup.callback(server.shutdown)
    url=f'http://127.0.0.1:{server.server_port}/'
    edge=Path(r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe')
    for width,height in [(1366,650),(1120,800),(800,600),(700,800),(520,760),(1920,1080)]:
        # The Edge launcher can exit while the renderer is still running.
        # Wait for its POST before starting the next viewport.
        finished.clear()
        proc=subprocess.run([edge,'--headless','--disable-gpu','--no-first-run','--disable-crash-reporter',
                        '--inprivate','--disable-background-mode','--disable-http-cache','--disable-background-networking','--disable-extensions',
                        '--disable-features=msEdgeStartupBoost,NoVarySearchCache',
                        f'--user-data-dir={Path(d)/str(width)}',f'--window-size={width},{height}',
                         '--dump-dom',url],capture_output=True,timeout=65,check=True)
        try:
            results=responses.get(timeout=30)
        except Empty:
            print(width,'no Edge callback',proc.stdout[-300:],proc.stderr[-300:],flush=True)
            raise
        assert isinstance(results,list),results
        assert abs(results[0]['layout'][0]-width)<=40,(width,results)
        assert all(case['stable'] for case in results),results
        print(width,results[0]['layout'],flush=True)
