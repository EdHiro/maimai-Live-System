'use strict';
const el = id => document.getElementById(id);
const video = el('video'), clip = el('clip'), canvas = el('timeline');
const colors = {TAP:'#ff80bc', HOLD:'#ff459e', SLIDE:'#58afff', TOUCH:'#58afff', TOUCH_HOLD:'#f4eddc'};
function noteColor(n,each) {
  if (n.brk) return '#ff5738';
  if (each && n.type!=='TOUCH_HOLD' && n.judgement!=='CRITICAL PERFECT') return '#ffe052';
  return colors[n.slideHead?'SLIDE':n.type];
}
const types = Object.keys(colors);
const grades = {
  'CRITICAL PERFECT':'#ffd34f', PERFECT:'#ffa04c', GREAT:'#ff8bc6', GOOD:'#78df87', MISS:'#abb1ba', 'CP/P':'#ffe17c'
};
const gradeNames = Object.keys(grades);
const symbols = {TAP:'○', HOLD:'▰', SLIDE:'❯', TOUCH:'◇', TOUCH_HOLD:'⬡'};
const judgeAt = n => n.judgementTime ?? (n.time+(n.duration||0));
const timingColors = {FAST:'#62adff', LATE:'#ff6b70'};
const verdictArt = new Map();
function verdictBadge(n) {
  const critical=n.judgement==='CRITICAL PERFECT';
  const timing=critical ? '' : n.timing || '';
  const hot=n.brk && (critical || n.judgement==='PERFECT');
  const estimated=!!n.estimated;
  const slide=n.type==='SLIDE' && typeof slideVerdict!=='undefined'?slideVerdict.art(n):null;
  const key=[n.judgement,timing,!!hot,estimated,slide?.image?slide.file:''].join('|');
  if (verdictArt.has(key)) return verdictArt.get(key);
  const badge=document.createElement('canvas');
  const height=40;
  const body=slide?.image ? height*slide.image.width/slide.image.height : 104;
  const width=body+(timing && !slide?.timing ? 50 : 0);
  badge.width=Math.ceil(width*3); badge.height=height*3;
  const c=badge.getContext('2d');
  c.scale(3,3);
  if (hot && !slide?.image) {
    const glow=c.createRadialGradient(52,22,1,52,22,52);
    glow.addColorStop(0,'#ffb122'); glow.addColorStop(.58,'#df421bcf'); glow.addColorStop(1,'#d5271600');
    c.fillStyle=glow; c.fillRect(0,0,104,40);
  }
  function word(text,size,baseline) {
    c.font='900 '+size+'px "Arial Black","Segoe UI",sans-serif';
    const letters=[...text], widths=letters.map(ch=>c.measureText(ch).width);
    const total=widths.reduce((a,b)=>a+b,0);
    c.save(); c.translate(52,baseline); c.scale(Math.min(1,96/total),1);
    let left=-total/2;
    const ink=c.createLinearGradient(0,-size*.8,0,2);
    ink.addColorStop(0,critical?'#fff9a1':grades[n.judgement]);
    ink.addColorStop(1,critical?'#ffcf28':grades[n.judgement]);
    c.fillStyle=ink; c.strokeStyle=hot?'#ffedd2':'#17131a'; c.lineJoin='round'; c.lineWidth=hot?1.8:2.5;
    c.textAlign='center';
    letters.forEach((ch,i)=>{
      const mid=left+widths[i]/2, u=mid/(total/2);
      c.save(); c.translate(mid,2.2*u*u); c.rotate(.105*u);
      c.strokeText(ch,0,0); c.fillText(ch,0,0); c.restore(); left+=widths[i];
    });
    c.restore();
  }
  if(slide?.image){
    const img=slide.image;
    c.save();
    // Down-facing Wi-Fi lettering is upside down on the cabinet.
    if(slide.shape==='wifi_d'){c.translate(body,height);c.rotate(Math.PI);}
    c.drawImage(img,0,0,body,height);
    c.restore();
  }else{
    if (critical) word('CRITICAL',12,12);
    word(critical?'PERFECT':n.judgement,critical?23:24,critical?33:27);
  }
  if (timing && !slide?.timing) {
    c.save();c.translate(body-104,0);
    const blue=timing==='FAST';
    c.fillStyle=blue?'#132e50':'#4e1b25'; c.fillRect(104,9,50,22);
    c.fillStyle=timingColors[timing]; c.fillRect(104,10,50,1); c.fillRect(104,28,50,2);
    c.font='900 15px "Arial Black","Segoe UI",sans-serif'; c.textAlign='center';
    c.strokeStyle=blue?'#09234c':'#480d14'; c.lineWidth=2;
    c.strokeText(timing,129,25); c.fillText(timing,129,25);
    c.restore();
  }
  if (estimated) {
    c.strokeStyle='#ffd25c'; c.lineWidth=1.2; c.setLineDash([4,2]);
    c.strokeRect(.7,.7,width-1.4,height-1.4); c.setLineDash([]);
    c.fillStyle='#ffd25c'; c.font='700 9px "Segoe UI","Microsoft YaHei",sans-serif';
    c.textAlign='left'; c.textBaseline='middle';
    c.fillText('估',3,6); c.textBaseline='alphabetic';
  }
  verdictArt.set(key,badge); return badge;
}
function appendVerdict(element,n) {
  const art=verdictBadge(n), badge=document.createElement('canvas');
  badge.width=art.width; badge.height=art.height; badge.className='verdict-badge';
  badge.setAttribute('role','img'); badge.setAttribute('aria-label',[n.judgement,n.timing,n.directionOnly?'方向估算':n.estimated?'达成率估算':''].filter(Boolean).join(' '));
  badge.getContext('2d').drawImage(art,0,0); element.append(badge);
}
let latestRendered;
let settlements = [];
let scores=[], displayedScore=-1;
let displayedAchievement=null;
let breakNotes = [];
const previewChart = {title:'示例谱面', tempos:[{time:0,bpm:205,beat:0}], notes:Array.from({length:240}, (_, i) => ({
  id:String(i), time:.12 + (i - (i%8===1 ? 1 : 0))*45/205, key:String(i%2?4:8),
  type:i<16?'TAP':types[i % types.length],star:i<16 && i%3!==2,brk:i<234 && i%2===1,
  duration: i>=16 && [1,2,4].includes(i%5) ? .42 : 0,
  judgement: i%3===0 ? gradeNames[Math.floor(i/3)%5] : undefined,
  timing: i%3===0 && i%15!==0 ? (i%2?'FAST':'LATE') : undefined
}))};
let chart=previewChart;
const waitingChart={title:'等待谱面',notes:[]};
function updateSourceChart(){
  if(source && chart===previewChart)chart=waitingChart;
  else if(!source && chart===waitingChart)chart=previewChart;
  else return;
  demo=0;
  refreshChart();
}
let source = '', demo = 0, running = false, last = performance.now(), shown = -1, markers = [];
let losses = [];
let song = null, selectedLevel = '', chartEnd = 0, longest = 0;
let difficultyCharts = new Map();
const offset = () => Number(el('offset').value) || 0;
const now = () => source ? video.currentTime : demo;
const duration = () => source ? (Number.isFinite(video.duration) ? video.duration : 0) :
  Math.max(24,chartEnd + offset() + 3);
const stamp = t => Math.floor(t / 60) + ':' + (t % 60).toFixed(1).padStart(4,'0');
function seek(t) {
  t = Math.max(0,Math.min(duration(),t));
  if (source && duration()) video.currentTime = t;
  else demo = t;
}
function refreshChart() {
  chartEnd = chart.end || 0;
  longest = 0;
  for (const n of chart.notes) {
    longest = Math.max(longest,n.duration || 0);
    chartEnd = Math.max(chartEnd,n.time+(n.duration || 0));
  }
  demo = Math.min(demo,duration());
  settlements=scoreEvents(chart.notes);
  scores=achievementTimeline(chart.notes,settlements);
  displayedScore=-1;displayedAchievement=null;
  losses = settlements.filter(isLoss);
  breakNotes = chart.notes.filter(n=>n.brk);
  if (losses.length) chartEnd = Math.max(chartEnd,losses.at(-1).time+1);
  shown = -1;
  const totals=new Map(types.map(type=>[type,0]));
  for (const n of chart.notes) totals.set(n.type,totals.get(n.type)+1);
  el('distribution').replaceChildren(...types.map(type=>{
    const row=document.createElement('div'), label=document.createElement('span'), value=document.createElement('b');
    label.style.color=colors[type]; label.textContent=symbols[type]+' '+type; value.textContent=totals.get(type);
    row.append(label,value); return row;
  }));
  document.dispatchEvent(new Event('chartrefresh'));
}
function readChart(data) {
  if (typeof data?.title !== 'string' || !Array.isArray(data.notes)) throw Error('需要 title 和 notes');
  const ids = new Set();
  for (const n of data.notes) {
    if (!n || typeof n.id !== 'string' || !n.id || ids.has(n.id) || !types.includes(n.type) ||
      !Number.isFinite(n.time) || n.time < 0 || (n.judgement != null && typeof n.judgement !== 'string'))
      throw Error('请检查音符 ID、时间、类型及判定字段');
    if (n.duration != null && !(Number.isFinite(n.duration) && n.duration >= 0)) throw Error('无效的音符长度');
    normalizeJudgement(n);
    validateScore(n);
    ids.add(n.id);
  }
  data.notes.sort((a,b) => a.time-b.time);
  return data;
}
function normalizeJudgement(n) {
  if (n.judgement != null) {
    if (typeof n.judgement !== 'string') throw Error('判定类型应为文本');
    n.judgement = n.judgement.trim().toUpperCase().replace(/[_-]+/g,' ');
  }
  if (n.judgementTime != null && !Number.isFinite(n.judgementTime)) throw Error('判定时间无效');
  if (n.timing != null) {
    if (typeof n.timing !== 'string' || !['FAST','LATE'].includes(n.timing.trim().toUpperCase()))
      throw Error('timing 只能为 FAST 或 LATE');
    if (!n.judgement || n.judgement==='CRITICAL PERFECT') throw Error('FAST / LATE 需要非 CRITICAL 的判定等级');
    n.timing=n.timing.trim().toUpperCase();
  }
  if (n.loss != null && typeof n.loss !== 'boolean') throw Error('loss 应为布尔值');
  if (n.estimated != null && typeof n.estimated !== 'boolean') throw Error('估算标识应为布尔值');
}
el('results').onchange = async e => {
  const file=e.target.files[0], current=chart;
  if (!file) return;
  try {
    const rows=JSON.parse(await file.text());
    if (current!==chart) return;
    if (!Array.isArray(rows)) throw Error('需要判定数组');
    const byId=new Map(chart.notes.map(n=>[n.id,n]));
    const updates=new Map();
    for (const row of rows) {
      if (!byId.has(row?.noteId) || updates.has(row.noteId)) throw Error('未知或重复 noteId：'+row?.noteId);
      const data={judgement:row.judgement,timing:row.timing,judgementTime:row.judgementTime,loss:row.loss,breakScore:row.breakScore,estimated:row.estimated};
      normalizeJudgement(data);
      validateScore({...byId.get(row.noteId),...data});
      if (!gradeNames.includes(data.judgement)) throw Error('未知判定：'+data.judgement);
      updates.set(row.noteId,data);
    }
    for (const [id,data] of updates) {
      const note=byId.get(id);
      automatic.delete(note);
      delete note.assumedCritical;
      delete note.directionOnly;
      delete note.videoTime;
      Object.assign(note,data);
    }
    refreshChart(); el('status').textContent='已应用 '+updates.size+' 条判定';
  } catch (err) { el('status').textContent='判定读取失败：'+err.message; }
  e.target.value='';
};
let chartLoad = 0;
el('chart').onchange = async e => {
  const file = e.target.files[0], version = ++chartLoad;
  if (!file) return;
  try {
    const text = (await file.text()).trimStart();
    if (version !== chartLoad) return;
    const imported = text.startsWith('{') ? null : openMaidata(text);
    const level = imported?.levels[0];
    const data = imported ? imported.parse(level) : readChart(JSON.parse(text));
    chart = data; song = imported; selectedLevel = level;
    difficultyCharts = new Map([[level,data]]);
    el('level').replaceChildren(...(song?.levels || []).map(i => new Option(song.label(i),i)));
    el('level').hidden = !song || song.levels.length < 2;
    if (!source) { demo = 0; running = false; }
    refreshChart(); el('status').textContent = '已载入 ' + file.name;
  } catch (err) { if (version === chartLoad) el('status').textContent = '谱面读取失败：' + err.message; }
  e.target.value = '';
};
el('level').onchange = e => {
  try {
    const level=e.target.value;
    chart = difficultyCharts.get(level) ?? song.parse(level);
    difficultyCharts.set(level,chart); selectedLevel = level; refreshChart();
    el('status').textContent = '已切换至 ' + song.label(selectedLevel);
  } catch (err) { e.target.value = selectedLevel; el('status').textContent = err.message; }
};
el('movie').onchange = e => {
  const file = e.target.files[0];
  if (!file) return;
  disconnectCapture();
  if (source) URL.revokeObjectURL(source);
  source = URL.createObjectURL(file); video.src = source; running = false;
  video.hidden = false; el('empty').hidden = true; el('offset').value = 0;
  updateSourceChart();
  el('status').textContent = '已选择 ' + file.name + ' · 请核对谱面与零点';
  e.target.value = '';
};
video.onerror = () => { el('status').textContent = '录像解码失败，请换用浏览器可播放的文件。'; };
async function toggle() {
  if (source) {
    if (!video.paused) video.pause();
    else try { await video.play(); } catch { el('status').textContent = '录像无法播放'; }
  } else { if (demo >= duration()) demo = 0; running = !running; last = performance.now(); }
}
el('play').onclick = toggle;
el('seek').oninput = e => seek(Number(e.target.value));
function enterBroadcast(){
  document.body.classList.add('air');
  document.activeElement?.blur();
  window.scrollTo(0,0);
}
el('air').onclick = enterBroadcast;
if(new URLSearchParams(location.search).get('air')==='1')enterBroadcast();
document.querySelector('.broadcast').ondblclick=e=>{
  if(!e.target.closest('button'))document.body.classList.remove('air');
};
document.onkeydown = e => {
  if (e.key === 'Escape') document.body.classList.remove('air');
  if (e.code === 'Space' && e.target === document.body && !el('replay').open) { e.preventDefault(); toggle(); }
};
let replayEnd = 0;
let replayCue;
function replay(n) {
  const t = n.videoTime ?? n.time + offset();
  if (video.srcObject) { replayCapture(n); return; }
  if (!source || !duration()) { el('status').textContent = '请先载入对应录像以回放失分。'; return; }
  if (t < 0 || t > duration()) { el('status').textContent = '标记超出录像范围，请检查零点。'; return; }
  clip.src = source; clip.muted = true; clip.currentTime = Math.max(0,t-2);
  replayEnd = Math.min(duration(),t+2);
  replayCue={note:n,time:t};
  el('caption').textContent = '失分回放 · ' + n.type + ' / ';
  appendVerdict(el('caption'),n);
  el('replay').showModal(); clip.play().catch(() => {});
}
clip.ontimeupdate = () => { if (clip.currentTime >= replayEnd) clip.pause(); };
el('closeReplay').onclick = () => el('replay').close();
el('replay').onclose = () => { clip.pause(); clip.removeAttribute('src'); clip.load(); };
function firstAt(notes,t) {
  let lo = 0, hi = notes.length;
  while (lo < hi) { const mid = Math.floor((lo+hi)/2); if (notes[mid].time < t) lo = mid+1; else hi = mid; }
  return lo;
}
// Allocate vertical space in chart order so scrolling and seeking never shuffle a chord.
function layoutRibbon(notes,width) {
  const rows=[], freeAt=Array(5).fill(-Infinity);
  const clearance=22*4/Math.max(1,width);
  let labelFree=-Infinity;
  for (let i=0;i<notes.length;) {
    const time=notes[i].time, chord=[];
    while (i<notes.length && Math.abs(notes[i].time-time)<.000001) chord.push(notes[i++]);
    let groups=chord.map(n=>[n]);
    if (groups.length>5) {
      const grouped=new Map();
      for (const n of chord) {
        if (!grouped.has(n.type)) grouped.set(n.type,[]);
        grouped.get(n.type).push(n);
      }
      groups=[...grouped.values()];
    }
    const preferred=[[2,1,3,0,4],[1,3,2,0,4],[1,2,3,0,4],[0,1,3,4,2],[0,1,2,3,4]][groups.length-1];
    const lanes=preferred.slice().sort((a,b)=>Math.max(0,freeAt[a]-time)-Math.max(0,freeAt[b]-time));
    const keys=chord.map(n=>n.key).filter(Boolean).join('/');
    const labelHalfWidth=(keys.length*3.5+3)*4/Math.max(1,width);
    const label=time-labelHalfWidth>=labelFree ? keys : '';
    if (label) labelFree=time+labelHalfWidth;
    groups.forEach((items,index)=>{
      const lane=lanes[index];
      const end=Math.max(...items.map(n=>n.time+(n.duration || 0)));
      freeAt[lane]=Math.max(freeAt[lane],end+clearance);
      rows.push({time,items,lane,label:index===0?label:'',chordSize:chord.length});
    });
  }
  return rows;
}
let layoutNotes,layoutWidth,ribbonRows=[],ribbonScale=1;
function draw(t) {
  // Keep the same note size relative to the strip, even in a small preview.
  ribbonScale=Math.max(1,canvas.clientHeight)/76;
  const w = canvas.clientWidth/ribbonScale, h = 76, ratio = (devicePixelRatio || 1)*ribbonScale;
  if (canvas.width !== Math.round(w*ratio) || canvas.height !== Math.round(h*ratio)) {
    canvas.width = Math.round(w*ratio); canvas.height = Math.round(h*ratio);
  }
  const c = canvas.getContext('2d'); c.setTransform(ratio,0,0,ratio,0,0); c.clearRect(0,0,w,h);
  const hit=w*.95, center=h*.43, x=s=>hit-(s-t)*w/4;
  const tempos=Array.isArray(chart.tempos)?chart.tempos:[];
  const tempo=tempos[Math.max(0,firstAt(tempos,t+1e-7)-1)];
  el('tempo').textContent=tempo?.bpm || '—';
  const beat=tempo ? tempo.beat+(t-tempo.time)*tempo.bpm/60 : 0;
  el('measure').textContent=tempo ? '第 '+Math.max(1,1+Math.floor(beat/4))+' 小节' : stamp(Math.max(0,t));
  el('breaks').textContent=breakNotes.length-firstAt(breakNotes,t+1e-7);
  c.font = 'bold 12px "Segoe UI"';
  c.fillStyle='#514733'; c.fillRect(0,center,w,1);
  // Follow the tempo map across changes; JSON charts without BPM use seconds.
  function gridLine(s,label){
    c.fillStyle='#38352d'; c.fillRect(x(s),0,1,h-12);
    c.fillStyle='#baa77d'; c.fillText(label,x(s)+3,12);
  }
  if(tempo && Number.isFinite(beat) && tempo.bpm>0){
    let lastX=Infinity;
    for(let i=Math.max(0,firstAt(tempos,t-.3)-1);i<tempos.length && tempos[i].time<t+4;i++){
      const seg=tempos[i],end=Math.min(t+4,tempos[i+1]?.time??Infinity);
      if(!Number.isFinite(seg.bpm)||seg.bpm<=0||!Number.isFinite(seg.beat))continue;
      const startBeat=seg.beat+Math.max(0,t-.3-seg.time)*seg.bpm/60;
      const step=Math.max(1,Math.ceil(seg.bpm/1200));
      for(let m=Math.ceil(startBeat/4),limit=0;limit<32;m+=step,limit++){
        const s=seg.time+(4*m-seg.beat)*60/seg.bpm;
        if(s>=end)break;
        if(lastX-x(s)>34){gridLine(s,m+1);lastX=x(s);}
      }
    }
  }else if(chart!==waitingChart){
    for(let s=Math.max(0,Math.ceil(t-1));s<=t+4;s++)gridLine(s,s+'s');
  }
  markers = [];
  if (layoutNotes!==chart.notes || layoutWidth!==w) {
    ribbonRows=layoutRibbon(chart.notes,w); layoutNotes=chart.notes; layoutWidth=w;
  }
  for (let i=firstAt(ribbonRows,t-1-longest); i<ribbonRows.length; i++) {
      const row=ribbonRows[i]; if (row.time>t+4) break;
      const items=row.items,n=items[0],type=n.type;
      const px=x(row.time), py=center-5+(row.lane-2)*10;
      const head=Math.min(px,hit);
      if (row.chordSize>1 && row.time>=t) {
        c.fillStyle='#766a50'; c.fillRect(px-.5,Math.min(center,py+5),1,Math.abs(center-py-5));
      }
      const held=[];
      for (const item of items) {
        const end=item.time+(item.duration || 0);
        if (t<end) {
          held.push(item);
          if (type==='HOLD') {
            drawHold(c,x(end),head,py+5,noteColor(item,row.chordSize>1));
          } else if (type==='SLIDE') {
            drawSlide(c,x(end),head,py+5,item,row.chordSize>1,w);
          } else if (item.duration) {
            c.fillStyle=noteColor(item,row.chordSize>1);
            c.fillRect(x(end),py+4,head-x(end),3);
          }
        } else if (t-end<.4) {
          drawFlyout(c,item,hit,py+5,w,(t-end)/.4,t,row.chordSize>1);
        }
      }
      if (held.length) {
        if (type!=='HOLD' && type!=='SLIDE') {
          c.save();c.translate(head,py+5);
          const size=row.chordSize===1 && row.lane===2 ? 1.62 : 1.08;
          c.scale(size,size);c.shadowBlur=4*ratio;c.shadowColor=noteColor(n,row.chordSize>1);
          noteGlyph(c,held.find(item=>item.brk) || held.find(item=>item.star) || held[0],0,0,row.chordSize>1);
          c.restore();
        }
        if (row.label && row.time>=t) {
          c.save(); c.textAlign='center'; c.fillStyle='#d6c9aa'; c.fillText(row.label,head,h-3); c.restore();
        }
        if (held.some(item=>item.ex)) { c.fillStyle='#fff'; c.fillRect(head-3,py+7,6,3); }
        if (held.length>1) c.fillText('×'+held.length,head+5,py+9);
      }
  }
  c.save();
  for (const [radius,color] of [[29,'#25454e'],[23,'#387183'],[17,'#ffe2a0']]) {
    c.shadowColor=color;c.shadowBlur=5*ratio;
    c.beginPath(); c.arc(hit,center,radius,0,2*Math.PI); c.strokeStyle=color; c.lineWidth=2; c.stroke();
  }
  c.restore();
  // Inference arrives after the hit. Keep recent losses clickable at the
  // judgement line, including long notes whose heads have left the ribbon.
  const seen=firstAt(losses,t+1e-7);
  for(let i=seen-1;i>=0 && markers.length<4;i--){
    const n=losses[i], age=t-n.time;
    if(age>1.3)break;
    const px=hit+markers.length*16,py=9;
    if(px>w-6)break;
    c.save();c.globalAlpha=Math.min(1,(1.3-age)*4);
    c.fillStyle=grades[n.judgement] || '#eee';c.textAlign='center';
    c.fillText('▼',px,py+4);c.restore();
    markers.push({px,py,n});
  }
  const recent=losses[seen-1];
  if (recent && t-recent.time<.75) drawVerdict(c,recent,Math.min(hit,w-138),h-12,Math.max(0,t-recent.time)/.75);
}
function drawFlyout(c,n,hit,y,width,p,time,each) {
  const motion=reduceMotion.matches ? 0 : p;
  const miss=n.judgement==='MISS' && judgeAt(n)<=time;
  const dx=Math.min(78,(width-hit)*.85)*motion;
  const dy=(miss?18:-18)*Math.sin(motion*Math.PI/2);
  c.save();
  c.globalAlpha=1-p*p;
  c.translate(hit+dx,y+dy);
  if (motion>0) {
    c.beginPath(); c.moveTo(-Math.min(18,dx),-dy*.23); c.lineTo(0,0);
    c.strokeStyle=noteColor(n,each); c.lineWidth=2; c.stroke();
  }
  if (n.type!=='HOLD' && n.type!=='SLIDE') c.rotate((miss?1:-1)*motion*.85);
  const scale=1+.2*Math.sin(motion*Math.PI)-.35*motion;
  c.scale(scale,scale);
  noteGlyph(c,n,0,0,each);
  c.restore();
}
function drawSlide(c,tail,head,y,n,each,width) {
  const pitch=14, radius=5;
  // Anchor spacing to the head and skip off-screen arrows on long slides.
  const first=Math.max(0,Math.ceil((head-width-radius)/pitch));
  const last=Math.floor(Math.min(head-tail,head+radius)/pitch);
  c.save();
  c.fillStyle=noteColor(n,each);
  if (n.brk) {
    const split=c.createLinearGradient(0,y-7,0,y+7);
    split.addColorStop(0,'#ffcf47'); split.addColorStop(.5,'#ffcf47');
    split.addColorStop(.5,'#ff6535'); split.addColorStop(1,'#ff6535');
    c.fillStyle=split;
  }
  c.beginPath();
  for (let i=first;i<=last;i++) {
    const x=head-i*pitch;
    c.moveTo(x-5,y); c.lineTo(x-1,y-7); c.lineTo(x+5,y-7);
    c.lineTo(x+1,y); c.lineTo(x+5,y+7); c.lineTo(x-1,y+7); c.closePath();
  }
  c.fill(); c.restore();
}
function drawHold(c,tail,head,y,color) {
  // Each endpoint stays the same size, even on a zero-duration preview or release.
  c.save();
  c.beginPath();
  c.moveTo(tail-8,y); c.lineTo(tail-4,y-5);
  c.lineTo(head+4,y-5); c.lineTo(head+8,y);
  c.lineTo(head+4,y+5); c.lineTo(tail-4,y+5); c.closePath();
  c.lineJoin='round'; c.strokeStyle='#fff7fb'; c.lineWidth=4.4; c.stroke();
  const sheen=c.createLinearGradient(0,y-6,0,y+6);
  sheen.addColorStop(0,color); sheen.addColorStop(.48,'#fff1f6'); sheen.addColorStop(1,color);
  c.strokeStyle=sheen; c.lineWidth=2.6; c.stroke(); c.restore();
}
function noteGlyph(c,n,x,y,each) {
  const {type,star}=n;
  if (type==='HOLD') { drawHold(c,x,x,y,noteColor(n,each)); return; }
  if (type==='SLIDE') { drawSlide(c,x,x,y,n,each,Infinity); return; }
  c.save(); c.translate(x,y); c.scale(1.22,1.22); c.lineWidth=1.5; c.strokeStyle='#fff2cf'; c.fillStyle=noteColor(n,each); c.beginPath();
  if (type==='TOUCH_HOLD') {
    c.rotate(Math.PI/4); c.roundRect(-5.8,-5.8,11.6,11.6,2);
    c.rotate(-Math.PI/4);
    if (n.brk) c.fill();
    else {
      c.save(); c.clip();
      for (const [left,top,color] of [[0,-9,'#ff515b'],[0,0,'#ffd54a'],[-9,0,'#46d580'],[-9,-9,'#429aff']]) {
        c.fillStyle=color; c.fillRect(left,top,9,9);
      }
      c.restore();
    }
    c.lineWidth=.9; c.stroke(); c.restore(); return;
  }
  if (star) {
    for(let i=0;i<10;i++){
      const angle=(i/5-.5)*Math.PI, r=i%2?3.5:8;
      if(i===0)c.moveTo(r*Math.cos(angle),r*Math.sin(angle)); else c.lineTo(r*Math.cos(angle),r*Math.sin(angle));
    }
    c.closePath();
  } else if (type==='TAP') {
    c.arc(0,0,5.2,0,2*Math.PI); c.strokeStyle=noteColor(n,each); c.lineWidth=2.8;
    c.stroke(); c.restore(); return;
  }
  else {
    const paths={TOUCH:[[0,-6],[6,0],[0,6],[-6,0]],
    };
    paths[type].forEach(([a,b],i)=>i?c.lineTo(a,b):c.moveTo(a,b)); c.closePath();
  }
  c.fill(); c.stroke();
  c.restore();
}
const reduceMotion=window.matchMedia('(prefers-reduced-motion: reduce)');
function drawVerdict(c,n,x,y,progress) {
  const p=reduceMotion.matches ? 0 : progress;
  c.save(); c.translate(x,y); c.globalAlpha=Math.min(1,(1-progress)*4);
  c.strokeStyle=c.fillStyle=grades[n.judgement] || '#eee'; c.lineWidth=2;
  c.beginPath();
  if (n.judgement==='MISS') {
    c.translate(0,p*4); c.moveTo(-4,-4); c.lineTo(4,4); c.moveTo(4,-4); c.lineTo(-4,4);
  } else if (n.judgement==='GREAT' || n.judgement==='GOOD') {
    const r=4+(n.judgement==='GREAT'?p:1-p)*6;
    c.moveTo(-r-4,0); c.lineTo(-r,0); c.moveTo(r,0); c.lineTo(r+4,0);
  } else {
    c.arc(0,0,5+p*8,0,Math.PI*2);
    if (n.judgement==='CRITICAL PERFECT') { c.moveTo(8+p*10,0); c.arc(0,0,8+p*10,0,Math.PI*2); }
  }
  c.stroke();
  const art=verdictBadge(n);
  c.drawImage(art,16,-16,art.width/4,art.height/4);
  c.restore();
}
canvas.onclick = e => {
  const m=markers.find(m=>Math.abs(m.px-e.offsetX/ribbonScale)<9 && Math.abs(m.py-e.offsetY/ribbonScale)<10);
  if (m) replay(m.n);
};
function updateJudgementTotals(seen) {
  const counts=new Map(['PERFECT','GREAT','GOOD','MISS'].map(grade=>[grade,0]));
  let fast=0,late=0;
  for(let i=0;i<seen;i++){
    const n=losses[i];
    counts.set(n.judgement,counts.get(n.judgement)+1);
    if(n.timing==='FAST')fast++;
    if(n.timing==='LATE')late++;
  }
  el('fastTotal').textContent=fast;
  el('lateTotal').textContent=late;
  el('gradeCounts').replaceChildren(...Array.from(counts,([grade,count])=>{
    const item=document.createElement('span');
    item.style.color=grades[grade];
    item.textContent=(grade==='PERFECT'?'BREAK PERFECT':grade)+' '+count;
    return item;
  }));
}
function frame(ts) {
  if (running && !source) { demo=Math.min(duration(),demo+(ts-last)/1000); if (demo>=duration()) running=false; }
  last=ts;
  const time=now(), t=counting?-.001:time-offset();
  draw(t);
  const remaining=Math.max(0,Math.ceil(chartEnd-t));
  const settled=firstAt(settlements,t+.000001);
  const reading=counting?null:screenScoreAt(time);
  const score=liveAchievement(scores[settled],settled,reading);
  if(score.ceiling!==displayedAchievement?.ceiling)renderCeiling(score.ceiling);
  if(score.earned!==displayedAchievement?.earned)el('earned').textContent=score.earned;
  if(!displayedAchievement || score.basis!==displayedAchievement.basis)
    el('scoreBasis').textContent=score.basis || (chart.notes.length?'普通音符默认满分':'等待谱面');
  displayedAchievement=score;
  if (settled!==displayedScore) {
    displayedScore=settled;
    const defaults=scores[settled].assumed||0;
    el('coverage').textContent='已计分 '+settled+' / '+chart.notes.length+
      (defaults?' · 含默认满分 '+defaults:'');
  }
  const seen=firstAt(losses,t+0.000001);
  const recent=losses[seen-1];
  if (recent!==latestRendered) {
    el('latest').textContent=recent ? '' : '—';
    if (recent) appendVerdict(el('latest'),recent);
    latestRendered=recent;
  }
  if (el('replay').open && replayCue) {
    const c=el('clipVerdict').getContext('2d');
    c.clearRect(0,0,180,40);
    const age=clip.currentTime-replayCue.time;
    if (age>=0 && age<.75) drawVerdict(c,replayCue.note,18,20,age/.75);
  }
  if (seen!==shown) {
    updateJudgementTotals(seen);
    shown=seen; el('count').textContent=seen; el('events').replaceChildren();
    el('breakLoss').textContent=losses.slice(0,seen).filter(n=>n.brk).length;
    for (const n of losses.slice(Math.max(0,seen-12),seen).reverse()) {
      const b=document.createElement('button'),label=document.createElement('span');
      label.className='loss-note';
      const kind=(n.brk?'BREAK ':'')+(n.slideHead?'SLIDE 头':n.type);
      const key=n.startKey?n.startKey+'→'+n.key:n.key;
      label.textContent=[stamp(n.time),key?'键 '+key:'',n.estimated?'估算':''].filter(Boolean).join(' · ')+
        '\n'+kind+(n.breakScore!=null?' '+n.breakScore:'');
      b.title=[n.id,n.time.toFixed(3)+'s',kind,n.judgement,n.timing].filter(Boolean).join(' · ');
      b.append(label);
      b.style.borderLeftColor=grades[n.judgement] || '#eee';
      appendVerdict(b,n);
      b.onclick=()=>replay(n); el('events').append(b);
    }
  }
  el('seek').disabled=!!video.srcObject;
  el('seek').max=video.srcObject?time:duration(); el('seek').value=time;
  el('clock').textContent=video.srcObject?'直播 '+stamp(time):stamp(time)+' / '+stamp(duration());
  updateStage(time,remaining);
  el('play').textContent=(source ? !video.paused : running) ? '暂停' : '播放';
  requestAnimationFrame(frame);
}
refreshChart();
