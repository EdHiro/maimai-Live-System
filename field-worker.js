'use strict';
importScripts('playfield.js');
self.onmessage=({data})=>{
  const {image,hint,mode}=data;
  self.postMessage(playfield.detect(image,hint,mode));
};
