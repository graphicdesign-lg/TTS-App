# Natural Read

Text-to-speech app for Windows. Paste or type text, then listen to it or export it to audio. It runs on your own PC and uploads nothing.

## Features
- Paste, copy, open `.txt` files, drag and drop
- Select part of the text and press Play to read only that part
- Reads with Windows voices, including Windows **Natural** voices
- Export to WAV (and MP3 if ffmpeg is installed)
- Speed, pitch and volume controls, with sentence highlighting

## Quick start
1. Open `index.html` in Microsoft Edge or Chrome. The browser voices work straight away.
2. For the most natural voices, open **Voices to choose from** and click **Download model** under Kokoro (about 90 MB, once). Kokoro-82M is Apache-2.0 licensed.
3. Start the voice server. Open a terminal in this folder and run:
   ```
   node neural\server.js
   ```
   Keep the window open.
4. In the app, click **↻ Recheck voices**. Windows voices appear at the top of the list.

Requirements: Windows 10 or 11, and Node.js (it's used only for the local voice server).

## Voice downloads
Nothing is downloaded automatically. Optional voice models are listed under "Voices to choose from", and each one downloads only when you click its button.

## Files
- `index.html`: the app (one file, no build step)
- `neural/server.js`: local server on `127.0.0.1:8765` that talks to Windows speech and any optional voice engines
- `neural/list-windows-voices.ps1`, `neural/synth-windows.ps1`: Windows speech helpers
