import {claimOptions, dealtFlowers, kongOptions, lastDiscard, onTable, openClaims, swapOptions, unseen, type Action, type Claim} from '../engine/table.ts';
import {FLOWER, JOKER, kindOf} from '../engine/tiles.ts';
import type {Rel, Tile} from '../engine/types.ts';
import {isSlow, type Spot} from './tableMap.ts';
import {ANSWERS} from './types.ts';
import {
  account, flowersOfMine, freeFlower, isAnother, isNew, nameOf, newsOf, nextSeat, noteTurn, oddsOf, tellMine, turnAt, unseenDraw,
  type Fresh, type Game, type Option, type Watch,
} from './watchGame.ts';
import {answerOf, BLANK, fitOf, known, less, likeness, readsBetter, topOf, weigh, type Known, type Verdict} from './watchHand.ts';
import {fromRack} from './watchPlaces.ts';
import {addedKong, agreement, lastGone, newGroups, othersSet, settleSet} from './watchSets.ts';
import {KEPT, stories} from './watchStory.ts';

/** From what lies on the table and stands in my row to the moves that brought it there. */

/** Log odds from which on an idea is taken for true: about 97 in 100. */
const SURE = 3.5;
/** Views after which a new tile has had its turn, known or not. */
const TURN = 3;
/** How sure the name of a thrown tile has to be; after many looks it will not get much better. */
const NAMED = 0.96;
const isNamed = ({sure, spot}: Fresh) => sure > (spot.views >= 12 ? 0.93 : spot.views >= 6 ? 0.95 : NAMED);

export function follow(game: Game): void {
  noticeEnd(game);
  if (game.watch.over) return;
  recheck(game);
  for (let guard = 0; guard < 10; guard++) {
    account(game);
    const news = newsOf(game);
    if (indicator(game, news)) continue;
    if (game.state.phase === 'dora') return;
    const moved = game.state.phase === 'turn'
      ? rename(game) || othersSet(game) || lateTiles(game, news) || myTurn(game, news)
      : rename(game) || othersSet(game) || addedKong(game) || owed(game) || othersThrow(game, news) || myMove(game, news);
    if (!moved) return;
  }
}

/** A long row of faces turned up at a player's edge: somebody shows a finished hand. */
function noticeEnd(game: Game) {
  const {watch} = game;
  if (watch.over) return;
  if (newGroups(game, false).some(({spots}) => spots.filter(spot => spot.views >= 4 && spot.proof > 6).length >= 9)) watch.over = true;
}

// --- Riichi: the tile on the wall ---------------------------------------------------------------------------------

function indicator(game: Game, news: readonly Fresh[]): boolean {
  const {state, watch} = game;
  if (state.house.rules !== 'riichi') return false;
  const onWall = news.find(({zone, sure}) => zone === 'wall' && sure > NAMED);
  if (onWall) {
    const sets = [state.hand.melds, ...state.others.map(other => other.melds)].flat();
    const kongs = sets.filter(set => set.type === 'kong' || set.type === 'ckong').length;
    if (state.dora.length <= kongs && game.tell({do: 'dora', tile: onWall.tile}, onWall.spot.id)) {
      game.change(onWall.spot.id, {as: onWall.tile});
      return true;
    }
  }
  if (state.phase !== 'dora') return false;
  // Play goes on without it when something was thrown, or when the wall was in view long enough.
  const begun = news.some(({zone, spot}) => zone === 'pond' && isNew(spot));
  if (!begun && watch.at - watch.drewAt < 9000) return false;
  return game.tell({do: 'dora', tile: null});
}

// --- what the others throw ------------------------------------------------------------------------------------------

/** Who threw a new tile, and whether later moves are known already. Riichi ponds say whose it is, otherwise the order of turns. */
function throwerOf(game: Game, {spot, seat}: Fresh): {seat: Rel; late: boolean} {
  const {state, watch} = game;
  const {next, later} = turnAt(watch, spot.first);
  if (state.house.rules === 'riichi') return {seat, late: later};
  if (spot.owner !== undefined) return {seat: spot.owner, late: later};
  if (next !== 0) return {seat: next, late: later};
  const caller = later ? null : unseenCaller(game, seat);
  if (caller !== null) return {seat: caller, late: false};
  // My row was read late, so my own throw seems to be later than the one after it.
  const mine = watch.turns.find(turn => turn.at > spot.first && turn.next === 1);
  return mine && mine.at - spot.first < 4000 ? {seat: 1, late: watch.turns.some(turn => turn.at > mine.at)} : {seat: 0, late: later};
}

/**
 * It is my turn by the order, but the tile thrown before has gone and my row still stands as it was: somebody else took
 * it, though the set was not found, and throws now. The side a tile lies on tells best who.
 */
function unseenCaller(game: Game, side: Rel): Rel | null {
  const {last, calm} = game.watch;
  const gone = game.spot(last?.spot ?? null);
  if (!last || !gone || gone.gone < 3 || calm.filter(at => at > gone.last).length < 2) return null;
  return side !== 0 && side !== last.seat ? side : last.seat === 1 ? 2 : 1;
}

function othersThrow(game: Game, news: readonly Fresh[]): boolean {
  const {state, watch} = game;
  const pond = news.filter(({zone}) => zone === 'pond');
  const riichi = state.house.rules === 'riichi';
  for (const item of pond) {
    if (!isNew(item.spot)) continue;
    const {seat, late} = throwerOf(game, item);
    let unclear = false;
    if (seat === 0) {
      // In Riichi it lies before me, so it is mine whatever my row said, and the others have their own ponds.
      if (riichi) continue;
      // My own throw needs my draw first. When my draws are always seen and this one was not, the turns were counted wrong,
      // and so they were when nothing in my row bears it out after a while: the others must not wait for it.
      const mine = item.spot.views < 3 || calmBefore(game, item.spot) < 3 || unseenDraw(watch) > -2.3 || wasHeld(game, item.tile);
      if (!late && (isMissed(game, item) || (mine && item.spot.views < 8))) return false;
      unclear = true;
    }
    if (!isAnother(item, watch.map.spots)) continue;
    // Whatever comes of it, it had its turn, so the tile after it is the next player's.
    if (!riichi && !unclear && item.spot.owner === undefined && item.spot.views >= TURN) {
      noteTurn(watch, item.spot.first, nextSeat(seat));
      game.change(item.spot.id, {owner: seat});
    }
    if (!isNamed(item)) continue;
    // It was not me, so the turns were counted wrong. The side it lies on tells best whose it is, else it was the player before me.
    if (unclear) {
      if (late ? note(game, item) : tellThrow(game, item, item.seat || 3, false)) return true;
      continue;
    }
    // If the last tile has gone somebody took it, and that comes first.
    const gone = lastGone(game);
    if (!late && gone !== null && gone > 0 && item.spot.views < 5 && (gone >= 1 || item.spot.views < 3)) return false;
    if (tellThrow(game, item, seat, late)) return true;
  }
  const old = pond.find(item => !isNew(item.spot) && item.sure > NAMED && item.spot.views >= 3 && isAnother(item, watch.map.spots));
  if (!old) return false;
  if (riichi && old.seat !== 0 && tellThrow(game, old, old.seat, true)) return true;
  return note(game, old);
}

/** Whether a picture of my row since my last move showed this tile besides the hand that is known. */
const wasHeld = ({watch}: Game, tile: Tile): boolean => watch.glimpsed.includes(answerOf(tile));

/** Whether my row lacks a tile like this one since it lies there: then it is most likely mine. */
function isMissed({watch, state}: Game, {spot, tile}: Fresh): boolean {
  const hand = state.hand.concealed;
  const kind = kindOf(tile);
  if (!hand.some(own => kindOf(own) === kind)) return false;
  return watch.rows.some(look => {
    if (look.at < spot.first - 600 || look.cut) return false;
    const {placeOf} = fitOf(look, hand);
    return hand.some((own, j) => kindOf(own) === kind && !placeOf.includes(j));
  });
}

/** How many pictures of my row between the last throw and this one showed that I had not drawn. */
function calmBefore({watch}: Game, spot: Spot): number {
  const since = Math.max(watch.last ? watch.map.spots.find(({id}) => id === watch.last!.spot)?.first ?? 0 : 0, watch.threwAt);
  return watch.calm.filter(at => at > since + 900 && at < spot.first - 200).length;
}

function tellThrow(game: Game, {spot, tile}: Fresh, seat: Rel, late: boolean): boolean {
  const {watch, state: {who}} = game;
  if (!game.tell({do: 'seen', seat, tile}, spot.id)) return false;
  game.change(spot.id, {as: tile, owner: seat});
  noteTurn(watch, spot.first, nextSeat(seat));
  if (!late) {
    watch.last = {spot: spot.id, tile, seat};
    return true;
  }
  // It was thrown before others that are known already: too late to take it, and the turn stays where it is.
  if (game.state.phase === 'claim') game.tell({do: 'pass'});
  if (game.state.who !== who) game.tell({do: 'who', seat: who});
  return true;
}

/** Later looks can tell better what a tile is than the first ones: then its name is put right on the table. */
function rename(game: Game): boolean {
  const {watch, state} = game;
  const free = unseen(state);
  for (const spot of watch.map.spots) {
    if (spot.as === null || spot.known || spot.last !== game.now || spot.views < 5 || spot.odds[answerOf(spot.as)]! > 0.05) continue;
    const {tile, sure} = nameOf(spot, state, free);
    if (sure < NAMED || kindOf(tile) === kindOf(spot.as)) continue;
    const at = state.discards.map(entry => !entry.claimed && entry.seat !== 0 && entry.tile === spot.as && (spot.owner ?? entry.seat) === entry.seat).lastIndexOf(true);
    const seen = Array.from(onTable(state));
    seen[kindOf(spot.as)] = Math.max(0, seen[kindOf(spot.as)]! - 1);
    seen[kindOf(tile)]! += 1;
    if (!game.tell(at < 0 ? {do: 'board', seen} : {do: 'mend', at, tile}, spot.id)) continue;
    game.change(spot.id, {as: tile});
    return true;
  }
  return false;
}

/** Counts a tile that was there already, or whose throw nobody can place any more. */
function note(game: Game, {spot, tile}: Fresh): boolean {
  // All copies are accounted for: some name is wrong, here or elsewhere, so counting it would not help.
  if (unseen(game.state)[kindOf(tile)] === 0) return false;
  const seen = Array.from(onTable(game.state));
  seen[kindOf(tile)]! += 1;
  if (!game.tell({do: 'board', seen}, spot.id)) return false;
  game.change(spot.id, {as: tile});
  return true;
}

/** My turn began before a tile could be read: it counts at once, and whose it was is told after my throw. */
function lateTiles(game: Game, news: readonly Fresh[]): boolean {
  const {state, watch} = game;
  for (const item of news) {
    if (item.zone !== 'pond') continue;
    const theirs = state.house.rules === 'riichi' ? item.seat !== 0 && item.spot.first < watch.drewAt + 1500 : isBeforeMine(watch, item.spot);
    if (!theirs && isNew(item.spot)) continue;
    if (!isNamed(item) || !isAnother(item, watch.map.spots)) continue;
    if (!note(game, item)) continue;
    if (theirs && isNew(item.spot)) {
      const at = Math.min(item.spot.first, watch.drewAt - 1);
      const seat = state.house.rules === 'riichi' ? item.seat : turnAt(watch, at).next || 3;
      noteTurn(watch, at, nextSeat(seat));
      watch.owed = [...watch.owed, {spot: item.spot.id, seat}];
    }
    return true;
  }
  return false;
}

/** Whether a new tile was thrown by the others before my turn: some were still to throw, or it lay there already. */
const isBeforeMine = (watch: Watch, {first}: Spot) =>
  first < watch.drewAt - 200 || (turnAt(watch, watch.drewAt - 1).next !== 0 && first < watch.drewAt + 1500);

function owed(game: Game): boolean {
  const {state, watch} = game;
  const [first, ...rest] = watch.owed;
  if (!first || state.phase !== 'wait' || state.replacement !== 'none') return false;
  watch.owed = rest;
  const spot = game.spot(first.spot);
  if (!spot || spot.as === null || first.seat === 0) return true;
  const seen = Array.from(onTable(state));
  seen[kindOf(spot.as)]! -= 1;
  const before = game.state;
  if (!game.tell({do: 'board', seen})) return true;
  const {turns} = watch;
  if (!tellThrow(game, {spot, tile: spot.as, sure: 1, zone: 'pond', seat: first.seat}, first.seat, true)) {
    game.tell({do: 'board', seen: Array.from(onTable(before))});
  }
  // Its turn was noted when it was counted.
  watch.turns = turns;
  return true;
}

// --- my own row -----------------------------------------------------------------------------------------------------

interface Hints {
  adds: Tile[];
  drops: Tile[];
}

/** Tiles that recent pictures show without my holding them, and tiles I hold that they do not show. */
function hints(game: Game): Hints {
  const {watch, state} = game;
  const hand = state.hand.concealed;
  const adds = new Map<number, number>();
  const drops = new Set<Tile>();
  for (const look of watch.rows.slice(-3)) {
    const {placeOf} = fitOf(look, hand);
    const held = new Set<number>();
    placeOf.forEach((j, i) => {
      const logs = look.logs[i]!;
      if (j >= 0 && logs[answerOf(hand[j]!)]! > 0) {
        held.add(j);
        return;
      }
      for (let answer = 0; answer < ANSWERS - 1; answer++) {
        if (logs[answer]! > 1) adds.set(answer, Math.max(adds.get(answer) ?? 0, logs[answer]!));
      }
    });
    hand.forEach((tile, j) => { if (!held.has(j)) drops.add(tile); });
  }
  return {adds: [...adds].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([answer]) => answer), drops: [...drops]};
}

/** Does the best of several options when it is clear enough, and forgets the pictures from before. */
function choose(game: Game, options: Option[]): boolean {
  const {watch} = game;
  const open = options.filter(({what}) => !what.split(', ').some(part => watch.denied.some(entry => entry.what === part))).sort((a, b) => b.total - a.total);
  const [first, second] = open;
  // One picture is enough when it shows every tile of the new hand and nothing else.
  if (!first || first.total < (first.looks < 2 ? isSlow(watch.map) || first.whole > 0 ? SURE + 1.5 : Infinity : SURE)) return false;
  if (first.early) return false;
  // Two names for the same tile: another picture may tell.
  if (second && first.total - second.total < 1.2 && first.looks < 5) return false;
  if (!first.run()) return false;
  watch.rows = watch.rows.filter(look => look.at >= first.since);
  return true;
}

const NOTHING: Verdict = {gain: 0, since: 0, looks: 0, whole: 0};

/** It is not my turn, or not yet: did I draw, take the last tile, or was my hand never what I thought? */
function myMove(game: Game, news: readonly Fresh[]): boolean {
  const {watch, state} = game;
  const hand = state.hand.concealed;
  const options: Option[] = [];
  const {adds, drops} = hints(game);
  const base = known(watch.rows, {hand, turn: false});
  const newest = watch.rows.length - 1;
  if (newest >= 0 && watch.rows[newest]!.at === game.now) {
    const [look, {placeOf, extra}] = [watch.rows[newest]!, base.fits[newest]!];
    if (extra === 0 && look.apart < 0) watch.calm = [...watch.calm, game.now].slice(-30);
    const strange = look.odds.filter((odds, i) => placeOf[i]! < 0 && odds[topOf(odds)]! > 0.8).map(odds => topOf(odds));
    if (strange.length === 1 && !watch.glimpsed.includes(strange[0]!)) watch.glimpsed = [...watch.glimpsed, ...strange];
  }
  const hk = state.house.rules === 'hk';
  const asleep = game.now - watch.threwAt < 2500 && state.replacement === 'none';
  const due = (state.who === 0 ? -4.5 : -6.5) - (asleep ? 3 : 0);

  // My quick turn: drawn and thrown while the row was out of sight.
  const mine = news.find(item => {
    if (item.zone !== 'pond' || !isNew(item.spot)) return false;
    const {seat, late} = throwerOf(game, item);
    return seat === 0 && !late;
  });
  if (mine) quickTurn(game, mine, adds, drops, base, options);

  if (watch.rows.length >= 2 && (adds.length > 0 || drops.length > 0)) {
    for (const tile of adds) {
      if (tile === FLOWER && hk) continue;
      const verdict = weigh(watch.rows, base, {hand: [...hand, tile], turn: true});
      options.push({...verdict, total: verdict.gain + due, what: `draw ${tile}`, run: () => {
        if (!tellMine(game, {do: 'draw', tile}, verdict.since)) return false;
        watch.draws = {...watch.draws, seen: watch.draws.seen + 1};
        return true;
      }});
      for (const drop of drops) correction(game, base, drop, tile, false, options);
    }
    options.push(...stories(game, base, news));
  }
  if (watch.rows.length >= 2) claims(game, base, options);
  if (hk) {
    // One that still stands in my row is on its way to those that lie beside it.
    const standing = watch.rows.slice(-2).map(({odds}) => odds.filter(own => own[FLOWER]! > 0.8).length);
    const extra = flowersOfMine(game).length + (standing.length < 2 ? 0 : Math.min(...standing)) - state.hand.bonus.length;
    const flower = freeFlower(state);
    if (extra > 0 && flower !== null && game.tell({do: dealtFlowers(state) ? 'add' : 'draw', tile: flower})) return true;
  }
  return choose(game, options);
}

/** Beyond the middle, where the others throw more often than I do. */
const isAcross = ({watch, places}: Game, spot: Spot): boolean => fromRack(watch.map, spot).y > places.centre.y + 2;

/** I drew and threw between two looks at my row. */
function quickTurn(game: Game, thrown: Fresh, adds: readonly Tile[], drops: readonly Tile[], base: Known, options: Option[]) {
  const {watch, state} = game;
  const hand = state.hand.concealed;
  const riichi = state.house.rules === 'riichi';
  const {spot} = thrown;
  const lying = (tile: Tile) => Math.log(spot.odds[answerOf(tile)]! * 34 + 0.02) + 3;
  // Without ponds the turn has to have come to me, so the tile before must still lie there.
  const gone = lastGone(game);
  const trust = (riichi ? 3 : gone === null ? -0.5 : gone < 1.2 ? 0.6 : -4) - (riichi || !isAcross(game, spot) ? 0 : 1.5);
  // My turn takes a while; pictures of my row from that time would have shown the tile I drew.
  const calm = calmBefore(game, spot) >= 2 ? unseenDraw(watch) : 0;
  const both = (drawn: Tile, tile: Tile, verdict: Verdict): Option => ({
    ...verdict, looks: Math.max(verdict.looks, spot.views), total: verdict.gain + lying(tile) + trust - 3.6 + calm, what: `draw ${drawn}, discard ${tile}`,
    run: () => {
      if (!tellMine(game, {do: 'draw', tile: drawn}, spot.first)) return false;
      if (!tellMine(game, {do: 'discard', tile}, spot.first)) return false;
      if (calm < 0) watch.draws = {...watch.draws, unseen: watch.draws.unseen + 1};
      game.change(spot.id, {as: tile});
      watch.awaited = watch.awaited.slice(0, -1);
      watch.last = {spot: spot.id, tile, seat: 0};
      return true;
    },
  });
  // The same tile drawn and thrown leaves my row as it was, so that has to be seen afterwards.
  const same = base.fits.some((fit, g) => watch.rows[g]!.at >= spot.first && fit.extra + fit.lost + fit.hidden === 0);
  if (thrown.sure > NAMED && spot.views >= 3 && !drops.includes(thrown.tile) && same) {
    options.push(both(thrown.tile, thrown.tile, {...NOTHING, gain: wasHeld(game, thrown.tile) ? 4 - calm : riichi ? 0 : spot.views >= 5 ? 2.2 : 1.4}));
  }
  for (const drawn of adds) {
    for (const tile of new Set(hand)) {
      if (tile === drawn || oddsOf(spot, kindOf(tile)) < 0.1) continue;
      options.push(both(drawn, tile, weigh(watch.rows, base, {hand: [...less(hand, [tile]), drawn], turn: false})));
    }
  }
}

/** A name has to be better by this much, over this many pictures, before a tile that has long been in my hand gets it. */
const BETTER = 10;
const OFTEN = 14;

/**
 * One tile that is hard to read reads right a little more often than wrong. No few pictures tell, but all of them do,
 * so what speaks for another name is added up as long as I hold the tile.
 */
function recheck(game: Game) {
  const {watch, state} = game;
  const last = watch.rows[watch.rows.length - 1];
  const hand = state.hand.concealed;
  if (!last || last.at !== game.now) return;
  const {placeOf, extra} = fitOf(last, hand);
  if (extra > 0) return;
  /** How much better one name fits than the known one, for whichever of the equal tiles it fits best. */
  const better = (from: Tile, to: number) => {
    let most = -3;
    placeOf.forEach((j, i) => {
      if (hand[j] !== from) return;
      // Beside its twin and a tile of the other kind, its look tells more than its name.
      const like = (answer: number) => Math.max(-1, ...placeOf.map((k, other) => (other !== i && answerOf(hand[k]!) === answer ? likeness(last.looks[i]!, last.looks[other]!) : -1)));
      const [twin, rival] = [like(answerOf(from)), like(to)];
      const looks = twin < 0 || rival < 0 ? 0 : (rival - twin) * 10;
      most = Math.max(most, Math.min(3, last.logs[i]![to]! - last.logs[i]![answerOf(from)]! + looks));
    });
    return most;
  };
  const doubts = watch.doubts.filter(({from}) => hand.includes(from)).map(doubt => ({...doubt, sum: doubt.sum + better(doubt.from, doubt.to), looks: doubt.looks + 1}));
  placeOf.forEach((j, i) => {
    const from = hand[j]!;
    const to = topOf(last.odds[i]!);
    if (to === answerOf(from) || watch.byHand.includes(from) || doubts.some(doubt => doubt.from === from && doubt.to === to)) return;
    doubts.push({from, to, sum: better(from, to), looks: 1});
  });
  watch.doubts = doubts.filter(({sum}) => sum > -6);
  const sure = watch.doubts.filter(({sum, looks}) => sum >= BETTER && looks >= OFTEN).sort((a, b) => b.sum - a.sum)[0];
  if (!sure || (sure.to === FLOWER && state.house.rules === 'hk')) return;
  const action: Action = {do: 'fix', from: sure.from, to: sure.to};
  if (!game.isDenied(action) && readsBetter(watch.rows, hand, [...less(hand, [sure.from]), sure.to]) && game.tell(action)) watch.doubts = watch.doubts.filter(({from}) => from !== sure.from);
}

/** One tile of my hand was read wrong. What the wearer put right stays. */
function correction(game: Game, base: Known, from: Tile, to: Tile, turn: boolean, options: Option[]) {
  const {watch, state} = game;
  if (from === to || watch.byHand.includes(from)) return;
  const verdict = weigh(watch.rows, base, {hand: [...less(state.hand.concealed, [from]), to], turn});
  const just = from === state.drawn;
  options.push({
    ...verdict, total: verdict.gain - (just ? 3 : 6.5) - (verdict.looks < (just ? 3 : 4) ? 9 : 0), what: `fix ${from} ${to}`,
    run: () => readsBetter(watch.rows, state.hand.concealed, [...less(state.hand.concealed, [from]), to]) && game.tell({do: 'fix', from, to}),
  });
}

/** Did I take a tile? My row lost what goes with it, and the set lies in front of me. */
function claims(game: Game, base: Known, options: Option[]) {
  const {watch, state} = game;
  const hand = state.hand.concealed;
  const last = lastDiscard(state);
  const groups = newGroups(game, true).filter(({spots}) => spots.length >= 2);
  const gone = lastGone(game);
  const consider = (claim: Claim, logged: boolean) => {
    if (claim.type === 'win') return;
    const kinds = [...claim.with, claim.tile].map(kindOf);
    const laid = groups.map(({spots}) => ({spots, by: agreement(spots, kinds)})).sort((a, b) => b.by - a.by)[0];
    // Three faces that read as the set say enough by themselves.
    const seen = laid && laid.by > 2 ? Math.min(laid.spots.length >= 3 ? 8 : 5, laid.by) : 0;
    if (!logged && seen < 4) return;
    const verdict = weigh(watch.rows, base, {hand: less(hand, claim.with), turn: false});
    const left = !logged || gone === null ? 0 : gone === 0 ? -6 : gone >= 1.5 ? 2 : 0;
    options.push({
      ...verdict, early: verdict.whole === 0, total: verdict.gain + seen + left - (logged ? 2.5 : 4) - (seen === 0 && verdict.looks < 4 ? 3 : 0), what: `claim ${claim.type} ${claim.tile}`,
      looks: Math.max(verdict.looks, seen > 0 ? Math.min(...laid!.spots.map(spot => spot.views)) : 0),
      run: () => {
        const thrown = logged ? watch.last?.spot ?? null : null;
        if (!tellMine(game, {do: 'claim', claim}, verdict.since)) return false;
        if (laid && seen > 0) settleSet(game, laid.spots, kinds, thrown);
        else if (thrown !== null) game.remove([thrown]);
        watch.last = null;
        return true;
      },
    });
  };
  const open = last && !last.claimed && last.seat !== 0 && state.phase === 'claim' ? last : null;
  if (open) for (const claim of claimOptions(state, open.seat, open.tile)) consider(claim, true);
  // While my row still shows every tile I hold, I have taken nothing.
  const newest = base.fits[base.fits.length - 1]!;
  if (groups.length === 0 || (newest.lost + newest.hidden === 0 && !watch.blind)) return;
  for (const type of ['pung', 'chow', 'kong', 'quint'] as const) {
    for (const claim of openClaims(state, type)) if (claim.tile !== open?.tile) consider(claim, false);
  }
}

/** I hold a tile to throw: what have I done? */
function myTurn(game: Game, news: readonly Fresh[]): boolean {
  const {watch, state} = game;
  const hand = state.hand.concealed;
  const riichi = state.house.rules === 'riichi';
  const base = known(watch.rows, {hand, turn: true});
  const {adds, drops} = hints(game);
  const options: Option[] = [];
  const pond = news.filter(({zone, spot}) => zone === 'pond' && isNew(spot));
  const after = riichi ? pond : pond.filter(({spot}) => !isBeforeMine(watch, spot));
  const mine = riichi ? pond.filter(({seat, spot}) => seat === 0 && spot.first >= watch.drewAt - 200) : after.slice(0, 1);
  // Somebody after me has thrown already, so I must have.
  const goneOn = (riichi ? pond.filter(({seat, spot}) => seat !== 0 && spot.first > watch.drewAt + 1500) : after.slice(1)).some(({spot}) => spot.views >= 2) ? 2.5 : 0;
  // The longer I hold it the likelier I have thrown.
  const thinking = Math.max(0, Math.min(1.5, (game.now - watch.drewAt - 2000) / 3000));
  const suggested = mine.flatMap(({spot}) => [...new Set(hand)].filter(tile => spot.odds[answerOf(tile)]! > 0.05));
  for (const drop of new Set([...drops, ...suggested])) {
    const idea = {hand: less(hand, [drop]), turn: false};
    const row = watch.rows.length > 0 ? weigh(watch.rows, base, idea) : NOTHING;
    let lying = 0;
    let looks = 0;
    let since = 0;
    for (const {spot} of mine) {
      const by = Math.log(spot.odds[answerOf(drop)]! * 34 + 0.3) + (spot.views >= 3 ? 4.5 : 3.5) + (riichi ? 1 : 0);
      if (by > lying) [lying, looks, since] = [by, spot.views, spot.first];
    }
    const seen = row.gain > 0;
    // Nobody saw it on the table yet. The tile I drew stands or lies apart, where it is overlooked more easily.
    const hidden = drop === state.drawn ? 3 : row.looks < 3 ? 2 : 0;
    // A blank face is overlooked so often that missing it alone says nothing.
    const unclear = drop === BLANK && goneOn === 0;
    // My row was read again after the tile was there, and nothing is missing: then it is not mine.
    const still = watch.rows.findIndex(look => look.at >= since + 400);
    const against = !seen && lying > 0 && still >= 0 ? Math.max(-6, weigh(watch.rows, base, idea, still).gain) : 0;
    options.push({
      gain: row.gain, whole: row.whole, early: lying === 0 && (row.whole === 0 || unclear), looks: Math.max(seen ? row.looks : 0, looks), since: seen ? row.since : since,
      total: Math.max(0, row.gain) + Math.min(0, against) + lying + goneOn + thinking - 4.2 - (lying === 0 ? hidden : 0) - (drop === JOKER ? KEPT : 0), what: `discard ${drop}`,
      run: () => tellMine(game, {do: 'discard', tile: drop}, seen ? row.since : since),
    });
  }
  for (const tile of adds) for (const drop of drops) correction(game, base, drop, tile, true, options);
  for (const kind of kongOptions(state)) {
    const own = hand.filter(tile => kindOf(tile) === kind);
    const row = weigh(watch.rows, base, {hand: less(hand, own), turn: false});
    const laid = newGroups(game, true).some(({spots}) => spots.some((spot: Spot) => oddsOf(spot, kind) > 0.4));
    options.push({
      ...row, total: row.gain - 4 + (laid ? 4 : own.length === 1 ? -5 : 0), what: `kong ${kind}`,
      run: () => tellMine(game, {do: 'kong', kind}, row.since),
    });
  }
  for (const {seat, meld, tile} of swapOptions(state)) {
    const row = weigh(watch.rows, base, {hand: [...less(hand, [tile]), JOKER], turn: true});
    options.push({...row, total: row.gain - 3, what: 'swap', run: () => game.tell({do: 'swap', seat, meld})});
  }
  if (adds.length + drops.length > 1) options.push(...stories(game, base, news));
  return choose(game, options);
}

