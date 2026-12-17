// Natural Read: local neural voice server.
// Runs the Piper text-to-speech engine on this PC. Nothing is downloaded at startup:
// the engine and each voice are downloaded only when you click its Download button in the app.
// Listens on 127.0.0.1 only. Needs Node.js. Start with: node neural\server.js
'use strict';
const http = require('http');
const https = require('https');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const HOST = '127.0.0.1';
const PORT = 8765;
const DIR = __dirname;
const PIPER_DIR = path.join(DIR, 'piper');
const PIPER_EXE = path.join(PIPER_DIR, 'piper.exe');
const VOICE_DIR = path.join(DIR, 'voices');
const MAX_BODY = 100 * 1024 * 1024;
const HAS_FFMPEG = spawnSync('ffmpeg', ['-version'], { windowsHide: true }).status === 0;

const ENGINE_URL = 'https://github.com/rhasspy/piper/releases/download/2023.11.14-2/piper_windows_amd64.zip';
const HF = 'https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0';

// The five voices offered in the app. Sizes are approximate.
const CATALOG = [
  { id: 'en_US-amy-medium',  name: 'Amy',  accent: 'US English',      gender: 'female', quality: 'medium', size: '≈60 MB' },
  { id: 'en_US-ryan-high',   name: 'Ryan', accent: 'US English',      gender: 'male',   quality: 'high',   size: '≈110 MB' },
  { id: 'en_US-joe-medium',  name: 'Joe',  accent: 'US English',      gender: 'male',   quality: 'medium', size: '≈60 MB' },
  { id: 'en_GB-alba-medium', name: 'Alba', accent: 'British English', gender: 'female', quality: 'medium', size: '≈60 MB' },
  { id: 'en_GB-cori-high',   name: 'Cori', accent: 'British English', gender: 'female', quality: 'high',   size: '≈110 MB' },
];
const CATALOG_IDS = CATALOG.map(v => v.id);
const busy = new Set();

function listVoices() {
  if (!fs.existsSync(VOICE_DIR)) return [];
  return fs.readdirSync(VOICE_DIR)
    .filter(f => f.endsWith('.onnx'))
    .map(f => f.slice(0, -5))
    .filter(id => CATALOG_IDS.includes(id));
}

// Hugging Face path for a voice, e.g. en_US-amy-medium -> en/en_US/amy/medium
function voiceRemotePath(id) {
  const [locale, name, quality] = id.match(/^(\w+)-(\w+)-(\w+)$/).slice(1);
  return `${locale.split('_')[0]}/${locale}/${name}/${quality}`;
}

function cors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Allow-Private-Network', 'true');
}

function json(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(obj));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const parts = [];
    let size = 0;
    req.on('data', c => {
      size += c.length;
      if (size > MAX_BODY) { req.destroy(); reject(new Error('Request too large')); }
      else parts.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(parts)));
    req.on('error', reject);
  });
}

// Download a file to dest, following redirects (GitHub and Hugging Face both redirect).
function download(url, dest, redirects = 5) {
  return new Promise((resolve, reject) => {
    const lib = url.startsWith('https:') ? https : http;
    lib.get(url, res => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        if (redirects <= 0) return reject(new Error('Too many redirects'));
        return resolve(download(new URL(res.headers.location, url).toString(), dest, redirects - 1));
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('Download failed, HTTP ' + res.statusCode)); }
      const tmp = dest + '.part';
      const ws = fs.createWriteStream(tmp);
      res.pipe(ws);
      ws.on('finish', () => ws.close(() => { fs.renameSync(tmp, dest); resolve(); }));
      ws.on('error', reject);
      res.on('error', reject);
    }).on('error', reject);
  });
}

async function installVoice(id) {
  if (!CATALOG_IDS.includes(id)) throw new Error('Unknown voice');
  fs.mkdirSync(VOICE_DIR, { recursive: true });
  const base = `${HF}/${voiceRemotePath(id)}/${id}`;
  await download(base + '.onnx.json', path.join(VOICE_DIR, id + '.onnx.json'));
  await download(base + '.onnx', path.join(VOICE_DIR, id + '.onnx'));
}

async function installEngine() {
  fs.mkdirSync(DIR, { recursive: true });
  const zip = path.join(DIR, 'piper_windows_amd64.zip');
  await download(ENGINE_URL, zip);
  await new Promise((resolve, reject) => {
    // Use Windows' own tar.exe (bsdtar), which reads zip files; Git's tar on PATH does not.
    const winTar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
    const p = spawn(winTar, ['-xf', zip, '-C', DIR], { windowsHide: true });
    p.on('error', reject);
    p.on('close', c => (c === 0 ? resolve() : reject(new Error('Could not unpack the engine'))));
  });
  fs.rmSync(zip, { force: true });
  if (!fs.existsSync(PIPER_EXE)) throw new Error('piper.exe was not found after unpacking');
}

// Synthesize one short piece of text to WAV bytes using the Piper CLI.
function runPiper(text, voice, lengthScale) {
  return new Promise((resolve, reject) => {
    const out = path.join(os.tmpdir(), `natural-read-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.wav`);
    const args = ['--model', path.join(VOICE_DIR, voice + '.onnx'), '--output_file', out, '--length_scale', String(lengthScale)];
    const p = spawn(PIPER_EXE, args, { cwd: PIPER_DIR, windowsHide: true });
    let err = '';
    p.stderr.on('data', d => { err += d; });
    p.on('error', reject);
    p.on('close', code => {
      if (code !== 0 || !fs.existsSync(out)) {
        fs.rmSync(out, { force: true });
        return reject(new Error('Piper failed: ' + err.slice(-300)));
      }
      const buf = fs.readFileSync(out);
      fs.rmSync(out, { force: true });
      resolve(buf);
    });
    p.stdin.end(text.replace(/\s+/g, ' ').trim() + '\n');
  });
}

// Windows speech voices (including Natural voices the user installed in Windows settings).
let windowsVoices = [];

function runPowerShell(script, args) {
  return new Promise((resolve, reject) => {
    const p = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(DIR, script), ...args], { windowsHide: true });
    let out = '', err = '';
    p.stdout.on('data', d => { out += d; });
    p.stderr.on('data', d => { err += d; });
    p.on('error', reject);
    p.on('close', c => (c === 0 ? resolve(out) : reject(new Error(err.trim().slice(-300) || 'PowerShell failed'))));
  });
}

async function loadWindowsVoices() {
  try {
    const out = (await runPowerShell('list-windows-voices.ps1', [])).trim();
    const list = out ? JSON.parse(out) : [];
    windowsVoices = Array.isArray(list) ? list : [list];
  } catch (e) {
    windowsVoices = [];
  }
}

// Synthesize one piece of text with a Windows voice. Returns WAV bytes.
async function synthWindows(text, voiceId, rate) {
  const base = path.join(os.tmpdir(), `natural-read-win-${process.pid}-${Date.now()}`);
  fs.writeFileSync(base + '.txt', text, 'utf8');
  try {
    await runPowerShell('synth-windows.ps1', ['-TextFile', base + '.txt', '-VoiceId', voiceId, '-Rate', String(rate), '-OutFile', base + '.wav']);
    return fs.readFileSync(base + '.wav');
  } finally {
    fs.rmSync(base + '.txt', { force: true });
    fs.rmSync(base + '.wav', { force: true });
  }
}

// Kokoro-82M: the most natural open voice engine here (Apache-2.0). The model is loaded
// only when the user clicks Download in the app.
const KOKORO_MODEL = 'onnx-community/Kokoro-82M-v1.0-ONNX';
const KOKORO_VOICES = [
  { id: 'af_heart',   name: 'Heart',   accent: 'US English',      gender: 'female' },
  { id: 'af_bella',   name: 'Bella',   accent: 'US English',      gender: 'female' },
  { id: 'am_michael', name: 'Michael', accent: 'US English',      gender: 'male' },
  { id: 'bf_emma',    name: 'Emma',    accent: 'British English', gender: 'female' },
  { id: 'bm_george',  name: 'George',  accent: 'British English', gender: 'male' },
];
let kokoro = null;
let kokoroLoading = null;

function loadKokoro() {
  if (kokoro) return Promise.resolve(kokoro);
  if (!kokoroLoading) {
    kokoroLoading = import('kokoro-js')
      .then(m => m.KokoroTTS.from_pretrained(KOKORO_MODEL, { dtype: 'q8', device: 'cpu' }))
      .then(model => { kokoro = model; return model; })
      .catch(e => { kokoroLoading = null; throw e; });
  }
  return kokoroLoading;
}

// Convert Float32 samples to a 16-bit mono WAV file.
function floatToWav(samples, sampleRate) {
  const data = Buffer.alloc(samples.length * 2);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    data.writeInt16LE(Math.round(s < 0 ? s * 0x8000 : s * 0x7fff), i * 2);
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0); header.writeUInt32LE(36 + data.length, 4); header.write('WAVE', 8);
  header.write('fmt ', 12); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24); header.writeUInt32LE(sampleRate * 2, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34);
  header.write('data', 36); header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

function status() {
  const installed = listVoices();
  return {
    ok: true,
    piper: fs.existsSync(PIPER_EXE),
    voices: installed,
    windows: windowsVoices,
    kokoro: { ready: !!kokoro, loading: !!kokoroLoading && !kokoro, model: KOKORO_MODEL, voices: KOKORO_VOICES },
    catalog: CATALOG.map(v => ({ ...v, installed: installed.includes(v.id), downloading: busy.has(v.id) })),
    ffmpeg: HAS_FFMPEG,
  };
}

const server = http.createServer(async (req, res) => {
  cors(res);
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  const url = req.url.split('?')[0];

  try {
    if (req.method === 'GET' && url === '/status') {
      if (req.url.includes('refresh=1')) await loadWindowsVoices();
      return json(res, 200, status());
    }

    if (req.method === 'POST' && url === '/install-kokoro') {
      await loadKokoro();
      return json(res, 200, { ok: true });
    }

    if (req.method === 'POST' && url === '/synth-kokoro') {
      if (!kokoro) return json(res, 409, { error: 'Download the Kokoro voice model first.' });
      const body = JSON.parse((await readBody(req)).toString('utf8'));
      if (!KOKORO_VOICES.some(v => v.id === body.voice)) return json(res, 400, { error: 'Unknown Kokoro voice' });
      const text = String(body.text || '').slice(0, 1000);
      if (!text.trim()) return json(res, 400, { error: 'No text' });
      const speed = Math.min(2, Math.max(0.5, Number(body.speed) || 1));
      const audio = await kokoro.generate(text, { voice: body.voice, speed });
      const wav = floatToWav(audio.audio, audio.sampling_rate);
      res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': wav.length });
      return res.end(wav);
    }

    if (req.method === 'POST' && url === '/synth-windows') {
      const body = JSON.parse((await readBody(req)).toString('utf8'));
      if (!windowsVoices.some(v => v.id === body.voice)) return json(res, 400, { error: 'That Windows voice is not available.' });
      const text = String(body.text || '').slice(0, 2000);
      if (!text.trim()) return json(res, 400, { error: 'No text' });
      const rate = Math.min(3, Math.max(0.5, Number(body.rate) || 1));
      const wav = await synthWindows(text, body.voice, rate);
      res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': wav.length });
      return res.end(wav);
    }

    if (req.method === 'POST' && url === '/install-engine') {
      if (busy.has('engine')) return json(res, 409, { error: 'Already downloading' });
      busy.add('engine');
      try { await installEngine(); } finally { busy.delete('engine'); }
      return json(res, 200, { ok: true });
    }

    if (req.method === 'POST' && url === '/install-voice') {
      const body = JSON.parse((await readBody(req)).toString('utf8'));
      if (!CATALOG_IDS.includes(body.id)) return json(res, 400, { error: 'Unknown voice' });
      if (busy.has(body.id)) return json(res, 409, { error: 'Already downloading' });
      busy.add(body.id);
      try { await installVoice(body.id); } finally { busy.delete(body.id); }
      return json(res, 200, { ok: true });
    }

    if (req.method === 'POST' && url === '/synth') {
      if (!fs.existsSync(PIPER_EXE)) return json(res, 500, { error: 'The neural engine is not installed.' });
      const body = JSON.parse((await readBody(req)).toString('utf8'));
      if (!listVoices().includes(body.voice)) return json(res, 400, { error: 'That voice is not installed.' });
      const text = String(body.text || '').slice(0, 2000);
      if (!text.trim()) return json(res, 400, { error: 'No text' });
      const lengthScale = Math.min(3, Math.max(0.3, Number(body.length_scale) || 1));
      const wav = await runPiper(text, body.voice, lengthScale.toFixed(3));
      res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': wav.length });
      return res.end(wav);
    }

    if (req.method === 'POST' && url === '/mp3') {
      if (!HAS_FFMPEG) return json(res, 501, { error: 'ffmpeg is not installed, so MP3 export is unavailable.' });
      const wav = await readBody(req);
      const base = path.join(os.tmpdir(), `natural-read-${process.pid}-${Date.now()}`);
      fs.writeFileSync(base + '.wav', wav);
      await new Promise((resolve, reject) => {
        const p = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-i', base + '.wav', '-codec:a', 'libmp3lame', '-q:a', '2', base + '.mp3'], { windowsHide: true });
        p.on('error', reject);
        p.on('close', c => (c === 0 ? resolve() : reject(new Error('ffmpeg failed'))));
      });
      const mp3 = fs.readFileSync(base + '.mp3');
      fs.rmSync(base + '.wav', { force: true });
      fs.rmSync(base + '.mp3', { force: true });
      res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Content-Length': mp3.length });
      return res.end(mp3);
    }

    res.writeHead(404);
    res.end('Not found');
  } catch (e) {
    json(res, 500, { error: e.message });
  }
});

server.on('error', e => {
  // Another copy (or the desktop app) already runs the server on this port: reuse it.
  console.log(e.code === 'EADDRINUSE' ? `Voice server already running on port ${PORT}.` : 'Voice server error: ' + e.message);
});

server.listen(PORT, HOST, () => {
  console.log(`Natural Read neural server: http://${HOST}:${PORT}`);
  loadWindowsVoices().then(() => console.log(`Windows voices: ${windowsVoices.map(v => v.name).join(', ') || 'none'}`));
  console.log(`Engine installed: ${fs.existsSync(PIPER_EXE) ? 'yes' : 'no (use the app to install it)'}`);
  console.log(`Voices installed: ${listVoices().join(', ') || 'none (use the app to download)'}`);
  console.log('Nothing is downloaded until you ask for it in the app. Press Ctrl+C to stop.');
});
