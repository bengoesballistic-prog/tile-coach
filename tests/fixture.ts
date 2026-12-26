import {parseTiles} from '../src/engine/tiles.ts';
import type {Hand, HouseRules, Meld, MeldType, RuleSet, Score, Win, Wind} from '../src/engine/types.ts';

/**
 * Known hands. The expected values were written by other people's libraries and by separate solvers,
 * never by this engine; see design/testing.md. Format: tests/known/README.md.
 */
export interface KnownHand {
  id: string;
  name: string;
  hand: string;
  melds: string[];
  distance: number;
  waits: string;
  win: {tile: string; by: Win['by']; extras: string[]} | null;
  score: Record<string, unknown> | null;
  seat?: string;
  round?: string;
  flowers?: string;
  dora?: string[];
  ura?: string[];
}

const wind = (letter = 'E') => 'ESWN'.indexOf(letter) as Wind;
const AMERICAN_SIZES: MeldType[] = ['pung', 'kong', 'quint', 'sextet'];

export function readHand(known: KnownHand, rules: RuleSet): {hand: Hand; house: HouseRules; win: Win | null} {
  const melds = known.melds.map((text): Meld => {
    const [type, notation] = text.split(':') as [string, string];
    const tiles = parseTiles(notation, rules);
    return {type: type === 'exp' ? AMERICAN_SIZES[tiles.length - 3]! : (type as MeldType), tiles};
  });
  const tilesOf = (list: string[] = []) => list.flatMap(text => parseTiles(text, rules));
  const extras = new Set(known.win?.extras);
  return {
    hand: {concealed: parseTiles(known.hand, rules), melds, bonus: rules === 'hk' ? parseTiles(known.flowers ?? '') : []},
    house: {rules, seat: wind(known.seat), round: wind(known.round), minFaan: 0, redFives: true},
    win: known.win && {
      tile: parseTiles(known.win.tile, rules)[0]!,
      by: known.win.by,
      lastTile: extras.has('lastTile'), robKong: extras.has('robKong'), afterKong: extras.has('afterKong'),
      doubleKong: extras.has('doubleKong'), heavenly: extras.has('heavenly'), earthly: extras.has('earthly'),
      riichi: extras.has('doubleRiichi') ? 2 : extras.has('riichi') ? 1 : 0, ippatsu: extras.has('ippatsu'),
      dora: tilesOf(known.dora), ura: tilesOf(known.ura),
    },
  };
}

const itemsOf = (score: Score) => Object.fromEntries(score.items.map(item => [item.name, item.value]));

/** Our score written the way the fixtures write it. */
export function asFixture(score: Score | null, rules: RuleSet, by: Win['by']): unknown {
  if (!score || (rules === 'riichi' && !score.ok)) return null;
  if (rules === 'hk') return {faan: score.units, items: itemsOf(score)};
  if (rules === 'american') {
    return by === 'discard'
      ? {value: score.units, discarder: score.pay.discarder, others: score.pay.others}
      : {value: score.units, each: score.pay.others};
  }
  const items = itemsOf(score);
  const limit = score.items.length > 0 && score.items.every(item => item.value % 13 === 0);
  return {
    han: score.units, fu: score.fu, yaku: items, yakuman: limit ? score.units / 13 : 0,
    pay: by === 'discard' ? {ron: score.pay.discarder}
      : score.pay.dealer === undefined ? {tsumo: [score.pay.others]} : {tsumo: [score.pay.others, score.pay.dealer]},
  };
}
