'use strict';

// Measure the controls independently of the preview to avoid a size feedback loop.
function fitMonitor(){
  if(document.body.classList.contains('air'))return;
  const panel=document.querySelector('.console').getBoundingClientRect();
  const transport=document.querySelector('.transport').getBoundingClientRect();
  const space=Math.ceil(transport.bottom-panel.top)+12;
  document.body.style.setProperty('--controls',space+'px');
}
function fitWelcome(){
  const greeting=el('greeting'),slot=greeting.parentElement;
  const scale=Math.min(1,slot.clientWidth*.976/Math.max(1,greeting.offsetWidth),
    slot.clientHeight*.86/Math.max(1,greeting.offsetHeight));
  greeting.style.transform='scale('+scale+')';
}
const monitorObserver=new ResizeObserver(fitMonitor);
monitorObserver.observe(document.querySelector('.toolbar'));
monitorObserver.observe(document.querySelector('.transport'));
const welcomeObserver=new ResizeObserver(fitWelcome);
welcomeObserver.observe(el('greeting').parentElement);
welcomeObserver.observe(el('greeting'));
el('previewSize').onchange=()=>document.body.classList.toggle('full-width',el('previewSize').value==='width');
el('videoLayout').onchange=()=>{document.querySelector('.screen').dataset.layout=el('videoLayout').value};
fitMonitor();

function renderCeiling(score) {
  const node=el('ceiling'),parts=/^(\d+\.)(\d+)%$/.exec(score);
  node.classList.toggle('range',!parts);
  if(!parts){
    node.textContent=score;
    if(score.includes('–')){
      const [low,high]=score.split('–');
      node.replaceChildren(low+'–',document.createElement('br'),high);
    }
    return;
  }
  const decimals=document.createElement('b'),unit=document.createElement('small');
  decimals.textContent=parts[2];unit.textContent='%';
  node.replaceChildren(parts[1],decimals,unit);
}

const updateStage=(()=>{
  const preview={
    Name:'KOP8 预选｜Yoshiki 挑战303！',
    Channel:'个人转播 · 非官方',
    Welcome:'欢迎@殺手馬修_まもる来直播间解说~',
    News:'欢迎来到小众宝藏比赛 KOP 的直播间\nAI 全自动鞭尸中\nyoshiki 明天晚 8 点直播哟\nKOP8 预选再开，转播山东来挑战！',
    Chat:'雨停时入眠 @錯隱 明年😸\n稀神Ao 感觉就慢镜头加吧 绝赞太多了\n晨寂梦怡 ysk榜五了？\n奶油蛋糕白姬酱 我说在背景板上用颜色标注高通过率段和低通过率段\n卡泽卡暗的16次方 可以加多颜色通过率标志\n无聊的-people 不懂就问，哪首歌外号是米饭\n晨寂梦怡 今天刷新记录了吗\nAaA国服管家 raputa+黑盒😸',
    Ranks:'◇はいく*SF◇ 302.9929\nKEITA・∀・ 302.9926\nあたまキボォトス 302.9926\nDAI-KUN 302.9921\nYOSHI☆NX 302.9910'
  };
  const live={Name:'maimai でらっくす',Channel:'个人转播 · 非官方',Welcome:'',News:'maimai でらっくす　✦　现场转播',Chat:'',Ranks:''};
  const edited=new Set(),covers=new Map(),records=[];
  let pc=null,showLoss=false,dirty=true,wasPreview,previousSource,previousChart,previousSecond;
  const text=(id,value)=>{el(id).textContent=value};
  const node=(tag,content,cls)=>{
    const e=document.createElement(tag);e.textContent=content;if(cls)e.className=cls;return e;
  };
  const lines=key=>el('edit'+key).value.split('\n').map(s=>s.trim()).filter(Boolean);
  const japan=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Tokyo',hour:'2-digit',minute:'2-digit',second:'2-digit'});
  const tick=()=>text('japan',japan.format(new Date()));
  tick();setInterval(tick,1000);
  function art(target,track){
    target.className='art'; target.replaceChildren();
    const url=covers.get(track.name);
    if(url){
      const img=new Image();img.alt='';img.src=url;target.append(img);
    }else if(track.skin)target.classList.add(track.skin);
    else target.textContent=track.name==='—'?'—':Array.from(track.name).slice(0,2).join('');
  }
  function current(sample){
    if(sample)return {name:'氷滅の135小節',artist:'大国奏音',difficulty:'MASTER',rating:'14+',skin:'ice'};
    if(chart===waitingChart)return {name:'等待谱面',artist:'未匹配曲目'};
    return {name:chart.songTitle||chart.title,artist:chart.artist,difficulty:chart.difficulty,rating:chart.rating,chartType:chart.chartType};
  }
  function songCard(track){
    art(el('jacket'),track);
    text('title',track.name);text('artist',track.artist||'');
    text('difficulty',track.difficulty||'');text('rating',track.rating||'');
    el('title').style.fontSize=(track.name.length>16?1.12:track.name.length>9?1.48:1.93)+'cqw';
    el('difficulty').style.background=({EXPERT:'#cf2955',BASIC:'#298e4d',ADVANCED:'#ca7515','Re:MASTER':'#ad70c4'})[track.difficulty]||'';
  }
  function setlist(track,sample){
    const other=records.filter(r=>r.name!==track.name || r.difficulty!==track.difficulty || r.chartType!==track.chartType);
    const list=sample?[{name:'ATLAS RUSH',skin:'atlas'},track,{name:'魔法仕掛けのファンタジア',skin:'magic'}]:[...other.slice(-2),track];
    while(list.length<3)list.push({name:'—'});
    el('setlist').replaceChildren(...list.map(item=>{
      const row=node('div','','track'),cover=node('div',''),copy=node('div',''),title=node('div','','name');
      art(cover,item);title.append(node('b',item.name));
      if(item===track){
        row.classList.add('active');
        title.append(node('small',item.name==='等待谱面'?'匹配中':'正在打'));
      }
      copy.append(title,node('p',item.score ? [item.chartType,item.difficulty,(item.estimated?'估算 ':'')+item.score].filter(Boolean).join(' ') : (item.name==='—'?'待选曲':sample?'本 PC 未完成':item.difficulty||'本曲进行中')));
      row.append(cover,copy);return row;
    }));
  }
  function standings(sample){
    const ranks=lines('Ranks').slice(0,5);
    text('totalLabel',(sample||pc?'本 PC 合计':'本场合计')+(records.some(r=>r.estimated)?' · 含估算':''));
    text('completed',sample?'0/3 首':records.length+' 首');
    const total=records.reduce((sum,item)=>sum+Math.round(parseFloat(item.score)*10000),0);
    text('totalScore',records.length?(total/10000).toFixed(4)+'%':'还没有完成的歌');
    el('totalScore').classList.toggle('numeric',!!records.length);
    text('rankLabel',ranks.length?sample?'官方预选榜 12/9 07:00':'本场排行榜':'本曲音符');
    text('rankHint',ranks.length?'本场转播记录':chart.notes.length+' NOTES');
    el('distribution').hidden=!!ranks.length;
    el('ranking').replaceChildren(...ranks.map((line,i)=>{
      const row=node('div','','rank'),parts=line.split(/\s+/);
      const score=parts.length>1?parts.pop():'';
      row.append(node('i',i+1),node('b',parts.join(' ')),node('span',score));
      return row;
    }));
  }
  function content(sample){
    for(const key of Object.keys(preview)){
      if(!edited.has(key))el('edit'+key).value=(sample?preview:live)[key];
    }
    text('showName',el('editName').value);text('channel',el('editChannel').value);
    const welcome=el('editWelcome').value;
    text('greeting',welcome);
    fitWelcome();
    const news=lines('News'),ticker=el('ticker');
    // Two equal groups for a seamless marquee. Repeat short headlines to fill the strip.
    const group=node('div','');
    ticker.replaceChildren();ticker.parentElement.hidden=!news.length;
    if(news.length){
      const copies=Math.max(1,Math.ceil(74/(news.join('').length+news.length*3)));
      for(let i=0;i<copies;i++)for(const line of news)group.append(node('span',line));
      ticker.append(group,group.cloneNode(true));
    }
    const chat=lines('Chat');
    el('comments').replaceChildren(...chat.map(line=>{
      const entry=node('p',''),parts=line.split(/\s+/);
      if(parts.length>1)entry.append(node('b',parts.shift()));
      entry.append(parts.join(' '));return entry;
    }));
    el('swapFeed').hidden=!chat.length;
    el('comments').hidden=showLoss||!chat.length;
    el('lossFeed').hidden=!el('comments').hidden;
    text('swapFeed',showLoss?'查看留言':'查看失分');
  }
  for(const key of Object.keys(preview)){
    el('edit'+key).oninput=()=>{edited.add(key);if(key==='Chat')showLoss=false;dirty=true};
  }
  el('swapFeed').onclick=()=>{showLoss=!showLoss;dirty=true};
  el('coverFile').onchange=e=>{
    const file=e.target.files[0];if(!file)return;
    const key=current(wasPreview).name;
    if(covers.has(key))URL.revokeObjectURL(covers.get(key));
    covers.set(key,URL.createObjectURL(file));e.target.value='';dirty=true;
  };
  el('pcStart').onclick=()=>{
    if(!el('minutes').value||!el('minutes').reportValidity())return;
    pc={start:now(),duration:Number(el('minutes').value)*60};dirty=true;
  };
  el('pcStop').onclick=()=>{pc=null;dirty=true};
  el('recordSong').onclick=()=>{
    const score=scores[displayedScore]?.earned;
    const estimated=!!scores[displayedScore]?.assumed;
    const unresolved=chart.notes.some(n=>n.brk && n.assumedCritical ||
      !n.judgement && meter?.scoreCandidates?.has(n));
    if(chart===previewChart || displayedScore!==chart.notes.length || unresolved || pendingCount ||
       !/^\d+\.\d+%$/.test(score) || displayedAchievement?.earned!==score){
      text('showStatus','请等待全曲结算，复核待定失分、BREAK 分值和画面总分后再记录。');return;
    }
    const item={...current(false),score,estimated};
    const prev=records.findIndex(r=>r.name===item.name && r.difficulty===item.difficulty && r.chartType===item.chartType);
    if(prev>=0)records.splice(prev,1);
    records.push(item);dirty=true;text('showStatus','已记录 '+item.name+' '+score+(estimated?'（普通音符默认满分估算）':''));
  };
  el('clearSet').onclick=()=>{records.length=0;dirty=true;text('showStatus','已清空本场成绩')};
  return function(time,remaining){
    const sample=chart===previewChart&&!source;
    if(source!==previousSource){pc=null;previousSource=source;dirty=true}
    if(sample!==wasPreview||chart!==previousChart||dirty){
      const track=current(sample);
      content(sample);songCard(track);setlist(track,sample);standings(sample);
      text('mode',sample?'静态示例':video.srcObject?'直播采集':source?'本地录像':'谱面预览');
      el('edition').hidden=!sample && !track.chartType;
      text('edition',sample?'でらっくす':track.chartType||'');
      text('credit',sample?'转播 @yoshiki　/　非官方':track.name);
      text('timeLabel',sample||pc?'本 PC 剩余':'本曲剩余');
      text('sessionName',sample?'今日第 9 个 PC':track.difficulty||'maimai DX');
      text('roundLabel',sample?'第 1 把':'第 '+(records.length+1)+' 首');
      text('timeHint',pc?'按视频时间计时':sample?'按选曲时间推算':'按谱面时间推算');
      previousChart=chart;wasPreview=sample;dirty=false;previousSecond=null;
    }
    const timer=pc||(sample?{start:-96,duration:720}:null);
    const length=timer?timer.duration:chartEnd;
    const left=timer?Math.ceil(Math.max(0,Math.min(length,length+timer.start-time))):remaining;
    if(previousSecond!==left){
      text('remaining',!pc&&chart===waitingChart?'--:--':String(Math.floor(left/60)).padStart(2,'0')+':'+String(left%60).padStart(2,'0'));
      previousSecond=left;
    }
    el('progress').value=length>0?Math.min(1,left/length):0;
  };
})();
requestAnimationFrame(frame);
