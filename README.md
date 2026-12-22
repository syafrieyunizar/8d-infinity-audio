<div align="center">

<img src="icons/logo-256.png" alt="8D Infinity Audio logo" width="120" height="120">

# 8D Infinity Audio

**Live 8D audio for YouTube Music and YouTube.**<br>
**Audio 8D langsung untuk YouTube Music dan YouTube.**

<a href="https://github.com/syafrieyunizar/8d-infinity-audio/archive/refs/heads/main.zip"><img src="https://img.shields.io/badge/Download-ZIP-202020?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Download ZIP"></a>

[English](#english) · [Bahasa Indonesia](#bahasa-indonesia)

<img src="docs/panel-light.png" alt="Side panel, light theme" width="300">&nbsp;&nbsp;<img src="docs/panel-dark.png" alt="Side panel, dark theme" width="300">

<img src="docs/player-menu.png" alt="8D button and quick menu in the YouTube Music player bar" width="380">

<img src="docs/welcome.png" alt="Welcome page with headphone test" width="640">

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

- Play a song on [music.youtube.com](https://music.youtube.com) and click the **8D** button in the player bar. Right-click it (or press and hold) for styles and movement.
- Click the extension icon to open the **side panel**, with light and dark themes.
- In the side panel, work from top to bottom. Most people only need step 1.
  1. **Style:** Classic, Chill, Concert or Party.
  2. **Movement:** Circle, Infinity, Pendulum, Drift, or Stay (the sound stays in one place: pick one of 8 directions, and above, at or below ear level).
  3. **Adjust:** speed, distance and room.
- **Undo** steps back through your changes; **Reset** returns to Classic. Both stay visible at the bottom.
- **3D sound map:** you are the mannequin, seen from behind. While the sound moves, drag L or R to change distance and width. With *Stay*, drag the ball anywhere around the head, up or down too. Drag empty space to turn the view; double-click to reset it.
- **More:** match the speed to the beat (*Auto* detects it, *Tap* follows your taps), height, *Vocals* only (the voice circles, the music stays wide), bass, and calm mode (movement slows after 15, 30 or 60 minutes).
- <kbd>Alt</kbd> + <kbd>Shift</kbd> + <kbd>8</kbd> turns 8D on or off; <kbd>Alt</kbd> + <kbd>Shift</kbd> + <kbd>9</kbd> opens the side panel.
- A welcome page with a **headphone test** opens after install; reopen it from the side panel.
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

- Putar lagu di [music.youtube.com](https://music.youtube.com), lalu klik tombol **8D** di player bar. Klik kanan (atau tekan dan tahan) untuk gaya suara dan pola gerak.
- Klik ikon ekstensi untuk membuka **side panel**, dengan tema terang dan gelap.
- Di side panel, ikuti dari atas ke bawah. Kebanyakan orang cukup sampai langkah 1.
  1. **Style:** Classic, Chill, Concert, atau Party.
  2. **Movement:** Circle, Infinity, Pendulum, Drift, atau Stay (suara diam di satu tempat: pilih 8 arah, lalu di atas, sejajar, atau di bawah telinga).
  3. **Adjust:** kecepatan, jarak, dan ruangan.
- **Undo** membatalkan perubahan satu per satu; **Reset** kembali ke Classic. Keduanya selalu terlihat di bawah.
- **Peta suara 3D:** kamu adalah manekinnya, dilihat dari belakang. Saat suara berputar, seret L atau R untuk mengatur jarak dan lebar. Pada mode *Stay*, seret bola ke mana saja di sekeliling kepala, termasuk ke atas dan ke bawah. Seret area kosong untuk memutar kamera; klik dua kali untuk kembali.
- **More:** samakan kecepatan dengan ketukan (*Auto* mendeteksi, *Tap* mengikuti ketukanmu), tinggi suara, *Vocals* (hanya vokal yang berputar, musik tetap lebar), bass, dan mode tenang (gerakan melambat setelah 15, 30 atau 60 menit).
- <kbd>Alt</kbd> + <kbd>Shift</kbd> + <kbd>8</kbd> menyalakan atau mematikan 8D; <kbd>Alt</kbd> + <kbd>Shift</kbd> + <kbd>9</kbd> membuka side panel.
- Halaman sambutan dengan **tes headphone** terbuka setelah install; bisa dibuka lagi dari side panel.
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
| Vocals focus (mid/side) | The mid (L+R) circles alone while the side (L-R) stays wide and still |
| Rear cue | Sounds behind you get slightly duller and quieter, so front and behind are easier to tell apart |
| Tempo detection | Bass onsets autocorrelated over 10 s; one turn = whole bars, folded into 3–20 s |

### Project layout

```
manifest.json
background.js          side panel, toolbar icon and badge, shortcuts, welcome page on install
src/shared.js          presets, limits, motion patterns
src/tempo.js           tempo detection
src/engine.js          Web Audio engine
src/content.js         connects the engine to the page, player bar button and menu
src/content.css        player bar button and menu
panel/                 side panel UI (light and dark), 3D sound map (viz.js, mannequin.js)
welcome/               welcome page and headphone test
fonts/                 Plus Jakarta Sans, Inter, Sometype Mono (SIL OFL 1.1, licenses included)
DESIGN.md              design tokens and rules
test/engine-test.html  offline render tests (loudness, rotation, clicks)
test/tempo.test.js     tempo detection test (node test/tempo.test.js)
test/panel.test.js     undo and style test (node test/panel.test.js)
```

## License

[MIT](LICENSE). Fonts are under the SIL Open Font License 1.1 (see `fonts/`).
