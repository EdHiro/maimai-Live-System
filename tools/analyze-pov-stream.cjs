'use strict';
// Offline POV geometry + colour-occlusion diagnostic.
// Input: raw RGBA frames on stdin (default 640x1280, 30 FPS).
// This does NOT run MediaPipe and must not be interpreted as hand-detection accuracy.
const field = require('../playfield.js');
const contacts = require('../contacts.js');
const width = Number(process.env.VIDEO_WIDTH || 640);
const height = Number(process.env.VIDEO_HEIGHT || 1280);
const fps = Number(process.env.VIDEO_FPS || 30);
const frameBytes = width * height * 4;
if (!Number.isInteger(width) || !Number.isInteger(height) || width < 16 || height < 16 || !(fps > 0)) {
  throw new Error('Invalid VIDEO_WIDTH / VIDEO_HEIGHT / VIDEO_FPS');
}
let buffer = Buffer.alloc(0), frame = 0, ring = null, zones = null;
let fitted = 0, failed = 0, forearmFrames = 0, chromaticFrames = 0;
let previousCenter = null;
const centerSteps = [];
const tracker = contacts.tracker();
function processFrame(raw) {
  const image = { data: new Uint8ClampedArray(raw.buffer, raw.byteOffset, raw.byteLength), width, height };
  const time = frame / fps;
  let next = null;
  if (!ring) next = field.detect(image, null, 'pov');
  else next = field.followPov(image, ring, time);
  if (next) {
    ring = next;
    zones = field.sensors(ring);
    fitted++;
    if (previousCenter) centerSteps.push(Math.hypot(ring.x - previousCenter.x, ring.y - previousCenter.y));
    previousCenter = { x: ring.x, y: ring.y };
  } else {
    failed++;
  }
  if (ring && zones) {
    const state = tracker.update(image, ring, zones, time, null, [], time);
    if (state.types.has('前臂遮挡')) forearmFrames++;
    if (state.types.has('彩色手套/袖口遮挡')) chromaticFrames++;
  }
  frame++;
}
function percentile(values, p) {
  if (!values.length) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))];
}
process.stdin.on('data', chunk => {
  buffer = buffer.length ? Buffer.concat([buffer, chunk]) : chunk;
  while (buffer.length >= frameBytes) {
    const raw = buffer.subarray(0, frameBytes);
    buffer = buffer.subarray(frameBytes);
    processFrame(raw);
  }
});
process.stdin.on('end', () => {
  const result = {
    frames: frame,
    width,
    height,
    fps,
    ringFitFrames: fitted,
    ringFitFailures: failed,
    ringFitRate: frame ? fitted / frame : null,
    centerStepMedianPx: percentile(centerSteps, .5),
    centerStepP95Px: percentile(centerSteps, .95),
    forearmMaskFrames: forearmFrames,
    chromaticMaskFrames: chromaticFrames,
    note: 'Geometry and colour-occlusion diagnostics only; no MediaPipe inference or physical touch ground truth.'
  };
  if (buffer.length) result.trailingBytesIgnored = buffer.length;
  if (ring) result.lastRing = { x: ring.x, y: ring.y, xx: ring.xx, yy: ring.yy };
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
});
