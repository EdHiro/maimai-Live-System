# maimai Auto Live

Windows quick start: install Python 3.8+ and double-click `start.cmd`. The launcher starts the local HUD service and opens the page in your browser. Keep the terminal window open while using the project.

- `VIDEO.md` — full usage guide for video input, calibration, chart recognition, OCR, touch regions and score review.
- `HAND_TRACKING_V2.md` — original hand-recognition and low-latency changes.
- `POV_DEBOUNCE_V3.md` — first-person POV tracking and judgement-zone debounce.
- `HAND_TOUCH_V4.md` — general hand shapes, touch release hysteresis, low-contrast retry and low-FPS tracking continuity.
- `VIDEO_HAND_V6.md` — portrait first-person footage analysis, full-width POV hand ROI, coloured/grey glove occlusion masks and test results.
- `tests/` — regression tests for touch tracking, playfield geometry, OCR, skins and vision logic.
- `tools/analyze-pov-stream.cjs` — offline FFmpeg raw-frame diagnostic for POV ring geometry and colour-occlusion masks (not MediaPipe accuracy).

## Hand tracking quick test

1. Open **视频源与画面识别** and capture the camera/browser source that visibly contains both the maimai playfield and the player's hands.
2. Choose **机台外拍** or **第一人称** as appropriate.
3. Keep **外拍手部防遮挡** enabled and enable **手部追踪诊断**.
4. For portrait POV footage, v6 expands the hand ROI to include the full video width. GPU uses up to 512px input; CPU stays at 448px to limit latency.
5. Test open palm, curled fingers, side-on hand, black/light/coloured gloves, both hands crossing, fast taps and slides.
6. Read `GPU/CPU`, `推理`, `采集龄`, `预测`, `预处理`, `帧间隔`, `ROI` dimensions, low-contrast retry and pending-contact reasons in the diagnostic line.

The GPU delegate is attempted first and CPU fallback is automatic. A single camera estimates contact; it does not measure physical finger-to-glass distance. Test real accuracy and latency with the user's actual camera footage before treating the estimates as physical touch truth.

## Automated checks

Run the following from the project directory:

```bash
node --check contacts.js
node --check hand-worker.js
node --check field-monitor.js
node tests/contacts.cjs
node tests/hand-worker.cjs
node tests/playfield.cjs
node tests/outline.cjs
node tests/center-ocr.cjs
node tests/skins.cjs
node tests/vision-bench.cjs
node vision.test.cjs
```

The v4 additions and their limitations are documented in `HAND_TOUCH_V4.md`; v6's sample-specific changes and limitations are documented in `VIDEO_HAND_V6.md`.

## v7 谱面元素识别

详见 [NOTE_ELEMENTS_V7.md](NOTE_ELEMENTS_V7.md)。运行 `node tests/note-elements-v7.cjs` 可复测暗部贴图、HOLD 圆头及独立滑轨候选。需要 Python 与 Pillow（只用于测试）。

## v8 SLIDE 方向和路径片段

详见 [SLIDE_DIRECTION_V8.md](SLIDE_DIRECTION_V8.md)。运行 `node tests/slide-direction-v8.cjs`（需要 Python 与 Pillow）。箭头尖凹连接仅为视觉诊断，独立于成绩判定。

## v9 谱面融合触摸预测

详见 [CHART_CONTACT_V9.md](CHART_CONTACT_V9.md)。导入并校准谱面，启用「谱面融合触摸预测」。紫色为独立的预测触区，不写入成绩。运行 `node tests/chart-contact-v9.cjs` 进行专项回归。
