'use strict';

// At most one frame runs and one waits. Only the most recent waiting frame
// matters; never let an overloaded worker build seconds of broadcast delay.
class MeterReader{
  constructor(deliver,status){
    this.deliver=deliver;this.status=status;
    this.generation=0;this.worker=null;this.disabled=false;
    this.reset();
  }
  reset(){
    this.generation++;
    this.pending=null;this.region=null;this.last=-Infinity;this.config=null;
  }
  start(){
    if(this.worker || this.disabled)return;
    try{
      const worker=new Worker('ocr-worker.js');
      this.worker=worker;
      worker.onmessage=e=>this.finish(e.data);
      worker.onerror=e=>{e.preventDefault();this.fallback();};
      worker.onmessageerror=()=>this.fallback();
    }catch{this.fallback();}
  }
  fallback(){
    this.worker?.terminate();this.worker=null;this.disabled=true;
    clearTimeout(this.timer);
    this.active=null;
    this.status('本机同步识别');
    const next=this.pending;this.pending=null;
    if(next)this.send(next);
  }
  submit(time,region,points,image){
    if(region!==this.region || time<this.last || image.width!==this.width || image.height!==this.height){
      this.reset();this.region=region;this.width=image.width;this.height=image.height;
    }
    if(time===this.last)return;
    this.last=time;
    const frame={time,region,points,image,generation:this.generation};
    this.start();
    if(this.active)this.pending=frame;
    else this.send(frame);
  }
  send(frame){
    const {region,points,image}=frame;
    if(!this.worker){
      const start=performance.now();
      this.config??={...region,points};
      const value=readCenter(image,this.config);
      this.report(performance.now()-start);
      this.deliver(frame.time,region,value);
      return;
    }
    const packet={image};
    if(!this.config){
      packet.region={kind:region.kind,shift:region.shift,points,glyphs:region.glyphs||[]};
      this.config=packet.region;
    }
    this.active=frame;
    try{
      this.worker.postMessage(packet,[image.data.buffer]);
      this.timer=setTimeout(()=>this.fallback(),3000);
    }catch{
      this.config=null;this.pending=frame;this.fallback();
    }
  }
  report(ms){
    this.mean=this.mean==null?ms:this.mean*.9+ms*.1;
    const now=performance.now();
    if(this.reported==null || now-this.reported>500){
      this.status((this.worker?'后台识别':'本机同步识别')+' · 离线神经网络 OCR '+this.mean.toFixed(2)+' ms');
      this.reported=now;
    }
  }
  finish(result){
    clearTimeout(this.timer);
    const frame=this.active;
    this.active=null;
    const next=this.pending;this.pending=null;
    if(frame && frame.generation===this.generation && this.last-frame.time<=.25){
      const glyphs=frame.region.glyphs;
      if(glyphs && result.added.length){
        glyphs.push(...result.added);
        glyphs.harvested=(glyphs.harvested||0)+result.added.length;
      }
      this.report(result.ms);
      this.deliver(frame.time,frame.region,result.value);
    }
    if(next && next.generation===this.generation)this.send(next);
  }
}
if(typeof module!=='undefined')module.exports={MeterReader};
