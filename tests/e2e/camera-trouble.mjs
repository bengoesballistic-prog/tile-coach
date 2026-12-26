/**
 * What the wearer sees when the camera or the reader lets them down, and that the camera is never on without its mark.
 * Runs on the real app with Chromium's test picture: npm run build && npm run preview -- --port 4173, then: node tests/e2e/camera-trouble.mjs
 */
import {createRequire} from 'node:module';

const {chromium} = createRequire(import.meta.url)('playwright');
const URL_ = process.env.TILE_COACH_URL ?? 'http://127.0.0.1:4173/';
const executablePath = process.env.WEARABLES_BROWSER_EXECUTABLE;
const browser = await chromium.launch({
  args: ['--enable-spatial-navigation', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'], ...(executablePath ? {executablePath} : {}),
});
const failures = [];
const check = (name, ok, detail) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` — ${JSON.stringify(detail)}`}`); if (!ok) failures.push(name); };

const state = page => page.evaluate(() => ({
  info: document.querySelector('.tc-info')?.textContent ?? '', mark: Boolean(document.querySelector('.tc-mark[aria-label="Camera on"]')), live: window.tracks.filter(track => track.readyState === 'live').length,
  buttons: [...document.querySelectorAll('.tc-rail [data-key]')].map(button => button.getAttribute('data-key')), key: document.activeElement?.getAttribute('data-key'),
}));
/** Waits for a state; at no time on the way may the camera be on without its mark, or the other way round. */
async function until(page, name, test, ms = 9000) {
  let now = await state(page);
  let unseen = 0;
  for (const end = Date.now() + ms; Date.now() < end && !test(now);) {
    await page.waitForTimeout(100);
    now = await state(page);
    unseen = (now.live > 0) === now.mark ? 0 : unseen + 1;
    if (unseen > 2) break; // drawing the mark takes a moment
  }
  check(name, test(now) && unseen <= 2, now);
  return now;
}

/** Opens the app, counts what it asks the network for, and starts the camera. `spoil` runs in the page before the app. */
async function start(spoil, route) {
  const page = await (await browser.newContext({viewport: {width: 600, height: 600}})).newPage();
  page.asked = [];
  page.on('request', request => page.asked.push(request));
  await page.addInitScript(() => {
    window.tracks = [];
    const media = navigator.mediaDevices;
    const real = media.getUserMedia.bind(media);
    media.getUserMedia = async wishes => {
      const stream = await real(wishes);
      window.tracks.push(...stream.getTracks());
      return stream;
    };
    window.Worker = class extends Worker { constructor(...how) { super(...how); window.reader = this; } };
  });
  if (spoil) await page.addInitScript(spoil);
  if (route) await page.route(...route);
  await page.goto(URL_);
  await page.waitForTimeout(400);
  const early = page.asked.filter(request => /reader|worker/.test(request.url()));
  if (early.length > 0) check('nothing of the reader is fetched before the start', false, early.map(request => request.url()));
  await page.keyboard.press('Enter');
  return page;
}

{
  let missing = true;
  const page = await start(null, ['**/reader/*', route => missing ? route.abort() : route.continue()]);
  await until(page, 'reader files missing: said, camera marked, Stop within reach', s => /did not load/.test(s.info) && s.mark && s.buttons.includes('camera-off'));
  missing = false;
  await until(page, 'it goes on by itself once they load', s => /of 14 read/.test(s.info) && s.mark);
  await page.evaluate(() => window.reader.dispatchEvent(new Event('error')));
  await until(page, 'reader breaks down: camera off, reason said', s => /has stopped/.test(s.info) && s.live === 0 && s.key === 'camera-on');
  await page.keyboard.press('Enter');
  await until(page, 'one pinch starts everything again', s => /of 14 read/.test(s.info) && s.live === 1 && s.mark);
  // The UI toolkit's own style sheet asks for its font elsewhere.
  const sent = page.asked.filter(request => request.method() !== 'GET' || (new URL(request.url()).origin !== new URL(URL_).origin && !['stylesheet', 'font'].includes(request.resourceType())));
  check('nothing is sent anywhere', sent.length === 0, sent.map(request => request.url()));
  const kept = await page.evaluate(async () => [Object.keys(localStorage).join(), JSON.stringify(localStorage).length < 20_000, (await indexedDB.databases()).length, (await caches.keys()).length]);
  check('no picture is stored', kept.slice(1).join() === 'true,0,0', kept);
  await page.context().close();
}
{
  const page = await start(() => { HTMLVideoElement.prototype.requestVideoFrameCallback = () => 0; });
  await until(page, 'a camera without pictures is said', s => /No picture comes/.test(s.info) && s.mark && s.buttons.includes('camera-off'));
  await page.context().close();
}
{
  const page = await start(() => {
    const send = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message, list) {
      if (message.picture instanceof VideoFrame) throw new DOMException('no', 'DataCloneError');
      return send.call(this, message, list);
    };
  });
  await until(page, 'a browser that cannot hand over video frames still reads', s => /of 14 read/.test(s.info) && s.mark);
  await page.context().close();
}
await browser.close();
console.log(failures.length ? `${failures.length} failed` : 'Trouble is always told');
process.exitCode = failures.length ? 1 : 0;
