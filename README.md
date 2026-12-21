# 8D Infinity Audio

Chrome extension (Manifest V3) that turns YouTube Music and YouTube into 8D audio, live, in the page. No download, no server: the page's own `<video>` element is routed through a Web Audio graph.

Use headphones.

## Install (developer mode)

1. Open `chrome://extensions`.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and pick this folder.
4. Open https://music.youtube.com, play a song, and click the **8D** button in the player bar.

Tabs that were open before installing need a reload.

## How it sounds good

| Technique | Why |
|---|---|
| HRTF panning (`PannerNode`, `panningModel: 'HRTF'`) | Front and back cues, so sound circles *around* the head instead of ping-ponging inside it |
| Bass below the crossover (150 Hz) summed to mono and kept centred | Keeps the punch; panned bass is what makes most 8D tiring |
| Stereo orbit (default) | Left and right channels are two sources circling as a pair, `spread` degrees apart, so instruments stay separated and the centred vocal still moves |
| Static room (convolution reverb, decorrelated stereo IR, 18 ms pre-delay) | The source moves, the room doesn't: pushes the sound outside the head. More reverb the further away |
| Motion on the audio thread | Oscillators drive the panners' position params, so rotation stays smooth in background tabs. All oscillators share one rate signal and stay phase-locked |
| Click-free changes | Speed re-anchors phase, patterns morph over 0.6 s, on/off is a 0.4 s crossfade with a pristine bypass path |
| Loudness matched | Makeup gain calibrated so every preset is within ±0.5 dB of the original; limiter at -1.5 dBFS |

## Files

```
manifest.json
background.js        service worker: toolbar icon and badge, Alt+8 shortcut, defaults
src/shared.js        presets, limits, motion patterns (shared by all parts)
src/engine.js        Web Audio engine
src/content.js       attaches the engine to the page, player bar button
src/content.css      player bar button
popup/               popup UI (switch, visualiser, presets, sliders)
icons/
test/engine-test.html  offline render tests (loudness, rotation, clicks)
```

Settings live in `chrome.storage.local` under `settings`; every open tab follows changes live.

## Notes

- Audio only starts after Chrome allows it on the page (usually a click). Until then the button shows a spinner and "click to start"; the page's sound is never muted.
- The player bar button falls back to a floating button if YouTube Music changes its layout.
- Design tokens follow `DESIGN.md` (monochrome, Roboto, WCAG 2.2 AA, visible focus).
