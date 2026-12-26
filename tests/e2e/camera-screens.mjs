/**
 * The camera screens with a scripted hand instead of a reader: one pinch to start, then no key is touched.
 * Build with TILE_COACH_STAND_IN=1 and serve it, then: TILE_COACH_URL=... node tests/e2e/camera-screens.mjs
 */
import {mkdirSync} from 'node:fs';
import {createRequire} from 'node:module';

const {chromium} = createRequire(import.meta.url)('playwright');
const URL_ = process.env.TILE_COACH_URL ?? 'http://127.0.0.1:4180/';
const OUT = process.env.SHOTS ?? 'tests/e2e/shots';
mkdirSync(OUT, {recursive: true});
const executablePath = process.env.WEARABLES_BROWSER_EXECUTABLE;
const browser = await chromium.launch({
  args: ['--enable-spatial-navigation', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'], ...(executablePath ? {executablePath} : {}),
});
const failures = [];
const check = (name, ok, detail = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` — ${detail}`}`); if (!ok) failures.push(name); };

async function open(refuse) {
  const page = await (await browser.newContext({viewport: {width: 600, height: 600}, deviceScaleFactor: 2})).newPage();
  page.on('pageerror', error => failures.push(`page error: ${error.message}`));
  await page.addInitScript(name => {
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    window.asked = [];
    window.tracks = [];
    navigator.mediaDevices.getUserMedia = async wishes => {
      window.asked.push(document.querySelector('[data-screen]')?.getAttribute('data-screen'));
      if (name) throw Object.assign(new Error(name), {name});
      const stream = await real(wishes);
      window.tracks.push(...stream.getTracks());
      return stream;
    };
  }, refuse ?? '');
  await page.goto(URL_);
  await page.waitForTimeout(500);
  return page;
}
const press = async (page, ...keys) => { for (const key of keys) { await page.keyboard.press(key); await page.waitForTimeout(80); } };
const state = page => page.evaluate(() => ({
  phase: document.querySelector('[data-phase]')?.getAttribute('data-phase'), screen: document.querySelector('[data-screen]')?.getAttribute('data-screen'),
  key: document.activeElement?.getAttribute('data-key'), info: document.querySelector('.tc-info')?.textContent, on: Boolean(document.querySelector('.tc-mark[aria-label="Camera on"]')),
  crossed: Boolean(document.querySelector('.tc-mark[aria-label="Camera off"]')),
  asked: window.asked, live: window.tracks.filter(track => track.readyState === 'live').length, tiles: document.querySelectorAll('.tc-hand .tc-tile').length,
  buttons: [...document.querySelectorAll('.tc-rail button, .tc-rail [data-key]')].map(e => e.textContent).filter(Boolean),
}));
const until = async (page, test, ms = 9000) => {
  for (const end = Date.now() + ms; Date.now() < end;) { const now = await state(page); if (test(now)) return now; await page.waitForTimeout(60); }
  return state(page);
};

async function handsFree() {
  const page = await open();
  await page.screenshot({path: `${OUT}/camera-01-setup.png`});
  let now = await state(page);
  check('nothing is captured before the pinch', now.asked.length === 0 && now.live === 0, JSON.stringify(now));
  await press(page, 'ArrowDown', 'ArrowDown', 'ArrowRight', 'Enter');
  now = await until(page, s => s.live === 1);
  check('the pinch on setup starts the camera, once', now.asked.length === 1 && now.on, JSON.stringify(now));
  await until(page, s => /[4-9] of 13/.test(s.info ?? ''));
  await page.screenshot({path: `${OUT}/camera-02-reading.png`});
  now = await until(page, s => s.phase === 'wait');
  check('the hand starts by itself', now.phase === 'wait' && now.tiles === 13, JSON.stringify(now));
  await page.waitForTimeout(1600);
  await page.screenshot({path: `${OUT}/camera-03-following.png`});
  const seen = new Set();
  now = await until(page, s => {
    if (s.phase === 'turn') seen.add('turn');
    if (s.phase === 'claim') seen.add('claim');
    return seen.has('turn');
  }, 20000);
  check('my draw lifts a suggestion without a key', now.phase === 'turn' && now.key === 'suggested', JSON.stringify(now));
  await page.screenshot({path: `${OUT}/camera-04-turn.png`});
  now = await until(page, s => s.phase === 'wait', 5000);
  check('my throw is followed', now.phase === 'wait' && now.tiles === 13, JSON.stringify(now));
  now = await until(page, s => s.phase === 'claim', 40000);
  check('an offer appears by itself', now.phase === 'claim', JSON.stringify(now));
  await page.screenshot({path: `${OUT}/camera-05-claim.png`});
  // Leaving lets go of the camera; coming back needs a pinch.
  await until(page, s => s.phase === 'wait', 6000);
  await until(page, s => s.phase === 'wait' && s.key === 'by-hand', 8000);
  // Slowly, as a person would: throws of others must not pull the focus back.
  for (let i = 0; i < 9 && (await state(page)).key !== 'settings'; i++) { await press(page, 'ArrowRight'); await page.waitForTimeout(450); }
  now = await state(page);
  check('Settings can be reached while others play', now.key === 'settings' && now.phase === 'wait', JSON.stringify(now));
  await press(page, 'Enter');
  now = await until(page, s => s.screen === 'settings');
  check('opening Settings stops the camera', now.live === 0, JSON.stringify(now));
  await page.screenshot({path: `${OUT}/camera-06-settings.png`});
  await page.goBack();
  now = await until(page, s => s.screen === 'table');
  await page.waitForTimeout(400);
  now = await state(page);
  check('Back does not restart it by itself', now.live === 0 && now.asked.length === 1 && now.key === 'camera-on', JSON.stringify(now));
  await page.screenshot({path: `${OUT}/camera-07-off.png`});
  for (let i = 0; i < 12 && (await state(page)).key !== 'camera-on'; i++) await press(page, 'ArrowLeft');
  await press(page, 'Enter');
  now = await until(page, s => s.live === 1);
  check('one pinch starts it again and the hand goes on', now.live === 1 && now.on && now.tiles >= 10, JSON.stringify(now));
  await until(page, s => s.phase === 'wait' && s.key === 'by-hand');
  await press(page, 'ArrowRight');
  check('Stop camera is one swipe away', (await state(page)).key === 'camera-off', JSON.stringify(await state(page)));
  await press(page, 'Enter');
  now = await until(page, s => s.live === 0);
  check('Stop camera stops it, and its mark is crossed out', now.live === 0 && !now.on && now.crossed, JSON.stringify(now));
  check('typing is offered then', await page.locator('.tc-pad').count() === 1 || now.phase !== 'wait', JSON.stringify(now));
  await page.screenshot({path: `${OUT}/camera-08-stopped.png`});
  await page.context().close();
}

async function byHand() {
  const page = await open();
  await press(page, 'ArrowDown', 'ArrowDown', 'ArrowRight', 'Enter');
  await until(page, s => /6 of 13/.test(s.info ?? ''));
  await press(page, 'Enter'); // the button in focus while reading
  await page.waitForTimeout(400);
  const now = await state(page);
  check('By hand keeps what was read and opens the pad', now.tiles >= 6 && await page.locator('.tc-pad').count() === 1, JSON.stringify(now));
  await page.screenshot({path: `${OUT}/camera-09-by-hand.png`});
  await page.context().close();
}

async function refused(name, text) {
  const page = await open(name);
  await press(page, 'ArrowDown', 'ArrowDown', 'ArrowRight', 'Enter');
  await page.waitForTimeout(500);
  const now = await state(page);
  check(`${name}: says so and the pad is there`, now.info.includes(text) && await page.locator('.tc-pad').count() === 1 && !now.on, JSON.stringify(now));
  await page.screenshot({path: `${OUT}/camera-${name}.png`});
  await press(page, 'ArrowUp');
  await page.waitForTimeout(100);
  await page.evaluate(() => document.querySelector('.tc-key')?.focus());
  await press(page, 'Enter');
  const after = await state(page);
  check(`${name}: tiles can be entered`, after.tiles === 1 && after.asked.length === 1, JSON.stringify(after));
  await page.context().close();
}

await Promise.all([handsFree(), byHand(), refused('NotFoundError', 'No camera here'), refused('NotAllowedError', 'not allowed'), refused('NotReadableError', 'in use')]
  .map(job => job.catch(error => { failures.push(error.message); console.log('FAIL', error.message.slice(0, 300)); })));
await browser.close();
console.log(failures.length ? `${failures.length} failed` : 'Camera screens work');
process.exitCode = failures.length ? 1 : 0;
