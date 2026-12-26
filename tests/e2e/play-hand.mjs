/**
 * Plays whole hands in a real 600x600 browser with nothing but arrow keys, Enter, Back and a text field.
 * Run: npm run build && npm run preview -- --port 4173, then: node tests/e2e/play-hand.mjs [live|hk|careless|riichi|american|all]
 */
import {mkdirSync} from 'node:fs';
import {createRequire} from 'node:module';
import {advise, adviseClaim} from '../../src/engine/coach.ts';
import {fullSet} from '../../src/engine/practice.ts';
import {act, newTable} from '../../src/engine/table.ts';
import {sortTiles} from '../../src/engine/tiles.ts';
import {random} from '../helpers.ts';

const {chromium} = createRequire(import.meta.url)('playwright');
const URL_ = process.env.TILE_COACH_URL ?? 'http://127.0.0.1:4173/';
const OUT = process.env.SHOTS ?? 'tests/e2e/shots';
const which = process.argv[2] ?? 'all';
mkdirSync(OUT, {recursive: true});
const problems = [];

async function start(browser, scale = 2) {
  const page = await (await browser.newContext({viewport: {width: 600, height: 600}, deviceScaleFactor: scale})).newPage();
  page.on('pageerror', error => problems.push(`page error: ${error.message}`));
  page.on('console', message => { if (message.type() === 'error' && !/font|ERR_/.test(message.text())) problems.push(`console: ${message.text().slice(0, 200)}`); });
  await page.clock.install();
  await page.goto(URL_);
  await page.clock.runFor(600);
  return page;
}
const state = page => page.evaluate(() => ({
  phase: document.querySelector('[data-phase]')?.getAttribute('data-phase') ?? null,
  screen: document.querySelector('[data-screen]')?.getAttribute('data-screen'),
  key: document.activeElement?.getAttribute('data-key'),
  text: document.querySelector('.tc-info')?.textContent ?? '',
}));
/** The pad and buttons are drawn just after the hand. */
const drawn = async page => {
  await page.waitForFunction(() => document.querySelector('[data-drawn]')?.getAttribute('data-drawn') !== 'no', null, {polling: 5});
  await page.clock.runFor(40); // frames only pass when the test says so
};
const press = async (page, ...keys) => { for (const key of keys) { await page.keyboard.press(key); await page.clock.runFor(40); await drawn(page); } };

/** Text under 20px, anything cut off, or focus lost. */
async function inspect(page, where) {
  const found = await page.evaluate(() => {
    const out = [];
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) {
      const element = walk.currentNode.parentElement;
      if (!walk.currentNode.textContent.trim() || !element.getClientRects().length || element.closest('[aria-hidden=true]:not(svg)')) continue;
      const svg = element.closest('svg');
      const scale = svg ? svg.getBoundingClientRect().width / svg.viewBox.baseVal.width : 1;
      const size = parseFloat(getComputedStyle(element).fontSize) * scale;
      const box = element.getBoundingClientRect();
      const text = walk.currentNode.textContent.trim().slice(0, 40);
      if (size < 19.9) out.push(`text ${size.toFixed(1)}px: "${text}"`);
      if (!element.closest('.tc-rail, .tc-foot, .tc-list') && (box.right > 601 || box.left < -1 || box.bottom > 601)) out.push(`outside the display: "${text}"`);
    }
    const rail = document.querySelector('.tc-rail')?.getBoundingClientRect();
    const middle = [...document.querySelectorAll('.tc-middle > *, .tc-body > *')].map(e => e.getBoundingClientRect());
    if (rail && middle.some(box => box.bottom > rail.top + 6)) out.push('content runs into the buttons');
    if (!document.activeElement?.getAttribute('data-key')) out.push('no control has focus');
    return [...new Set(out)];
  });
  for (const text of found) problems.push(`${where}: ${text}`);
}
const shot = async (page, name) => { await inspect(page, name); await page.screenshot({path: `${OUT}/${name}.png`}); };

/** Moves through the pad the way a wearer would. */
async function pick(page, tile) {
  const target = `pad-${tile}`;
  for (let guard = 0; guard < 24; guard++) {
    const move = await page.evaluate(wanted => {
      const rows = [...document.querySelectorAll('.tc-pad-row')].map(row => [...row.children].map(cell => cell.getAttribute('data-key')));
      const find = key => { for (let r = 0; r < rows.length; r++) { const c = rows[r].indexOf(key); if (c >= 0) return [r, c]; } return null; };
      const at = find(document.activeElement?.getAttribute('data-key'));
      const to = find(wanted);
      if (!to) return 'missing';
      if (!at) return 'ArrowDown';
      if (at[0] !== to[0]) return at[0] < to[0] ? 'ArrowDown' : 'ArrowUp';
      if (at[1] === to[1]) return 'Enter';
      const width = rows[at[0]].length;
      return (to[1] - at[1] + width) % width <= width / 2 ? 'ArrowRight' : 'ArrowLeft';
    }, target);
    if (move === 'missing') throw new Error(`${target} is not on the pad`);
    await press(page, move);
    if (move === 'Enter') return;
  }
  throw new Error(`Could not reach ${target}`);
}

async function setRow(page, row, value) {
  for (let i = 0; i < 9 && (await state(page)).key !== `row-${row}`; i++) await press(page, 'ArrowDown');
  for (let i = 0; i < 9; i++) {
    if ((await page.evaluate(() => document.activeElement.textContent)).includes(value)) return;
    await press(page, 'ArrowRight');
  }
  throw new Error(`Could not set ${row} to ${value}`);
}

async function practice(browser, rules, name, careless = false) {
  const file = careless ? `${rules}-careless` : rules;
  const page = await start(browser, 1);
  await setRow(page, 'rules', name);
  await setRow(page, 'mode', 'Practice');
  await press(page, 'Enter');
  const seen = {};
  for (let i = 0; i < 900; i++) {
    const now = await state(page);
    seen[now.phase] = (seen[now.phase] ?? 0) + 1;
    if (seen[now.phase] === 1 || (now.phase === 'turn' && seen.turn === 9)) await shot(page, `${file}-${now.phase}${seen[now.phase] > 1 ? '-later' : ''}`);
    if (now.phase === 'over') break;
    if (now.phase === 'turn' && careless && now.key === 'suggested') await press(page, 'ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'Enter');
    else if (now.phase === 'turn' || now.phase === 'claim') await press(page, 'Enter');
    else { await page.clock.runFor(660); await drawn(page); }
  }
  const end = await state(page);
  if (end.phase !== 'over') problems.push(`${rules}: hand did not finish`);
  await press(page, 'ArrowRight', 'Enter');
  await page.clock.runFor(300);
  if ((await state(page)).screen !== 'review') problems.push(`${rules}: review did not open`);
  await shot(page, `${file}-review`);
  if (careless) {
    const titles = [];
    for (let i = 0; i < 4; i++) {
      titles.push(await page.evaluate(() => `${document.querySelector('.tc-title')?.textContent} | ${document.querySelector('.tc-lesson')?.innerText.replace(/\s+/g, ' ')}`));
      await press(page, 'Enter');
    }
    if (!titles[0].startsWith('Discard to review 1 of 3') || !titles[2].startsWith('Discard to review 3 of 3') || titles[3] !== titles[0]) problems.push(`${file}: expected three discards to review, got ${titles.join(' / ')}`);
    titles.slice(0, 3).forEach(text => console.log(`  ${text}`));
  }
  await page.goBack();
  await page.clock.runFor(300);
  const back = await state(page);
  if (back.screen !== 'table' || back.key !== 'review') problems.push(`${rules}: Back from review went to ${back.screen}, focus ${back.key}`);
  console.log(`${file}: ${end.text} | my turns ${seen.turn} | claims ${seen.claim ?? 0}`);
  await page.context().close();
}

const HOUSE = {rules: 'hk', seat: 1, round: 0, minFaan: 3, redFives: true};

/** Finds a shuffled wall where following the coach takes a discard and wins, by playing it on the engine first. */
function findWall() {
  for (let seed = 1; seed < 4000; seed++) {
    const next = random(seed);
    const wall = fullSet(HOUSE).filter(tile => tile < 40);
    for (let i = wall.length - 1; i > 0; i--) { const j = Math.floor(next() * (i + 1)); [wall[i], wall[j]] = [wall[j], wall[i]]; }
    const hand = wall.splice(0, 13);
    let table = newTable(HOUSE, []);
    const go = action => { const result = act(table, action); if (!result.ok) throw new Error(result.message); table = result.state; };
    for (const tile of hand) go({do: 'add', tile});
    let takes = 0;
    for (let used = 0; used < 44 && table.phase !== 'over';) {
      if (table.phase === 'wait') { const tile = wall[used++]; go(table.who === 0 ? {do: 'draw', tile} : {do: 'seen', seat: table.who, tile}); }
      else if (table.phase === 'claim') {
        const advice = adviseClaim(table);
        if (advice.verdict === 'take') { takes++; go({do: 'claim', claim: advice.best}); } else go({do: 'pass'});
      } else { const advice = advise(table); go(advice.win?.score.ok ? {do: 'win'} : {do: 'discard', tile: advice.best.tile}); }
    }
    if (table.phase === 'over' && takes >= 1 && table.turns >= 6) return {seed, hand, wall, score: table.result.score.units};
  }
  throw new Error('No suitable wall');
}

/** A live hand: I sit South and type every tile on the pad as it comes, then do what the app suggests. */
async function live(browser) {
  const {seed, hand, wall, score} = findWall();
  const page = await start(browser);
  await shot(page, 'live-01-setup');
  await setRow(page, 'seat', 'South');
  await setRow(page, 'mode', 'I enter tiles');
  await press(page, 'Enter');
  const sorted = sortTiles(hand);
  for (const tile of sorted.slice(0, 9)) await pick(page, tile);
  await shot(page, 'live-02-entering-tiles');
  for (const tile of sorted.slice(9)) await pick(page, tile);
  const names = {wait: 0, claim: 0, turn: 0};
  for (let used = 0; used < 60;) {
    const now = await state(page);
    if (now.phase === 'over') break;
    const count = ++names[now.phase];
    const ready = now.text.startsWith('Ready');
    if (count <= 2 || ready || now.key === 'win' || now.key === 'claim-best') await shot(page, `live-${String(used + 3).padStart(2, '0')}-${now.phase}${ready ? '-ready' : ''}${now.key === 'win' ? '-win' : ''}`);
    if (now.phase === 'wait') await pick(page, wall[used++]);
    else await press(page, 'Enter');
  }
  await shot(page, 'live-99-result');
  const end = await state(page);
  if (end.phase !== 'over' || !end.text.includes('You win')) problems.push(`live: did not win (${end.phase}: ${end.text})`);
  const shown = await page.evaluate(() => document.querySelector('.tc-result')?.textContent ?? '');
  if (!shown.includes(`${score} faan`)) problems.push(`live: engine scored ${score} faan, screen shows "${shown}"`);
  console.log(`live (wall ${seed}): ${end.text} | ${shown}`);
  await page.context().close();
}

const executablePath = process.env.WEARABLES_BROWSER_EXECUTABLE;
// The glasses' browser moves focus by itself as well; PLAIN=1 checks an ordinary browser.
const browser = await chromium.launch({args: process.env.PLAIN ? [] : ['--enable-spatial-navigation'], ...(executablePath ? {executablePath} : {})});
const jobs = {
  live: () => live(browser), hk: () => practice(browser, 'hk', 'Hong Kong'),
  careless: () => practice(browser, 'hk', 'Hong Kong', true),
  riichi: () => practice(browser, 'riichi', 'Riichi'), american: () => practice(browser, 'american', 'American'),
};
await Promise.all(Object.entries(jobs).filter(([name]) => which === 'all' || which === name).map(([name, run]) =>
  run().catch(error => problems.push(`${name}: ${error.message}`))));
await browser.close();
console.log(problems.length ? `PROBLEMS\n  ${[...new Set(problems)].join('\n  ')}` : 'No problems found');
process.exitCode = problems.length ? 1 : 0;
