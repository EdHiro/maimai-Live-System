'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {openMaidata}=require('../simai');
const {identifyAudio}=require('../fingerprint');
const {ChartComparison}=require('../chart-match');
const root=path.join(__dirname,'../test');
const read=dir=>openMaidata(fs.readFileSync(path.join(root,dir,'maidata.txt'),'utf8'));
const fixtures=[['','ST'],['[ST] PANDORA PARADOXXX','ST'],['[DX] M@GICAL☆CURE! LOVE ♥ SHOT!','DX']];
const lane=n=>n.type==='TAP'||n.type==='HOLD';
let tested=0;
for(const [dir,type] of fixtures){
  const song=read(dir);
  assert.equal(song.chartType,type);
  const candidates=song.levels.map(level=>({level,chart:song.parse(level),offset:3.25}));
  for(const target of candidates){
    const comparison=new ChartComparison(candidates);
    const notes=target.chart.notes.filter(n=>lane(n)&&n.time>=32&&n.time<48);
    notes.forEach((n,i)=>{
      if(i%4===1)return;
      const obj={...n,tap:n.type==='TAP'&&!n.star};
      const at=n.time+target.offset+((i%5)-2)*.015;
      comparison.observe(obj,at);
      comparison.observe(obj,at+.01);
    });
    const result=comparison.compare(48+target.offset);
    assert.equal(result.winner,target,target.chart.title+' '+result.best.hits+'/'+result.total);
    assert.ok(result.total<=notes.length);
    assert.ok(!target.chart.notes.some(n=>n.judgement));
    assert.equal(comparison.compare(70).winner,null);
    tested++;
  }
}
console.log('PASS',tested,'source difficulties with simulated 25% drops, duplicates, ±30 ms jitter and expiry');
const make=(prefix,pattern,dir)=>openMaidata('&title='+prefix+' Test\n&artist=A\n&inote_5=(120){4}'+pattern+',E',dir);
const st=make('[ST]','1,2,3,4,5,6,7,8');
const dx=make('[DX]','8,7,6,5,4,3,2,1');
assert.equal(st.songKey,dx.songKey);
assert.equal(make('','1').chartType,undefined);
assert.equal(make('','1','root/[DX] Test').chartType,'DX');
const frames=Array.from({length:60},(_,i)=>({hashes:[i],time:i*.05+4}));
const track=(song,delay)=>({song,index:new Map(frames.map((f,i)=>[i,[f.time-delay]]))});
const hit=identifyAudio([track(st,2),track(dx,3)],frames);
assert.deepEqual(hit.variants.map(v=>v.offset),[2,3]);
assert.equal(identifyAudio([track(st,2),track({...dx,songKey:'different'},3)],frames),null);
const choices=hit.variants.map(v=>({chart:v.track.song.parse('5'),offset:v.offset}));
const target=choices[1];
function simulate(list,notes=target.chart.notes,lag=0){
  const check=new ChartComparison(list);
  for(const n of notes)check.observe(n,n.time+target.offset+lag);
  return check.compare(7);
}
assert.equal(simulate(choices).winner,target);
assert.equal(simulate([target,{...target}]).winner,null);
assert.equal(simulate(choices,target.chart.notes.slice(0,6)).winner,null);
assert.equal(simulate(choices,target.chart.notes,.16).winner,null);
assert.equal(simulate(choices,target.chart.notes.map(n=>({...n,type:'HOLD'}))).winner,null);
assert.equal(simulate(choices,target.chart.notes.map(n=>({...n,star:true}))).winner,null);
assert.equal(simulate(choices,target.chart.notes.map(n=>({...n,brk:true}))).winner,null);
assert.equal(simulate(choices,target.chart.notes.map(n=>({...n,time:0}))).winner,null);
console.log('PASS ST/DX with distinct offsets, unrelated audio ties, ambiguous charts, insufficient evidence and incompatible objects');
