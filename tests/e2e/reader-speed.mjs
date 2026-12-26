/**
 * How long one full reading takes in Chromium: a drawn table of 720 x 1280 with 14 standing and 40 lying tiles, first on its
 * own, then through the worker with a running video, as the app does it. Needs no server.
 * Run: node tests/e2e/reader-speed.mjs [CPU slowdown ...]      (default: 1 12)
 * --long [seconds] instead watches for minutes, first without reading and then with it, and tells how the memory grows.
 * READER_FILES names another folder with finder.tcn and namer.tcn.
 */
import {existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import {loadavg, tmpdir} from 'node:os';
import {extname, join, normalize} from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from 'vite';

const {chromium} = createRequire(import.meta.url)('playwright');
const app = fileURLToPath(new URL('../../', import.meta.url));
const files = process.env.READER_FILES ?? join(app, 'public/reader');
const words = process.argv.slice(2);
const long = words[0] === '--long' ? Number(words[1] ?? 180) : 0;
const slowdowns = long ? [] : words.length > 0 ? words.map(Number) : [1, 12];
const TARGET = 150;
const MEMORY = 60;
const GROWTH = 10;

const page = `
import {createReader} from '@app/camera/reader.ts';
import {openEye} from '@app/camera/eye.ts';
import {GLYPHS} from '@app/ui/glyphs.ts';

const canvas = document.querySelector('canvas');
const pen = canvas.getContext('2d', {willReadFrequently: true});
const INKS = ['#b3261e', '#1c6b34', '#1d3f94'];

/** A plain tile face of 30 x 40 around the middle: dots, sticks or characters. */
function face(kind) {
  const suit = Math.floor(kind / 9), rank = kind % 9 + 1;
  pen.fillStyle = pen.strokeStyle = INKS[suit % 3];
  const glyph = (path, x, y, size) => { pen.save(); pen.translate(x - size / 2, y - size / 2); pen.scale(size / 100, size / 100); pen.fill(new Path2D(path)); pen.restore(); };
  if (suit === 0) { pen.font = 'bold 17px sans-serif'; pen.textAlign = 'center'; pen.fillText(String(rank), 0, -4); glyph(GLYPHS.wan, 0, 9, 17); return; }
  if (suit === 3) return glyph([GLYPHS.east, GLYPHS.south, GLYPHS.west, GLYPHS.north, GLYPHS.red, GLYPHS.green][rank % 6], 0, 0, 25);
  const across = rank < 4 ? 1 : rank < 7 ? 2 : 3;
  for (let i = 0; i < rank; i++) {
    const x = (i % across - (across - 1) / 2) * 9, y = (Math.floor(i / across) - (Math.ceil(rank / across) - 1) / 2) * 11;
    pen.beginPath();
    if (suit === 2) { pen.arc(x, y, 3.6, 0, 7); pen.lineWidth = 1.6; pen.stroke(); pen.beginPath(); pen.arc(x, y, 1.4, 0, 7); pen.fill(); }
    else pen.fillRect(x - 1.5, y - 4.5, 3, 9);
  }
}

function tile(kind, x, y, w, h, turn, depth) {
  pen.save();
  pen.translate(x, y);
  pen.rotate(turn);
  pen.fillStyle = '#2f7a4d';
  pen.beginPath(); pen.roundRect(-w / 2, -h / 2 - depth, w, h + depth, w / 9); pen.fill();
  pen.fillStyle = '#d9d4c3';
  pen.beginPath(); pen.roundRect(-w / 2, -h / 2 - depth / 2, w, h + depth / 2, w / 9); pen.fill();
  pen.fillStyle = '#f2eedf';
  pen.beginPath(); pen.roundRect(-w / 2, -h / 2, w, h, w / 9); pen.fill();
  pen.strokeStyle = '#8d8672'; pen.lineWidth = 0.7; pen.stroke();
  pen.scale(w / 30, h / 40);
  face(kind);
  pen.restore();
}

/** 14 standing at the bottom, 40 lying in the middle; the last one moves from picture to picture. */
function draw(step = 0) {
  const light = pen.createRadialGradient(360, 700, 100, 360, 640, 900);
  light.addColorStop(0, '#2c6e4f'); light.addColorStop(1, '#17402d');
  pen.fillStyle = light;
  pen.fillRect(0, 0, 720, 1280);
  for (let i = 0; i < 40; i++) {
    const row = Math.floor(i / 8), size = 1 + row * 0.12;
    if (i < 39) tile(i * 7 % 36, 190 + (i % 8) * 48 * size - row * 20, 420 + row * 62, 24 * size, 31 * size, (i % 5 - 2) * 0.04 + (i % 11 === 3 ? Math.PI / 2 : 0), 5);
    else tile(5, 120 + step % 12 * 40, 330, 24, 31, 0.2, 5);
  }
  for (let i = 0; i < 14; i++) tile(i * 5 % 36, 74 + i * 42 + (i > 12 ? 14 : 0), 1130, 40, 54, 0, 14);
}

const load = async name => { const answer = await fetch('/reader/' + name); if (!answer.ok) throw new Error('no ' + name); return answer.arrayBuffer(); };
const middle = list => list.sort((a, b) => a - b)[list.length >> 1];

/** On the page itself, because that is what the slowdown acts on. */
window.direct = async (kernels, times) => {
  draw();
  const started = performance.now();
  const reader = await createReader({wasm: await load(kernels), finder: await load('finder.tcn'), namer: await load('namer.tcn')}, () => performance.now());
  const ready = performance.now() - started;
  const all = [];
  let glance;
  for (let i = 0; i < times; i++) {
    const from = performance.now();
    const {data, width, height} = pen.getImageData(0, 0, 720, 1280);
    const copied = performance.now();
    glance = reader.read(data, width, height, from);
    all.push({total: performance.now() - from, pixels: copied - from, ...reader.spent});
    await new Promise(done => setTimeout(done, 5));
  }
  const parts = Object.fromEntries(Object.keys(all[0]).map(key => [key, middle(all.map(one => one[key]))]));
  const standing = glance.sightings.filter(s => s.standing > 0.5).length;
  return {ready, parts, first: 0, found: glance.sightings.length, standing, light: glance.light, sharp: glance.sharp};
};

/** The way of the app: a video whose pictures go to the worker. */
window.watch = async (seconds, reading = true) => {
  draw();
  const video = document.querySelector('video');
  video.srcObject = canvas.captureStream(15);
  await video.play();
  const [took, waits, problems] = [[], [], []];
  let step = 0, longest = 0, calls = 0, inCalls = 0, last = performance.now();
  const drawing = setInterval(() => draw(++step >> 3), 66);
  await new Promise(done => setTimeout(done, 2000));
  window.playing = true;
  await new Promise(done => setTimeout(done, 500));
  const eye = openEye({base: new URL('/reader/', location.href).href, onProblem: problem => problems.push(problem), onGlance: (glance, ms) => { took.push(ms); waits.push(performance.now() - glance.at); window.last = glance; }});
  let going = true;
  const next = () => { if (!going) return; const from = performance.now(); if (reading) eye.see(video); inCalls += performance.now() - from; calls++; video.requestVideoFrameCallback(next); };
  video.requestVideoFrameCallback(next);
  const beat = () => { const now = performance.now(); longest = Math.max(longest, now - last); last = now; if (going) setTimeout(beat, 0); };
  setTimeout(() => { last = performance.now(); beat(); }, 1500);
  await new Promise(done => setTimeout(done, seconds * 1000));
  going = false;
  clearInterval(drawing);
  eye.close();
  const after = took.length;
  await new Promise(done => setTimeout(done, 700));
  return {readings: after, late: took.length - after, took: middle(took) ?? 0, wait: middle(waits) ?? 0, found: window.last?.sightings.length ?? 0, longest, perCall: inCalls / Math.max(1, calls), problems};
};
window.ready = true;
`;

const work = mkdtempSync(join(tmpdir(), 'reader-speed-'));
writeFileSync(join(work, 'index.html'), '<!doctype html><title>Reader</title><canvas width="720" height="1280"></canvas><video muted playsinline></video><script type="module" src="./main.ts"></script>');
writeFileSync(join(work, 'main.ts'), `// @ts-nocheck\n${page}`);
await build({root: work, configFile: false, logLevel: 'error', base: './', publicDir: false, resolve: {alias: {'@app': join(app, 'src')}}, build: {outDir: join(work, 'dist')}});

const TYPES = {'.html': 'text/html', '.js': 'text/javascript', '.wasm': 'application/wasm'};
const server = createServer((request, response) => {
  const path = normalize(new URL(request.url, 'http://x').pathname);
  const name = path.startsWith('/reader/') ? path.slice(8) : null;
  const file = name === null ? join(work, 'dist', path === '/' ? 'index.html' : path) : [join(files, name), join(app, 'public/reader', name)].find(existsSync);
  if (!file || !existsSync(file)) return response.writeHead(404).end();
  response.writeHead(200, {'content-type': TYPES[extname(file)] ?? 'application/octet-stream'}).end(readFileSync(file));
}).listen(0, '127.0.0.1');
await new Promise(done => server.once('listening', done));

const executablePath = process.env.WEARABLES_BROWSER_EXECUTABLE;
const browser = await chromium.launch({args: ['--autoplay-policy=no-user-gesture-required'], ...(executablePath ? {executablePath} : {})});
const processes = await browser.newBrowserCDPSession();
/** The page's process: seconds of processor time so far, and megabytes it has for itself (Linux only). */
async function used() {
  const page = (await processes.send('SystemInfo.getProcessInfo')).processInfo.filter(({type}) => type === 'renderer').sort((a, b) => b.cpuTime - a.cpuTime)[0];
  const status = `/proc/${page.id}/smaps_rollup`;
  const own = existsSync(status) ? [...readFileSync(status, 'utf8').matchAll(/^Private_\w+:\s+(\d+) kB/gm)].reduce((sum, [, kb]) => sum + Number(kb), 0) / 1000 : 0;
  return {cpu: page.cpuTime * 1000, own};
}
const failures = [];
const ms = value => `${value.toFixed(value < 10 ? 1 : 0)} ms`;
try {
  const tab = await (await browser.newContext({viewport: {width: 800, height: 600}})).newPage();
  tab.on('pageerror', error => failures.push(`page error: ${error.message}`));
  tab.on('console', message => { if (message.type() === 'error' && !/404/.test(message.text())) failures.push(`console: ${message.text().slice(0, 200)}`); });
  await tab.goto(`http://127.0.0.1:${server.address().port}/`);
  await tab.waitForFunction(() => window.ready);
  const cdp = await tab.context().newCDPSession(tab);
  console.log(`load of this machine ${loadavg()[0].toFixed(1)}`);
  for (const rate of slowdowns) {
    await cdp.send('Emulation.setCPUThrottlingRate', {rate});
    for (const kernels of ['reader-relaxed.wasm', 'reader.wasm']) {
      const times = rate > 4 ? 5 : 20;
      await tab.evaluate(file => window.direct(file, 5), kernels); // the engine improves the code while it runs
      const before = await used();
      const {ready, parts: {total, pixels, look, shrink, find, cut, name}, found, standing} = await tab.evaluate(([file, count]) => window.direct(file, count), [kernels, times]);
      const busy = rate === 1 ? ((await used()).cpu - before.cpu) / times : Infinity;
      console.log(`CPU ÷${String(rate).padEnd(2)} ${kernels.padEnd(19)} one reading ${ms(total)}: pixels ${ms(pixels)}, look ${ms(look)}, shrink ${ms(shrink)}, find ${ms(find)}, cut ${ms(cut)}, name ${ms(name)}; ${rate === 1 ? `processor time with loading ${ms(busy)}; ` : ''}${found} tiles, ${standing} standing; loading ${ms(ready)}`);
      // On a busy machine the clock also counts waiting.
      if (Math.min(total, busy) > TARGET * rate) failures.push(`${kernels} took ${ms(total)} at ÷${rate}`);
    }
  }
  await cdp.send('Emulation.setCPUThrottlingRate', {rate: 1});
  for (const reading of long ? [false, true] : []) {
    await tab.reload();
    await tab.waitForFunction(() => window.ready);
    const watching = tab.evaluate(([seconds, on]) => window.watch(seconds, on), [long, reading]);
    await tab.waitForFunction(() => window.playing);
    const grown = [];
    for (let i = 0; i < 10; i++) {
      await new Promise(done => setTimeout(done, long * 95));
      grown.push((await used()).own);
    }
    const {readings, longest} = await watching;
    console.log(`${reading ? `${readings} readings` : 'not reading'} in ${long} s, page held up at most ${ms(longest)}, megabytes: ${grown.map(own => own.toFixed(0)).join(' ')}`);
    const middle = list => [...list].sort((a, b) => a - b)[list.length >> 1];
    if (reading && middle(grown.slice(7)) - middle(grown.slice(2, 5)) > GROWTH) failures.push('the memory grows');
  }
  await tab.reload();
  await tab.waitForFunction(() => window.ready);
  const watching = tab.evaluate(() => window.watch(8));
  await tab.waitForFunction(() => window.playing);
  const before = await used();
  await new Promise(done => setTimeout(done, 7500));
  const memory = (await used()).own - before.own;
  const {readings, late, took, wait, found, longest, perCall, problems} = await watching;
  console.log(`through the worker: ${readings} readings in 8 s, ${ms(took)} each, on the page ${ms(wait)} after the picture; ${found} tiles; page held up at most ${ms(longest)}, one call ${perCall.toFixed(3)} ms; ${memory.toFixed(0)} MB of memory`);
  if (readings < 5 || readings > 18) failures.push(`${readings} readings in 8 s`);
  if (late > 0) failures.push('a reading arrived after closing');
  if (problems.length > 0) failures.push(...problems);
  if (memory > MEMORY) failures.push(`${memory.toFixed(0)} MB of memory`);
} finally {
  await browser.close();
  server.close();
  rmSync(work, {recursive: true, force: true});
}
failures.forEach(failure => console.log(`FAIL ${failure}`));
process.exitCode = failures.length > 0 ? 1 : 0;
