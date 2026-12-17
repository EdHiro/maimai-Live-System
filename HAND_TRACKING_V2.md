# maimai Auto Live — Hand Tracking v2

This update targets hand-shape tolerance and live tracking delay. It keeps the existing chart recognition, OCR, SLIDE and score pipeline intact.

## Changes

### Hand-shape tolerance

- The MediaPipe model still returns 21 landmarks per hand and supports up to two hands.
- Detection/presence/tracking thresholds are now more permissive (`0.25 / 0.25 / 0.30`) to help with gloves, side-on hands and brief partial occlusion.
- Hand size is normalized in playfield coordinates. The accepted projected palm-width range is widened to `1..96` instead of rejecting many close-camera hands.
- Touch candidates sample the fingertip and distal finger-pad region, not only one fingertip coordinate.
- Bent fingers are scored rather than globally discarded. Very folded fingers remain low-confidence unless a chart-aligned cue supports them.
- Five-finger chords are no longer discarded merely because more than three fingers are visible.
- Palm identity matching tolerates slower model intervals up to 520ms and uses palm scale, axis, handedness and bounded velocity. A handedness flip is a penalty, not an unconditional identity rejection.
- A palm-scale change alone no longer releases a touch; relative depth remains a weak release cue.

### Lower latency pipeline

- The worker tries the MediaPipe GPU delegate first and automatically falls back to CPU if unavailable or if GPU inference fails.
- The crop is resized to a maximum side of 448px before inference.
- `createImageBitmap` performs crop/resize where supported; a typed-array fallback is retained.
- The worker pipeline is latest-frame-only: one frame can be in inference and one pending frame is continually replaced by the newest frame. It never builds a FIFO of stale frames.
- The display path extrapolates landmarks by at most 120ms using the previous two model results. The original capture timestamp is preserved for event timing.
- Stale poses are accepted only within a measured, bounded age window (up to 480ms), and the diagnostic panel reports capture age and prediction lead.

## How to test

1. Open the project in Chrome or Edge.
2. Use the actual camera/browser capture containing the playfield and hands.
3. Select `机台外拍` if automatic field mode misclassifies the source.
4. Keep `外拍手部防遮挡` enabled.
5. Enable `手部追踪诊断`.
6. Test an open palm, curled fingers, side-on hand, black glove, light glove, both hands crossing, fast taps and a sustained slide.

The diagnostic line now includes:

- `GPU` or `CPU`: actual delegate in use.
- `推理`: worker inference duration.
- `采集龄`: age of the newest returned pose relative to the latest video frame.
- `预测`: amount of landmark extrapolation, capped at 120ms.
- `预处理`: crop/resize time.
- `帧间隔`: wall-clock interval between completed model results.
- `最新帧待处理`: whether a newer frame is waiting behind the current inference.

## Interpreting latency

- If `推理` is high (e.g. 150–300ms), the model/runtime is the bottleneck. GPU availability should be checked first.
- If `推理` is low but `采集龄` is high, inspect frame scheduling and capture cadence.
- If `采集龄` stays high but `预测` is 120ms, the overlay is being extrapolated but the model result itself is still late.
- If `帧间隔` is close to `推理`, the worker is saturated. Latest-frame replacement prevents extra queue delay, but it cannot make a slow model infer faster.

## Validation and limitations

Passed in this environment:

- `node --check contacts.js`
- `node --check hand-worker.js`
- `node --check field-monitor.js`
- `node tests/contacts.cjs`
- `node tests/playfield.cjs`
- `node tests/outline.cjs`
- `node tests/center-ocr.cjs`
- `node tests/skins.cjs`
- `node tests/vision-bench.cjs`
- `node vision.test.cjs`

Not validated here:

- Actual browser GPU delegate availability and GPU inference latency.
- Actual capture-device FPS and hand-detection recall on the user's camera footage.
- Real physical touch truth: a single monocular camera can only infer contact from visual evidence; it cannot directly measure finger-to-glass distance.

No recognition-rate or latency improvement percentage is claimed without testing the user's real footage and hardware.
