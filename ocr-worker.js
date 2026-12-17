'use strict';
importScripts('recognition.js','digit-model.js','numeric-ocr.js','center.js');
let target;
self.onmessage=({data})=>{
  const start=performance.now();
  if(data.region)target=data.region;
  const before=target.glyphs.length;
  const value=readCenter(data.image,target);
  const added=target.glyphs.slice(before);
  self.postMessage({value,added,ms:performance.now()-start});
};
