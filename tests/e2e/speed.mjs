/**
 * Time from pinching a drawn tile until the suggestion is painted, in Chromium at 600x600.
 * It uses the browser's own event timing: from the key event to the next painted frame. The toolkit's
 * buttons act when the key is released, so both events count and the longer one is reported.
 * Run: node tests/e2e/speed.mjs [CPU slowdown, default 1] [hk|riichi|american] (the preview server must be running)
 */
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';

const {chromium} = createRequire(import.meta.url)('playwright');
const slowdown = Number(process.argv[2] ?? 1);
const executablePath = process.env.WEARABLES_BROWSER_EXECUTABLE;
const browser = await chromium.launch({args: ['--enable-spatial-navigation'], ...(executablePath ? {executablePath} : {})});
const TURNS = 10;
// American advice needs the wearer's card; this one is made up.
const {lines} = JSON.parse(readFileSync(new URL('../known/american-card.json', import.meta.url), 'utf8'));

async function measure(rules, name) {
  const context = await browser.newContext({viewport: {width: 600, height: 600}});
  // These tests type every tile; the camera has its own.
  await context.addInitScript(card => {
    localStorage.getItem('tile-coach.v1') ?? localStorage.setItem('tile-coach.v1', JSON.stringify({settings: {tiles: 'hand'}, card}));
  }, {year: 2026, lines});
  const page = await context.newPage();
  await page.goto(process.env.TILE_COACH_URL ?? 'http://127.0.0.1:4173/');
  await page.waitForTimeout(400);
  const is = (key, value) => page.waitForFunction(([a, b]) => document.querySelector('[data-screen]')?.getAttribute(a) === b, [key, value], {timeout: 9000});
  const focus = key => page.evaluate(k => document.querySelector(`[data-key="${k}"]`).focus(), key);
  const idle = () => page.evaluate(() => new Promise(done => requestIdleCallback(() => done(), {timeout: 3000})));
  const pad = n => page.evaluate(index => { const cells = [...document.querySelectorAll('.tc-key:not(.tc-gone)')]; cells[index % Math.min(27, cells.length)].focus(); }, n);
  while (!(await page.evaluate(() => document.activeElement.textContent)).includes(name)) await page.keyboard.press('ArrowRight');
  await focus('row-seat');
  await page.keyboard.press('ArrowRight'); // South
  await page.keyboard.press('Enter');
  await is('data-phase', 'deal');
  // An untidy hand is the slowest to think about.
  for (let i = 0; i < 13; i++) { await pad(i * 7 + 2); await page.keyboard.press('Enter'); await page.waitForTimeout(15); }
  if (rules === 'riichi') { await is('data-phase', 'dora'); await pad(0); await page.keyboard.press('Enter'); }
  await is('data-phase', 'wait');
  await page.evaluate(() => {
    window.painted = [];
    new PerformanceObserver(list => { for (const entry of list.getEntries()) if (/^key|^click/.test(entry.name)) window.painted.push(entry.duration); })
      .observe({type: 'event', durationThreshold: 16, buffered: false});
  });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', {rate: slowdown});
  const times = [];
  for (let turn = 0; turn < TURNS; turn++) {
    await is('data-phase', 'wait');
    await is('data-drawn', 'yes');
    await focus('seat-0');
    await page.keyboard.press('Enter');
    // A wearer needs at least this long to swipe from "I draw" to the tile.
    await page.waitForTimeout(600);
    await pad(turn * 11 + 3);
    await idle();
    await page.evaluate(() => { window.painted.length = 0; });
    await page.keyboard.press('Enter');
    await is('data-phase', 'turn');
    await is('data-drawn', 'yes');
    // Entries arrive some time after the frame.
    await idle();
    await page.waitForTimeout(80 + 15 * slowdown);
    const [longest, lifted] = await page.evaluate(() => [Math.max(0, ...window.painted), Boolean(document.querySelector('.tc-lifted'))]);
    if (lifted) times.push(longest);
    await focus('suggested');
    await page.keyboard.press('Enter');
  }
  await page.context().close();
  times.sort((a, b) => a - b);
  return {rules, n: times.length, median: times[times.length >> 1] ?? -1, worst: times.at(-1) ?? -1, over: times.filter(ms => ms > 200).length};
}

const results = [];
// One after the other, so that they do not slow each other down.
for (const args of [['hk', 'Hong Kong'], ['riichi', 'Riichi'], ['american', 'American']]) {
  if (!process.argv[3] || process.argv[3] === args[0]) results.push(await measure(...args));
}
await browser.close();
for (const {rules, n, median, worst, over} of results) console.log(`${rules.padEnd(9)} CPU ÷${slowdown}: ${n} suggestions, typical ${median || '<16'} ms, slowest ${worst || '<16'} ms, over 200 ms: ${over}`);
process.exitCode = results.some(({worst, n}) => n < TURNS - 2 || worst > 200) ? 1 : 0;
