/**
 * Lets the real app watch a filmed hand through Chromium's fake camera, without touching anything after the first pinch,
 * and compares what it knows with what happened in the film.
 * Run: npm run build && npm run preview -- --port 4173, then: node tests/e2e/camera-film.mjs <film folder> [seconds]
 * The folder comes from tools/vision/film: script.ts, then film.py --blind for truth.json, then film.py --video for camera.mjpeg.
 */
import {existsSync, mkdirSync, readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {newTable} from '../../src/engine/table.ts';
import {actionsBetween, line, score} from '../../tools/vision/film/judge.ts';

const {chromium} = createRequire(import.meta.url)('playwright');
const URL_ = process.env.TILE_COACH_URL ?? 'http://127.0.0.1:4173/';
const OUT = process.env.SHOTS ?? 'tests/e2e/shots';
const [folder, most] = process.argv.slice(2);
if (!folder || !existsSync(`${folder}/camera.mjpeg`)) throw new Error('Say which film; it needs camera.mjpeg and truth.json');
mkdirSync(OUT, {recursive: true});

const truth = JSON.parse(readFileSync(`${folder}/truth.json`, 'utf8'));
// The file starts again when it ends, and then the tiles would jump back to the deal.
const seconds = Math.min(Number(most ?? Infinity), truth.length / 1000 - 1);
truth.pictures = truth.pictures.filter(picture => picture.at <= seconds * 1000);
const problems = [];

const executablePath = process.env.WEARABLES_BROWSER_EXECUTABLE;
const browser = await chromium.launch({
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-video-capture=${resolve(folder)}/camera.mjpeg`,
    ...(process.env.PLAIN ? [] : ['--enable-spatial-navigation'])],
  ...(executablePath ? {executablePath} : {}),
});
const page = await (await browser.newContext({viewport: {width: 600, height: 600}})).newPage();
page.on('pageerror', error => problems.push(`page error: ${error.message}`));
page.on('console', message => { if (message.type() === 'error' && !/font|ERR_/.test(message.text())) problems.push(`console: ${message.text().slice(0, 200)}`); });
const {rules, seat, round, minFaan, redFives} = truth.house;
await page.addInitScript(settings => {
  if (!localStorage.getItem('tile-coach.v1')) localStorage.setItem('tile-coach.v1', JSON.stringify({settings}));
  // The film begins when the camera opens.
  const media = navigator.mediaDevices;
  const open = media.getUserMedia.bind(media);
  media.getUserMedia = async wishes => {
    const stream = await open(wishes);
    window.filmBegan = performance.now();
    window.filmSettings = stream.getVideoTracks()[0].getSettings();
    return stream;
  };
}, {rules, help: 'full', seat, round, minFaan, redFives, mode: 'live', tiles: 'camera'});
await page.goto(URL_);
await page.waitForTimeout(700);

const look = () => page.evaluate(() => ({
  at: window.filmBegan === undefined ? null : performance.now() - window.filmBegan,
  camera: window.filmSettings ?? null,
  table: JSON.parse(localStorage.getItem('tile-coach.v1') ?? '{}').live?.now ?? null,
  text: document.querySelector('.tc-info')?.innerText.replace(/\s+/g, ' ') ?? '',
}));
await page.keyboard.press('Enter');
await page.waitForFunction(() => window.filmBegan !== undefined, null, {timeout: 15_000}).catch(() => problems.push('the camera did not start'));

const run = {actions: [], refused: [], tables: [{at: 0, picture: -1, table: newTable(truth.house, [])}]};
const shots = new Map();
const shoot = async name => {
  if (shots.has(name)) return;
  shots.set(name, true);
  await page.screenshot({path: `${OUT}/film-${truth.film.name}-${name}.png`});
};
let now = await look();
while (problems.length === 0 && now.at < seconds * 1000) {
  const {table, at} = now;
  const before = run.tables.at(-1).table;
  if (table && JSON.stringify(table) !== JSON.stringify(before)) {
    for (const action of actionsBetween(before, table)) run.actions.push({at, picture: 0, action});
    run.tables.push({at, picture: 0, table: {...table, card: []}});
    // Saving waits a moment for the screen, and so does this picture of it.
    await shoot(`${table.phase}${table.phase === 'turn' && table.turns > 1 ? '-later' : ''}`);
  } else run.tables.push({at, picture: 0, table: before});
  if (at > 4000) await shoot('reading');
  await page.waitForTimeout(200);
  now = await look();
}
await shoot('end');
await browser.close();

const {width, height, frameRate} = now.camera ?? {};
console.log(`camera ${width} x ${height}, ${frameRate} pictures a second; watched ${seconds.toFixed(0)} s; screen at the end: ${now.text.slice(0, 90)}`);
if (width !== 720 || height !== 1280) problems.push('the page did not get an upright picture of 720 x 1280');
const result = score(truth, run);
console.log(line(result));
result.errors.slice(0, 12).forEach(({at, text}) => console.log(`    ${(at / 1000).toFixed(1)} s: ${text}`));
if (!result.startRight) problems.push('play did not begin with the right hand');
if (result.followed < result.moves) problems.push(`${result.moves - result.followed} of my ${result.moves} moves were not followed`);
if (result.extra > 0) problems.push(`${result.extra} tiles counted that were never there`);
if (result.missing > result.open * 0.1) problems.push(`${result.missing} of ${result.open} open tiles missed`);
console.log(problems.length ? `PROBLEMS\n  ${[...new Set(problems)].join('\n  ')}` : 'No problems found');
process.exitCode = problems.length ? 1 : 0;
