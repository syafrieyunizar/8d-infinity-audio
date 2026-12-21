<div align="center">

<img src="icons/logo-256.png" alt="8D Infinity Audio logo" width="120" height="120">

# 8D Infinity Audio

**Live 8D audio for YouTube Music and YouTube.**<br>
**Audio 8D langsung untuk YouTube Music dan YouTube.**

<a href="https://github.com/syafrieyunizar/8d-infinity-audio/archive/refs/heads/main.zip"><img src="https://img.shields.io/badge/Download-ZIP-202020?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Download ZIP"></a>

[English](#english) · [Bahasa Indonesia](#bahasa-indonesia)

<img src="docs/panel-light.png" alt="Side panel, light theme" width="300">&nbsp;&nbsp;<img src="docs/panel-dark.png" alt="Side panel, dark theme" width="300">

<img src="docs/player-button.png" alt="8D button in the YouTube Music player bar" width="380">

</div>

---

## English

8D Infinity Audio is a Chrome extension that makes the music you play on YouTube Music or YouTube circle around your head, live. Nothing is downloaded and no server is involved: the sound is processed in your browser while it plays. **Use headphones.**

### Install

1. Click **Download ZIP** above and unzip it. You get a folder named `8d-infinity-audio-main`.
2. In Chrome, open `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose the `8d-infinity-audio-main` folder (the one that contains `manifest.json`).
4. Keep the folder: Chrome runs the extension from it.

Requires Chrome 116 or later on desktop.

### Use

- Play a song on [music.youtube.com](https://music.youtube.com) and click the **8D** button in the player bar.
- Click the extension icon to open the **side panel**: on/off, live view of where the sound is, presets, speed, distance, room, and light or dark theme.
- Press <kbd>Alt</kbd> + <kbd>8</kbd> to turn 8D on or off from anywhere.
- Tabs that were open before installing need a reload.

### Update

Download the ZIP again, replace the old folder, then click reload (↻) on the 8D Infinity Audio card in `chrome://extensions`.

---

## Bahasa Indonesia

8D Infinity Audio adalah ekstensi Chrome yang membuat lagu di YouTube Music atau YouTube terdengar berputar mengelilingi kepala, secara langsung. Tidak ada yang diunduh dan tidak ada server: suara diproses di browser saat lagu diputar. **Pakai headphone.**

### Cara pasang

1. Klik **Download ZIP** di atas, lalu ekstrak. Hasilnya folder `8d-infinity-audio-main`.
2. Di Chrome, buka `chrome://extensions` dan nyalakan **Developer mode** (kanan atas).
3. Klik **Load unpacked**, lalu pilih folder `8d-infinity-audio-main` (yang berisi `manifest.json`).
4. Jangan hapus foldernya: Chrome menjalankan ekstensi dari folder itu.

Butuh Chrome 116 atau lebih baru, versi desktop.

### Cara pakai

- Putar lagu di [music.youtube.com](https://music.youtube.com), lalu klik tombol **8D** di player bar.
- Klik ikon ekstensi untuk membuka **side panel**: on/off, tampilan posisi suara secara langsung, preset, kecepatan, jarak, ruang, dan tema terang atau gelap.
- Tekan <kbd>Alt</kbd> + <kbd>8</kbd> untuk menyalakan atau mematikan 8D dari mana saja.
- Tab yang sudah terbuka sebelum ekstensi dipasang perlu di-reload.

### Cara update

Download ZIP lagi, timpa folder lama, lalu klik reload (↻) pada kartu 8D Infinity Audio di `chrome://extensions`.

---

## How it works

| Technique | Why |
|---|---|
| HRTF panning (`PannerNode`, `panningModel: 'HRTF'`) | Front and back cues, so sound circles *around* the head instead of ping-ponging inside it |
| Bass below the crossover (150 Hz) summed to mono and kept centred | Keeps the punch; panned bass is what makes most 8D tiring |
| Stereo orbit (default) | Left and right channels circle as a pair, `spread` degrees apart, so instruments stay separated and the centred vocal still moves |
| Static room (convolution reverb, 18 ms pre-delay) | The source moves, the room doesn't: pushes the sound outside the head. More reverb the further away |
| Motion on the audio thread | Oscillators drive the panners' position, so rotation stays smooth in background tabs |
| Click-free changes | Speed re-anchors phase, patterns morph over 0.6 s, on/off is a 0.4 s crossfade with an untouched bypass path |
| Loudness matched | Every preset is within ±0.5 dB of the original; limiter at -1.5 dBFS |

### Project layout

```
manifest.json
background.js          side panel, toolbar icon and badge, Alt+8
src/shared.js          presets, limits, motion patterns
src/engine.js          Web Audio engine
src/content.js         connects the engine to the page, player bar button
src/content.css        player bar button
panel/                 side panel UI (light and dark)
fonts/                 Plus Jakarta Sans, Inter, Sometype Mono (SIL OFL 1.1, licenses included)
DESIGN.md              design tokens and rules
test/engine-test.html  offline render tests (loudness, rotation, clicks)
```
