import {ScrollView, TextStyle, TextView} from '@wearables-ui-toolkit/mrbd';
import type {KeyboardEvent, ReactNode} from 'react';
import {SEAT_NAMES} from '../engine/danger.ts';
import {scoreLabel} from '../engine/score.ts';
import {act as tryOut, claimOptions, lastDiscard, type Action, type Claim, type ClaimType, type TableState} from '../engine/table.ts';
import {kindOf, rankOf, shortName, sortTiles, tileName} from '../engine/tiles.ts';
import type {HouseRules, Meld, Rel, Tile} from '../engine/types.ts';
import {CENTRE, runsWith, type Mode} from './commands.ts';
import {Choice, focusKey, ink, Line} from './parts.tsx';
import {adviseClaim, perform, type Help} from './store.ts';
import {TileFace} from './TileFace.tsx';

/** Everything that can appear below the hand. */

const SEATS: {seat: Rel; text: string}[] = [{seat: 0, text: 'I draw'}, {seat: 1, text: 'Right'}, {seat: 2, text: 'Across'}, {seat: 3, text: 'Left'}];

/** Whose tile comes next. Left and right change it; passing over the strip on the way up or down does not. */
export function SeatStrip({table}: {table: TableState}) {
  const choose = (seat: Rel) => (table.who === seat || perform({do: 'who', seat}));
  const onKey = (seat: Rel) => (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const next = SEATS[seat + (event.key === 'ArrowRight' ? 1 : -1)];
    if (next && choose(next.seat)) focusKey(`seat-${next.seat}`);
  };
  const due = table.replacement !== 'none';
  return (
    <div className={`tc-strip${due ? ' tc-strip-one' : ''}`} role="group" aria-label="Whose tile">
      {(due ? [{seat: 0 as Rel, text: 'Now your replacement tile'}] : SEATS).map(({seat, text}) => (
        <Choice
          key={seat} k={`seat-${seat}`} className="tc-seat" selected={table.who === seat} label={seat === 0 ? text : `${text} throws`}
          onPick={() => { if (choose(seat)) focusKey(CENTRE); }} onKeyDown={onKey(seat)}>
          <TextView as="span" textStyle={table.who === seat ? TextStyle.META2_EMPHASIZED : TextStyle.META2} {...ink(table.who === seat ? 'gold' : 'plain')}>{text}{table.others[seat]?.riichi && seat !== 0 ? ' !' : ''}</TextView>
        </Choice>
      ))}
    </div>
  );
}

export const Tiles = ({tiles}: {tiles: Tile[]}) => <span className="tc-tiles">{tiles.map((tile, index) => <TileFace key={index} tile={tile} />)}</span>;

export const Picker = ({children}: {children: ReactNode}) => (
  <ScrollView className="tc-picker-view"><div className="tc-picker">{children}</div></ScrollView>
);

const CLAIM_NAMES: Record<ClaimType, string> = {
  win: 'Win', chow: 'Chow', pung: 'Pung', kong: 'Kong', ckong: 'Kong', quint: 'Quint', sextet: 'Sextet',
};

export function claimLabel(claim: Claim, house: HouseRules): string {
  return `${CLAIM_NAMES[claim.type]} ${tileName(claim.tile, house.rules)}${claim.with.length > 0 ? ` with ${claim.with.map(tile => shortName(tile, house.rules)).join(' and ')}` : ''}`;
}

export function ClaimView({table, help, act}: {table: TableState; help: Help; act: (action: Action) => boolean}) {
  const last = lastDiscard(table)!;
  const advice = adviseClaim(table);
  const claims = claimOptions(table, last.seat, last.tile);
  const same = (claim: Claim) => advice.best !== null && claim.type === advice.best.type && claim.with.join() === advice.best.with.join();
  // The recommended claim comes first.
  const ordered = [...claims].sort((a, b) => Number(same(b)) - Number(same(a)));
  const take = advice.verdict === 'take';
  return (
    <div className="tc-claim">
      <TileFace tile={last.tile} className="tc-thrown" />
      {help === 'full' && <TextView as="p" textStyle={TextStyle.BODY2_EMPHASIZED} {...ink(take ? 'good' : 'gold')}>{take ? 'Take it' : 'Pass'}</TextView>}
      {help !== 'check' && <Line>{help === 'full' ? advice.reason : advice.nudge}</Line>}
      <Picker>
        {ordered.map((claim, index) => (
          <Choice key={index} k={index === 0 ? 'claim-best' : `claim-${index}`} className="tc-option" label={claimLabel(claim, table.house)} onPick={() => act({do: 'claim', claim})}>
            <TextView as="span" textStyle={TextStyle.LABEL_EMPHASIZED}>{CLAIM_NAMES[claim.type]}</TextView>
            {claim.type === 'chow' && <Tiles tiles={sortTiles([...claim.with, claim.tile])} />}
          </Choice>
        ))}
        <Choice k="pass" className="tc-option" label="Pass" onPick={() => act({do: 'pass'})}>
          <TextView as="span" textStyle={TextStyle.LABEL_EMPHASIZED}>Pass</TextView>
        </Choice>
      </Picker>
    </div>
  );
}

export interface Pick {
  label: string;
  run: () => void;
}

/** Plain choices in words. */
export const Picks = ({picks}: {picks: Pick[]}) => (
  <Picker>
    {picks.map(({label, run}, index) => (
      <Choice key={label} k={`pick-${index}`} className="tc-option" label={label} onPick={run}>
        <TextView as="span" textStyle={TextStyle.META1}>{label}</TextView>
      </Choice>
    ))}
  </Picker>
);

/** Somebody else took the last discard. */
export function CalledPicker({table, seat, act, setMode}: {
  table: TableState; seat: Rel | null; act: (action: Action) => boolean; setMode: (mode: Mode) => void;
}) {
  const last = lastDiscard(table)!;
  const seats = ([1, 2, 3] as const).filter(other => other !== last.seat);
  if (table.house.rules === 'american') {
    return <Picks picks={seat === null
      ? seats.map(other => ({label: SEAT_NAMES[other], run: () => setMode({name: 'called', seat: other})}))
      : jokerSets(table, seat).map(({label, action}) => ({label, run: () => act(action)}))} />;
  }
  const kind = kindOf(last.tile);
  const picks: Pick[] = [];
  for (const other of seats) {
    const name = SEAT_NAMES[other];
    for (const type of ['pung', 'kong'] as const) picks.push({label: `${name} ${type}`, run: () => act({do: 'called', seat: other, type})});
    if (other !== (last.seat + 1) % 4) continue;
    for (const low of runsWith(kind)) {
      picks.push({label: `${name} chow ${rankOf(low)}-${rankOf(low) + 2}`, run: () => act({do: 'called', seat: other, type: 'chow', low})});
    }
  }
  return <Picks picks={picks} />;
}

/** American: every size of set, with every number of jokers there can still be. */
function jokerSets(table: TableState, seat: Rel): {label: string; action: Action}[] {
  return (['pung', 'kong', 'quint'] as const).flatMap((type, at) => [0, 1, 2, 3, 4].slice(0, at + 3).map(jokers => ({
    label: `${CLAIM_NAMES[type]}${jokers === 0 ? '' : jokers === 1 ? ' + joker' : ` + ${jokers} jokers`}`,
    action: {do: 'called', seat, type, jokers} as const,
  }))).filter(({action}) => tryOut(table, action).ok);
}

/** Fix: what is not in my row of tiles, newest first. */
export function FixPicker({table, setMode}: {table: TableState; setMode: (mode: Mode) => void}) {
  const thrown = table.discards.map((entry, at) => ({...entry, at})).filter(({seat, claimed}) => seat !== 0 && !claimed).reverse().slice(0, 9);
  return (
    <Picker>
      {table.hand.bonus.map(tile => (
        <Choice key={tile} k={`flower-${tile}`} className="tc-option" label={`My ${tileName(tile, table.house.rules)}`} onPick={() => setMode({name: 'fix', tile})}>
          <TextView as="span" textStyle={TextStyle.META2}>Mine</TextView><Tiles tiles={[tile]} />
        </Choice>
      ))}
      {thrown.map(({seat, tile, at}) => (
        <Choice key={at} k={`thrown-${at}`} className="tc-option" label={`${SEAT_NAMES[seat]} threw ${tileName(tile, table.house.rules)}`} onPick={() => setMode({name: 'mend', at})}>
          <TextView as="span" textStyle={TextStyle.META2}>{SEAT_NAMES[seat]}</TextView><Tiles tiles={[tile]} />
        </Choice>
      ))}
    </Picker>
  );
}

/** A run shows its ends, a pung or kong its tile and how many. */
const SmallSet = ({meld}: {meld: Meld}) => (
  <span className="tc-small-set">
    <TileFace tile={meld.tiles[0]!} />
    <TextView as="span" textStyle={TextStyle.META2}>{meld.type === 'chow' ? '–' : `×${meld.tiles.length}`}</TextView>
    {meld.type === 'chow' && <TileFace tile={meld.tiles[2]!} />}
  </span>
);

/** Practice: what the others threw last. */
export function Others({table}: {table: TableState}) {
  return (
    <div className="tc-others">
      {([1, 2, 3] as const).map(seat => {
        const last = [...table.discards].reverse().find(entry => entry.seat === seat);
        const newest = lastDiscard(table) === last;
        return (
          <div key={seat} className={`tc-other${newest ? ' tc-newest' : ''}`}>
            <Line size="small" tone={table.who === seat ? 'gold' : 'quiet'}>{SEAT_NAMES[seat]}{table.others[seat]!.riichi ? ' riichi' : ''}</Line>
            {last ? <TileFace tile={last.tile} /> : <span className="tc-blank" />}
            <span className="tc-sets">{table.others[seat]!.melds.map((meld, index) => <SmallSet key={index} meld={meld} />)}</span>
          </div>
        );
      })}
    </div>
  );
}

export function ResultView({table}: {table: TableState}) {
  const {score, tile} = table.result!;
  if (!score) return <Line tone="quiet">Pinch for the next hand</Line>;
  return (
    <div className="tc-result">
      <div className="tc-result-top">
        {tile !== undefined && <TileFace tile={tile} className="tc-thrown" />}
        <TextView as="p" textStyle={TextStyle.BODY2_EMPHASIZED} {...ink('good')}>{scoreLabel(score, table.house)}</TextView>
      </div>
      <div className="tc-items">
        {score.items.map(item => <Line key={item.name} size="small">{item.name} <span>{table.house.rules === 'american' && item.value === 2 ? '×2' : item.value}</span></Line>)}
      </div>
    </div>
  );
}
