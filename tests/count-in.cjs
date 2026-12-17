'use strict';
const assert=require('node:assert/strict');
const {ClickDetector,countEnd,countSettings}=require('../count-in');
const {openMaidata}=require('../simai');
const fs=require('node:fs');
const chart=openMaidata(fs.readFileSync(__dirname+'/../test/maidata.txt','utf8')).parse('6');
assert.deepEqual(countSettings(chart),{count:4,bpm:180});
const shifted=openMaidata('&first=0.205\n&clock_count=3\n&wholebpm=120\n&inote_5=(160){4}1,2,E').parse('5');
assert.deepEqual(countSettings(shifted),{count:3,bpm:160});
assert.equal(shifted.notes[0].time,.205);
for(const [rate,bpm,count] of [[44100,180,4],[48000,160,3],[48000,205,4],[44100,90,8]]){
  const period=60/bpm,start=.382,zero=start+count*period;
  const data=new Float32Array(Math.ceil((zero+.3)*rate));
  for(let i=0;i<data.length;i++)data[i]=.005*Math.sin(2*Math.PI*210*i/rate);
  for(let beat=0;beat<count;beat++){
    const first=Math.round((start+beat*period)*rate);
    for(let i=0;i<rate*.05;i++)data[first+i]+=.55*Math.exp(-i/(rate*.012))*Math.sin(2*Math.PI*920*i/rate);
  }
  const detector=new ClickDetector();
  for(let i=0;i<data.length;i+=4096){
    const block=data.subarray(i,i+4096);
    detector.feed(block,rate,(i+block.length)/rate);
  }
  const actual=countEnd(detector.peaks,count,bpm);
  assert.ok(Math.abs(actual-zero)<.006,JSON.stringify({bpm,actual,zero}));
  assert.equal(countEnd(detector.peaks,count,bpm,zero+.06),actual);
  assert.equal(countEnd(detector.peaks,count,bpm,zero+period),null);
  assert.equal(countEnd(detector.peaks.slice(1),count,bpm),null);
  assert.equal(countEnd(detector.peaks.slice(0,-1),count,bpm),null);
  if(count>=4){
    const missing=detector.peaks.filter((p,i)=>i!==1);
    assert.ok(Math.abs(countEnd(missing,count,bpm)-zero)<.006);
    assert.equal(countEnd(missing.slice(1),count,bpm),null);
    assert.equal(countEnd(missing,count,bpm,zero+.13),null);
  }
  detector.feed(new Float32Array(4096),rate,zero+5);
  assert.equal(detector.peaks.length,0);
}
console.log('PASS count-in onsets, final beat duration, fingerprint cross-check, missing clicks, discontinuities and simai offsets');
