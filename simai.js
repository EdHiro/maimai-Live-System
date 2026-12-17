'use strict';

// Parse the chart's musical timing independently of the video's calibration.
function openMaidata(text, directory='') {
  const fields = new Map();
  const headers = [...text.trimStart().matchAll(/^&([\w]+)[ \t]*=/gm)];
  text = text.trimStart();
  headers.forEach((h, i) => fields.set(h[1], text.slice(h.index + h[0].length, headers[i+1]?.index).trim()));
  const levels = [...fields.keys()].filter(k => /^inote_\d+$/.test(k) && fields.get(k))
    .map(k => k.slice(6)).sort((a,b) => b-a);
  if (!levels.length) throw Error('缺少 &inote_N 难度谱面');
  const names = ['','EASY','BASIC','ADVANCED','EXPERT','MASTER','Re:MASTER','宴'];
  const rawTitle=fields.get('title') || '未命名';
  const prefix=/^\[(ST|DX)\]\s*/i;
  const songTitle=rawTitle.replace(prefix,'') || rawTitle;
  const chartType=(prefix.exec(rawTitle) || prefix.exec(directory.split(/[\\/]/).at(-1)))?.[1].toUpperCase();
  const identity=chartType?'['+chartType+'] '+songTitle:rawTitle;
  const artist=fields.get('artist');
  const label = level => [names[level] || '难度 '+level, fields.get('lv_'+level)].filter(Boolean).join(' ');
  function parse(level) {
    const first = Number(fields.get('first_'+level) || fields.get('first') || 0);
    if (!Number.isFinite(first)) throw Error('无效的 first 偏移');
    let time = first, bpm = Number(fields.get('wholebpm')), divisor = 4, fixedStep = null;
    const notes = [];
    const tempos = [];
    if (bpm>0) tempos.push({time:first,bpm,beat:0});
    function positive(value) {
      const n = Number(value);
      if (!(n > 0 && Number.isFinite(n))) throw Error('缺少有效的 BPM 或时值');
      return n;
    }
    function timing(value) {
      const parts = value.split('#');
      let tempo = bpm, wait = 60 / positive(bpm), length = parts.pop();
      if (parts.length >= 2 && parts.length <= 3 && parts[1] === '') {
        if (!parts[0]) throw Error('无效等待时间');
        wait = Number(parts[0]);
        if (parts.length === 3) tempo = positive(parts[2]);
      }
      else if (parts.length === 1 && parts[0]) {
        tempo = positive(parts[0]); wait = 60/tempo;
      } else if (parts.length > 1) throw Error('未知时值');
      const fraction = /^(\d+):(\d+)$/.exec(length);
      const seconds = fraction ? 240 / positive(tempo) / positive(fraction[1]) * Number(fraction[2]) :
        parts.length && /^\d*\.?\d+$/.test(length) ? Number(length) : NaN;
      if (![seconds,wait].every(n => Number.isFinite(n) && n>=0)) throw Error('无效时值');
      return {seconds,wait};
    }
    function add(type, start, duration, flags, key, star=false, slideHead=false) {
      notes.push({id:level+'-'+notes.length,time:start,type,duration,key,star,slideHead,brk:flags.includes('b'),ex:flags.includes('x')});
    }
    function readNote(token) {
      if (/^[1-8]{2,}$/.test(token)) {
        for (const key of token) readNote(key);
        return;
      }
      const m = /^([1-8]|C[12]?|[ABDE][1-8])([bhxf$?!@]*)(.*)$/.exec(token);
      if (!m) throw Error('未知音符');
      const [,key,flags,tail] = m, touch = /^[A-E]/.test(key);
      if (flags.includes('h')) {
        const hold = /^\[([^\]]+)\]$/.exec(tail);
        if (tail && !hold) throw Error('无效长条');
        add(touch?'TOUCH_HOLD':'HOLD',time,hold?timing(hold[1]).seconds:240/positive(bpm)/1280,flags,key);
      } else if (!tail) add(touch?'TOUCH':'TAP',time,0,flags,key,flags.includes('$'));
      else {
        if (touch) throw Error('无效滑键起点');
        if (!/[?!]/.test(flags)) add('TAP',time,0,flags,key,!flags.includes('@'),true);
        for (const branch of tail.split('*')) {
          const segments = [...branch.matchAll(/((?:(?:V[1-8]{2}|(?:pp|qq|[-^<>vpqszw])[1-8])b?)+)\[([^\]]+)\](b?)/g)];
          if (!segments.length || segments.map(s=>s[0]).join('') !== branch) throw Error('未知滑键路径');
          const spans = segments.map(s=>timing(s[2]));
          // Each branch is judged at its own endpoint. Its star is a separate
          // TAP on the original key, including chained and forked slides.
          const endKey=segments.at(-1)[1].replace(/b$/,'').at(-1);
          add('SLIDE',time+spans[0].wait,spans.reduce((sum,s)=>sum+s.seconds,0),branch.includes('b')?'b':'',endKey);
          notes.at(-1).startKey=key;
          // Preserve every path token and its timing group. Combined tokens
          // share a duration estimate; exact internal segment timing is not
          // specified by the chart and remains a soft prediction prior.
          let from=key,elapsed=0;
          const route=[];
          segments.forEach((group,i)=>{
            const tokens=[...group[1].matchAll(/(V[1-8]|pp|qq|[-^<>vpqszw])([1-8])b?/g)];
            const duration=spans[i].seconds/tokens.length;
            for(const token of tokens){
              route.push({startKey:from,key:token[2],path:token[1],offset:elapsed,duration});
              from=token[2];elapsed+=duration;
            }
          });
          notes.at(-1).slideSegments=route;
          // Keep the final path marker even for chained/forked slides.
          notes.at(-1).slidePath=segments.at(-1)[1].match(/(V[1-8]|pp|qq|[-^<>vpqszw])[1-8]b?$/)[1];
        }
      }
    }
    const slots = fields.get('inote_'+level).replace(/\|\|[^\n]*/g,'').replace(/\s/g,'').split(',');
    for (const [i,raw] of slots.entries()) {
      try {
        let slot = raw, directive;
        while ((directive = /^(\(([^)]+)\)|\{([^}]+)\})/.exec(slot))) {
          if (directive[2]) {
            bpm = positive(directive[2]);
            const prev=tempos.at(-1);
            const beat=prev ? prev.beat+(time-prev.time)*prev.bpm/60 : 0;
            tempos.push({time,bpm,beat});
          }
          else if (directive[3].startsWith('#')) fixedStep = positive(directive[3].slice(1));
          else { divisor = positive(directive[3]); fixedStep = null; }
          slot = slot.slice(directive[0].length);
        }
        if (slot === 'E') break;
        if (slot) {
          const base = time;
          slot.split('`').forEach((each,index) => {
            time = base + index/1000;
            each.split('/').forEach(readNote);
          });
          time = base;
        }
        if (i+1<slots.length) time += fixedStep ?? 240/positive(bpm)/divisor;
      } catch (err) { throw Error('第 '+(i+1)+' 格「'+raw+'」：'+err.message); }
    }
    notes.sort((a,b)=>a.time-b.time);
    const clockCount=Number(fields.get('clock_count_'+level) || fields.get('clock_count') || 4);
    return {title:[identity,label(level)].join(' · '),songTitle,artist,chartType,
      clockCount:Number.isInteger(clockCount)&&clockCount>=0?clockCount:4,
      difficulty:names[level],rating:fields.get('lv_'+level),notes,end:time,tempos};
  }
  const songKey=fields.get('title') && songTitle!=='未命名'
    ? JSON.stringify([songTitle,artist||'']).normalize('NFKC').toLowerCase() : null;
  return {levels,label,parse,songKey,chartType,songTitle};
}
if (typeof module !== 'undefined') module.exports = {openMaidata};
