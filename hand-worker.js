'use strict';
// Dedicated worker keeps MediaPipe off the UI thread. Prefer GPU, fall back to
// CPU, and retry empty low-contrast frames with a restrained luminance lift.
self.exports={};
importScripts('vendor/hand/vision_bundle.js');
(async()=>{
  const root=new URL('vendor/hand/',self.location.href);
  const files=await self.exports.FilesetResolver.forVisionTasks(new URL('wasm',root).href);
  const options=delegate=>({
    baseOptions:{modelAssetPath:new URL('hand_landmarker.task',root).href,delegate},
    runningMode:'VIDEO',
    numHands:2,
    // Keep the detector permissive for gloves, side-on hands and partial views.
    // False positives are filtered by palm geometry and temporal contact logic.
    minHandDetectionConfidence:.25,
    minHandPresenceConfidence:.25,
    minTrackingConfidence:.30
  });
  let detector=null,delegate='CPU',clock=0,processing=false,initWarning='';
  let lastEnhancedAttempt=-Infinity,lastGoodHandCount=0,lastGoodHandAt=-Infinity,enhanceNext=false;
  async function create(name){
    return self.exports.HandLandmarker.createFromOptions(files,options(name));
  }
  try{
    try{
      detector=await create('GPU');
      delegate='GPU';
    }catch(gpuError){
      detector=await create('CPU');
      delegate='CPU';
      initWarning='GPU 不可用，已回退 CPU：'+String(gpuError);
    }
  }catch(error){
    self.postMessage({error:'HandLandmarker initialization failed: '+String(error)});
    return;
  }
  self.postMessage({ready:true,delegate,warning:initWarning});

  function asImageData(source){
    if(typeof OffscreenCanvas==='undefined')return null;
    const width=source.width,height=source.height;
    if(!width||!height)return null;
    const canvas=new OffscreenCanvas(width,height);
    const context=canvas.getContext('2d',{willReadFrequently:true});
    if(!context)return null;
    if(typeof ImageData!=='undefined' && source instanceof ImageData)
      context.putImageData(source,0,0);
    else context.drawImage(source,0,0,width,height);
    return context.getImageData(0,0,width,height);
  }
  const liftLut=new Uint8Array(256);
  for(let i=0;i<256;i++)
    liftLut[i]=Math.max(0,Math.min(255,Math.round(Math.pow(i/255,.74)*255*.92+12)));
  function enhanceLowContrast(source){
    const frame=asImageData(source);
    if(!frame)return null;
    const data=frame.data;
    for(let i=0;i<data.length;i+=4){
      data[i]=liftLut[data[i]];
      data[i+1]=liftLut[data[i+1]];
      data[i+2]=liftLut[data[i+2]];
    }
    return frame;
  }
  async function detect(input,timestamp){
    try{return detector.detectForVideo(input,timestamp);}
    catch(firstError){
      if(delegate==='GPU'){
        try{detector.close?.();}catch{}
        detector=await create('CPU');
        delegate='CPU';
        try{return detector.detectForVideo(input,timestamp);}
        catch(cpuError){
          if(input instanceof ImageData)throw cpuError;
          const pixels=asImageData(input);
          if(!pixels)throw cpuError;
          return detector.detectForVideo(pixels,timestamp);
        }
      }
      if(!(input instanceof ImageData)){
        const pixels=asImageData(input);
        if(pixels)return detector.detectForVideo(pixels,timestamp);
      }
      throw firstError;
    }
  }
  self.onmessage=async({data:frame})=>{
    if(processing){frame.bitmap?.close?.();return;}
    processing=true;
    const {bitmap,pixels,width,height,id,time}=frame;
    let input=bitmap;
    try{
      if(!input)input=new ImageData(pixels,width,height);
      // VIDEO timestamps must be strictly increasing, including after seeking
      // backwards. A fallback pass gets its own monotonic timestamp.
      clock=Math.max(clock+1,Math.round(time*1000));
      const started=performance.now();
      const enhancedFirst=enhanceNext;
      enhanceNext=false;
      const initial=enhancedFirst?enhanceLowContrast(input)||input:input;
      const raw=await detect(initial,clock);
      let result=raw,enhancedRetry=false,enhancedDetected=false,enhancedMs=0,missingHandRetry=false;
      const rawCount=raw?.landmarks?.length||0;
      const now=performance.now();
      const likelyMissingSecondHand=lastGoodHandCount>=2 && rawCount<lastGoodHandCount &&
        now-lastGoodHandAt<450;
      // Retry empty frames, and briefly retry a sudden two-hands -> one-hand
      // drop. Throttle to 10 Hz so normal tracking does not pay a second pass.
      if(!enhancedFirst && (rawCount===0 || likelyMissingSecondHand) && now-lastEnhancedAttempt>=100){
        // Expensive duplicate inference delays the already usable first hand.
        // On slow devices, try enhancement on the next fresh frame instead.
        if(now-started>45){enhanceNext=true;lastEnhancedAttempt=now;}
        else {
        lastEnhancedAttempt=now;
        const enhanced=enhanceLowContrast(input);
        if(enhanced){
          enhancedRetry=true;
          missingHandRetry=likelyMissingSecondHand;
          const retryStarted=performance.now();
          clock=Math.max(clock+1,Math.round(time*1000)+1);
          const retry=await detect(enhanced,clock);
          enhancedMs=performance.now()-retryStarted;
          const retryCount=retry?.landmarks?.length||0;
          if(retryCount>rawCount){result=retry;enhancedDetected=true;}
        }
      }
      }
      const resultCount=result?.landmarks?.length||0;
      const resultTime=performance.now();
      if(resultCount>=lastGoodHandCount || resultTime-lastGoodHandAt>=450){
        lastGoodHandCount=resultCount;
        lastGoodHandAt=resultTime;
      }
      const inferenceMs=performance.now()-started;
      const handedness=(result.handednesses||[]).map(items=>items?.[0]?.categoryName||'Unknown');
      const handednessScores=(result.handednesses||[]).map(items=>items?.[0]?.score??0);
      self.postMessage({hands:result.landmarks||[],handedness,handednessScores,
        time,id,inferenceMs,delegate,enhancedRetry,enhancedDetected,enhancedMs,
        rawHandCount:rawCount,missingHandRetry,enhancedFirst});
    }catch(error){
      self.postMessage({error:'HandLandmarker inference failed: '+String(error),id});
    }finally{
      bitmap?.close?.();
      processing=false;
    }
  };
})();
