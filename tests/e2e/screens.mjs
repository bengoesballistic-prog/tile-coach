/** Dictation, the American card, fixing a tile and changing settings during a hand. Preview server must be running. */
import {mkdirSync} from 'node:fs';
import {createRequire} from 'node:module';

const {chromium} = createRequire(import.meta.url)('playwright');
const OUT = process.env.SHOTS ?? 'tests/e2e/shots';
mkdirSync(OUT, {recursive: true});
const executablePath = process.env.WEARABLES_BROWSER_EXECUTABLE;
// The glasses' browser moves focus by itself as well; PLAIN=1 checks an ordinary browser.
const args = process.env.PLAIN ? [] : ['--enable-spatial-navigation'];
const browser = await chromium.launch({args, ...(executablePath ? {executablePath} : {})});
const context = await browser.newContext({viewport: {width: 600, height: 600}, deviceScaleFactor: 2});
// These tests type every tile; the camera has its own.
await context.addInitScript(() => { localStorage.getItem('tile-coach.v1') ?? localStorage.setItem('tile-coach.v1', JSON.stringify({settings: {tiles: 'hand'}})); });
let page = await context.newPage();
const failures = [];
page.on('pageerror', error => failures.push(error.message));
const wait = ms => page.waitForTimeout(ms);
const press = async (...keys) => { for (const key of keys) { await page.keyboard.press(key); await wait(70); } };
const key = () => page.evaluate(() => document.activeElement?.getAttribute('data-key'));
const info = () => page.evaluate(() => document.querySelector('.tc-info, .tc-title')?.textContent ?? '');
const hand = () => page.evaluate(() => [...document.querySelectorAll('.tc-hand .tc-tile')].map(e => e.getAttribute('aria-label').replace(', suggested', '')).join(', '));
const check = (name, ok, detail = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` — ${detail}`}`); if (!ok) failures.push(name); };
/** Down to the buttons, then along them. */
const button = async wanted => {
  for (let i = 0; i < 12 && !(await page.evaluate(() => Boolean(document.activeElement?.closest('.tc-rail')))); i++) await press('ArrowDown');
  return await goTo(wanted, 'ArrowRight') || await goTo(wanted, 'ArrowLeft');
};
const phase = () => page.evaluate(() => document.querySelector('[data-phase]')?.getAttribute('data-phase'));
const goTo = async (wanted, by) => { for (let i = 0; i < 14 && (await key()) !== wanted; i++) await press(by); return (await key()) === wanted; };

await page.goto(process.env.TILE_COACH_URL ?? 'http://127.0.0.1:4173/');
await wait(500);
await press('ArrowDown', 'ArrowDown', 'ArrowRight', 'Enter'); // South, start
await wait(300);
check('reach "Say it" with swipes', await button('say'), await key());
await press('Enter'); await wait(400);
check('text field has focus', await key() === 'say-field', await key());
await page.keyboard.type('three four five bamboo, red dragon pair, one two three dots seven eight nine dots');
await wait(100);
await page.screenshot({path: `${OUT}/say.png`});
await press('Enter'); await wait(400);
check('dictated tiles arrive', await hand() === '3 bamboo, 4 bamboo, 5 bamboo, 1 dots, 2 dots, 3 dots, 7 dots, 8 dots, 9 dots, red dragon, red dragon', await hand());
check('Back at the table on the same button', await key() === 'say', await key());

await press('Enter'); await wait(300);
await page.keyboard.type('two nine characters');
await press('Enter'); await wait(400);
check('13 tiles start the waiting phase', /ready/i.test(await info()), await info());

// Settings during the hand.
check('focus moves to the pad for the first discard', await key() === 'pad-13', await key());
check('reach Settings', await button('settings'), await key());
await press('Enter'); await wait(400);
await press('ArrowDown', 'ArrowRight');
await page.screenshot({path: `${OUT}/settings-mid-hand.png`});
const before = await page.evaluate(() => document.activeElement.textContent);
await press('Enter'); await wait(400);
check('help level changed by swipe', before.includes('Hint'), before);
check('tiles are still there', (await hand()).split(', ').length === 13, await hand());

// Fix a tile: pick it, then the right one.
for (let i = 0; i < 9 && !(await key())?.startsWith('h-'); i++) await press('ArrowUp');
await press('Enter'); await wait(200);
check('asks for the right tile', (await info()).includes('Change'), await info());
await press('ArrowLeft', 'Enter'); await wait(300);
check('tile replaced', (await hand()).split(', ').length === 13 && !(await info()).includes('Change'), await info());

// Dictated table talk.
check('reach "Say it" again', await button('say'), await key());
await press('Enter'); await wait(300);
await page.keyboard.type('right nine bamboo, across north, left one characters, I draw five dots');
await wait(100);
await page.screenshot({path: `${OUT}/say-table.png`});
await press('Enter'); await wait(500);
check('a whole round from one sentence', await phase() === 'turn', await info());
check('focus is on my hand, ready to throw', (await key())?.startsWith('h-') || (await key()) === 'suggested', await key());
await page.screenshot({path: `${OUT}/hint.png`});

// Reload in the middle of the hand.
const held = await hand();
await wait(400);
await page.reload(); await wait(600);
await press('Enter'); await wait(400);
check('the hand survives a reload', await hand() === held, await hand());

// American card.
await page.goBack(); await wait(300);
await page.evaluate(() => document.querySelector('[data-key="row-rules"]').focus());
await press('ArrowRight', 'ArrowRight');
check('reach "My card"', await goTo('row-card', 'ArrowDown'), await key());
await press('Enter'); await wait(300);
await page.screenshot({path: `${OUT}/card-empty.png`});
await press('Enter'); await wait(300);
await page.keyboard.type('FF 111 4444 77 DDD');
await wait(100);
await press('ArrowDown');
check('reach a group of the hand', await goTo('group-3', 'ArrowLeft') || await goTo('group-3', 'ArrowRight'), await key());
await press('Enter'); await wait(100);
await page.screenshot({path: `${OUT}/card-line.png`});
await page.evaluate(() => document.querySelector('[data-key="line-save"]').focus());
await press('Enter'); await wait(300);
const saved = await page.evaluate(() => document.querySelector('.tc-list')?.textContent ?? '');
check('hand saved with its colors', saved.includes('FF 111a 4444a 77b DDDa'), saved);
await page.screenshot({path: `${OUT}/card-list.png`});
// Help level "Check": quiet before the discard, an answer after it.
await page.goBack(); await wait(300);
await page.goBack(); await wait(400);
await page.evaluate(() => document.querySelector('[data-key="row-rules"]').focus());
while (!(await page.evaluate(() => document.activeElement.textContent)).includes('Riichi')) await press('ArrowRight');
await press('ArrowDown');
while (!(await page.evaluate(() => document.activeElement.textContent)).includes('Check')) await press('ArrowRight');
await press('Enter'); await wait(400);
await button('say'); await press('Enter'); await wait(300);
await page.keyboard.type('two three four characters, five six seven bamboo, two three five six dots, eight eight dots, north');
await press('Enter'); await wait(400);
check('Riichi asks for the dora', await phase() === 'dora', `${await phase()} ${await info()}`);
await press('Enter'); await wait(200);
check('reach "They called riichi"', await button('their-riichi'), await key());
await press('Enter'); await wait(200);
await press('Enter'); await wait(300);
await button('say'); await press('Enter'); await wait(300);
await page.keyboard.type('I draw five characters');
await press('Enter'); await wait(500);
check('Check mode does not give the answer away', (await info()).includes('afterwards') && !(await page.evaluate(() => document.querySelector('.tc-lifted'))), await info());
await page.screenshot({path: `${OUT}/check-before.png`});
await page.evaluate(() => [...document.querySelectorAll('.tc-hand .tc-tile')].find(e => e.getAttribute('aria-label').startsWith('5 char')).focus());
await press('Enter'); await wait(400);
check('Check mode answers after the discard', /better|good|best|instead|throw/i.test(await info()), await info());
console.log(`     it said: ${await info()}`);
await page.screenshot({path: `${OUT}/check-after.png`});

// The same moment with full help shows the danger.
await button('undo'); await press('Enter'); await wait(300);
await button('settings'); await press('Enter'); await wait(300);
await page.evaluate(() => document.querySelector('[data-key="row-help"]').focus());
while (!(await page.evaluate(() => document.activeElement.textContent)).includes('Full')) await press('ArrowRight');
await press('Enter'); await wait(400);
await page.evaluate(() => [...document.querySelectorAll('.tc-hand .tc-tile')].find(e => e.getAttribute('aria-label').startsWith('5 char')).focus());
await wait(150);
const warning = await page.evaluate(() => document.querySelector('.tc-warning')?.textContent ?? '');
check('a risky discard is flagged', /risk|danger|careful|safe/i.test(warning), warning || await info());
console.log(`     it said: ${warning}`);
await page.screenshot({path: `${OUT}/risky.png`});

// Traps found by a reviewer. Each part begins with an empty memory.
const URL_ = process.env.TILE_COACH_URL ?? 'http://127.0.0.1:4173/';
async function fresh(settings, lines = []) {
  await page.context().close();
  const own = await browser.newContext({viewport: {width: 600, height: 600}});
  await own.addInitScript(value => { localStorage.getItem('tile-coach.v1') ?? localStorage.setItem('tile-coach.v1', value); },
    JSON.stringify({settings: {tiles: 'hand', seat: 1, ...settings}, card: {year: 2026, lines}}));
  page = await own.newPage();
  page.on('pageerror', error => failures.push(error.message));
  await page.goto(URL_);
  await wait(500);
}
const say = async text => { await button('say'); await press('Enter'); await wait(300); await page.keyboard.type(text); await wait(80); await press('Enter'); await wait(450); };
const seat = () => page.evaluate(() => document.querySelector('.tc-seat[aria-pressed=true]')?.getAttribute('data-key'));
const memory = async () => { await wait(350); return page.evaluate(() => JSON.parse(localStorage.getItem('tile-coach.v1')).live.now); };
const visible = () => page.evaluate(() => {
  const at = document.activeElement.getBoundingClientRect();
  return document.activeElement.contains(document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2));
});
/** Every choice in the list, one swipe after the other, and each must be on the display when it has focus. */
const walkChoices = async () => {
  const all = await page.evaluate(() => [...document.querySelectorAll('.tc-option')].map(e => e.getAttribute('data-key')));
  const seen = [];
  for (let i = 0; i < all.length; i++) {
    // The list glides to the choice.
    for (let tries = 0; tries < 8 && !(await visible()); tries++) await wait(60);
    if (await visible()) seen.push(await key());
    await press('ArrowRight');
  }
  return {all: all.length, missed: all.filter(k => !seen.includes(k))};
};

await fresh({});
await press('Enter'); await wait(300);
await say('three four characters, five six characters, two three four bamboo, seven eight nine dots, five five dots, east, flower three');
check('flowers said last are kept', (await memory()).hand.bonus.join() === '42', await info());
await button('settings'); await press('Enter'); await wait(300);
await press('ArrowRight');
check('other rules say that a new hand is needed', await page.evaluate(() => document.querySelector('.tc-foot').textContent.includes('new hand')));
await page.goBack(); await wait(400);
check('and Back keeps the hand and its rules', (await hand()).split(', ').length === 13 && (await memory()).house.rules === 'hk', await hand());

for (let i = 0; i < 8 && !(await key())?.startsWith('h-'); i++) await press('ArrowUp');
await press('ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowDown');
check('passing the strip does not change whose tile it is', await key() === 'seat-3' && await seat() === 'seat-3', `${await key()} ${await seat()}`);
await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowLeft'); await wait(150);
check('two quick swipes along the strip', await key() === 'seat-1' && await seat() === 'seat-1', `${await key()} ${await seat()}`);
await press('Enter');
check('a pinch on a seat goes to the tiles', await key() === 'pad-13', await key());

await button('chow'); await press('Enter'); await wait(200);
const chows = await walkChoices();
check('every run can be reached and seen', chows.all >= 9 && chows.missed.length === 0, JSON.stringify(chows));
check('Down leaves the list for the buttons', await button('cancel'), await key());
await press('Enter'); await wait(200);

await say('left nine dots, across pung');
check('"across pung" is entered', (await memory()).others[2].melds.length === 1, await info());
check('their kong: reach the button', await button('their-kong'), await key());
await press('Enter'); await wait(200); await press('Enter'); await wait(200);
await press('Enter'); await wait(300);
check('their concealed kong: who, then which tile', (await memory()).others[1].melds.length === 1 || /left/.test(await info()), await info());

await say('I draw nine characters');
check('a tile was drawn', await phase() === 'turn', await info());
await button('undo'); await press('Enter'); await wait(300);
await say('I draw nine characters');
await button('undo'); await press('Enter'); await wait(300);
await say('I draw eight characters');
await button('fix'); await press('Enter'); await wait(200);
await press('Enter'); await wait(200);
for (let i = 0; i < 8 && !(await key())?.startsWith('h-'); i++) await press('ArrowUp');
await press('ArrowLeft', 'Enter'); await wait(200);
check('while fixing, a pinch on another tile never throws it', await phase() === 'turn' && (await info()).includes('Change'), `${await phase()} ${await info()}`);
await button('cancel'); await press('Enter'); await wait(200);
await button('fix'); await press('Enter'); await wait(200);
await press('ArrowDown');
check('thrown tiles and flowers can be fixed too', /^(flower|thrown)-/.test(await key()), await key());

await fresh({});
await press('Enter'); await wait(300);
await say('pung of one bamboo, two three four five six seven eight bamboo, pung of nine bamboo');
check('the fullest waiting screen: the buttons can be reached', await button('settings'), await key());
check('and nothing runs into them', await page.evaluate(() => [...document.querySelectorAll('.tc-pad-row')].every(row => row.getBoundingClientRect().bottom <= document.querySelector('.tc-rail').getBoundingClientRect().top + 1)));

await fresh({rules: 'riichi', seat: 0});
await press('Enter'); await wait(300);
await say('one two three characters, five six seven bamboo, one two three three five six seven nine dots');
await button('skip'); await press('Enter'); await wait(300);
check('reach Riichi', await button('riichi'), await info());
await press('Enter'); await wait(200);
check('Riichi leads to the lifted tile', await key() === 'suggested', await key());
await press('Enter'); await wait(300);
check('the lifted tile is one that riichi allows', await phase() === 'wait', await info());

await fresh({rules: 'american'}, [{id: 'a', text: 'FF 111a 4444a 77b DDDb', slide: false, concealed: false, value: 25}]);
await goTo('row-card', 'ArrowDown'); await press('Enter'); await wait(300);
await press('ArrowUp');
check('one hand on the card: reach it', await key() === 'line-a', await key());
await press('ArrowUp');
check('and the year', await key() === 'card-year', await key());
await page.goBack(); await wait(300);
await press('ArrowUp', 'Enter'); await wait(300);
await say('flower flower, one one one craks, four four four craks, seven seven bams, two greens, east');
await say('right nine dots');
await button('called'); await press('Enter'); await wait(200); await press('Enter'); await wait(200);
const sets = await walkChoices();
check('sets with any number of jokers can be reached and seen', sets.all >= 10 && sets.missed.length === 0, JSON.stringify(sets));
await browser.close();
console.log(failures.length ? `${failures.length} failed` : 'All screens work');
process.exitCode = failures.length ? 1 : 0;
