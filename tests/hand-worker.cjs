'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');

class FakeImageData {
  constructor(data,width,height){this.data=new Uint8ClampedArray(data);this.width=width;this.height=height;}
}
class FakeOffscreenCanvas {
  constructor(width,height){this.width=width;this.height=height;this.data=new Uint8ClampedArray(width*height*4);}
  getContext(){
    const canvas=this;
    return {
      putImageData(image){canvas.data=new Uint8ClampedArray(image.data);},
      drawImage(image){canvas.data=new Uint8ClampedArray(image.data||[]);},
      getImageData(){return new FakeImageData(canvas.data,canvas.width,canvas.height);}
    };
  }
}
const messages=[],timestamps=[];
const handA=Array.from({length:21},()=>({x:.5,y:.5,z:0}));
const handB=Array.from({length:21},()=>({x:.7,y:.5,z:0}));
let now=0,cost=0;
const self={location:{href:'http://localhost/hand-worker.js'},exports:{},postMessage:m=>messages.push(m)};
const context={self,URL,ImageData:FakeImageData,OffscreenCanvas:FakeOffscreenCanvas,
  Uint8Array,Uint8ClampedArray,Math,Promise,performance:{now:()=>now},
  importScripts(){
    self.exports.FilesetResolver={forVisionTasks:async()=>({})};
    self.exports.HandLandmarker={createFromOptions:async()=>({
      detectForVideo(input,timestamp){
        timestamps.push(timestamp);now+=cost;
        const value=input.data?.[0]||0;
        if(value>=40)return {landmarks:[handA,handB],handednesses:[
          [{categoryName:'Right',score:.9}],[{categoryName:'Left',score:.88}]]};
        if(value>=10)return {landmarks:[handA],handednesses:[[{categoryName:'Right',score:.9}]]};
        return {landmarks:[],handednesses:[]};
      },close(){}
    })};
  }
};
vm.runInNewContext(fs.readFileSync(require.resolve('../hand-worker.js'),'utf8'),context);
(async()=>{
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(messages[0]?.ready,true,'worker initializes');
  await self.onmessage({data:{pixels:new Uint8ClampedArray([0,0,0,255]),width:1,height:1,id:7,time:1}});
  let result=messages.at(-1);
  assert.equal(result.rawHandCount,0,'raw dark frame has no hand');
  assert.equal(result.enhancedRetry,true,'empty dark frame triggers enhancement retry');
  assert.equal(result.enhancedDetected,true,'luminance lift recovers a low-contrast hand');
  assert.equal(result.hands.length,1);

  await self.onmessage({data:{pixels:new Uint8ClampedArray([60,60,60,255]),width:1,height:1,id:8,time:1.033}});
  result=messages.at(-1);
  assert.equal(result.hands.length,2,'normal frame records both hands');

  now=200;
  await self.onmessage({data:{pixels:new Uint8ClampedArray([30,30,30,255]),width:1,height:1,id:9,time:1.066}});
  result=messages.at(-1);
  assert.equal(result.rawHandCount,1);
  assert.equal(result.missingHandRetry,true,'sudden loss of one of two tracked hands triggers a retry');
  assert.equal(result.enhancedDetected,true,'enhancement restores the second hand');
  assert.equal(result.hands.length,2);

  await self.onmessage({data:{pixels:new Uint8ClampedArray([0,0,0,255]),width:1,height:1,id:10,time:1.099}});
  result=messages.at(-1);
  assert.equal(result.enhancedRetry,false,'retry is throttled instead of doubling every empty frame');
  assert.ok(timestamps.every((value,index)=>index===0||value>timestamps[index-1]),
    'raw and retry passes use strictly increasing VIDEO timestamps');
  // Slow inference should publish the current result without a second pass.
  now=500;cost=80;
  const before=timestamps.length;
  await self.onmessage({data:{pixels:new Uint8ClampedArray([0,0,0,255]),width:1,height:1,id:11,time:1.132}});
  assert.equal(timestamps.length,before+1,'no duplicate inference on slow worker');
  assert.equal(messages.at(-1).enhancedRetry,false);
  await self.onmessage({data:{pixels:new Uint8ClampedArray([0,0,0,255]),width:1,height:1,id:12,time:1.165}});
  assert.equal(messages.at(-1).enhancedFirst,true,'enhance next fresh frame');
  assert.equal(messages.at(-1).hands.length,1);
  console.log('PASS low-contrast retry, second-hand recovery, monotonic timestamps and retry throttling');
})().catch(error=>{console.error(error);process.exitCode=1;});
