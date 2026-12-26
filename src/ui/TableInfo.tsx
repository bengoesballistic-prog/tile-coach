import {TextStyle, TextView} from '@wearables-ui-toolkit/mrbd';
import type {ReactNode} from 'react';
import {feedback, type Advice, type Feedback, type Option, type Ready} from '../engine/coach.ts';
import {SEAT_NAMES, type Risk} from '../engine/danger.ts';
import {IMPOSSIBLE} from '../engine/distance.ts';
import {scoreLabel, scoreRange} from '../engine/score.ts';
import {dealSize, lastDiscard, type TableState} from '../engine/table.ts';
import {shortName, tileName} from '../engine/tiles.ts';
import type {HouseRules, Score, Tile} from '../engine/types.ts';
import type {Mode} from './commands.ts';
import {Counts, ink, Line} from './parts.tsx';
import type {Data, Help} from './store.ts';
import {TileFace} from './TileFace.tsx';

/** The lines above the hand, and the details below it on my turn. */

export function Info({table, mode, help, advice, focusTile, note, practice}: {
  table: TableState; mode: Mode; help: Help; advice: Advice | null; focusTile: Tile | null;
  note: Data['note']; practice: boolean;
}) {
  const {house, phase, hand} = table;
  if (mode.name === 'fix') {
    return mode.tile === null
      ? <Line size="big">Which tile is wrong?</Line>
      : <><Line size="big">Change {tileName(mode.tile, house.rules)}</Line><Line tone="quiet">Pick the right tile</Line></>;
  }
  if (mode.name === 'open') return <Line size="big">Which one did you take?</Line>;
  if (mode.name === 'called') return <Line size="big">Who took it, and how?</Line>;
  if (mode.name === 'riichi') return <Line size="big">Who called riichi?</Line>;
  if (phase === 'dora' || mode.name === 'dora') return <Line size="big">Dora indicator?</Line>;
  if (phase === 'deal') {
    const size = dealSize(house);
    return (
      <>
        <Line size="big">My tiles: {hand.concealed.length} of {size}{hand.bonus.length > 0 ? ` + ${hand.bonus.length} flowers` : ''}</Line>
        <Line tone="quiet">Swipe to a tile, pinch to add it</Line>
      </>
    );
  }
  if (phase === 'over') return <ResultTitle table={table} />;
  if (phase === 'claim') {
    const last = lastDiscard(table)!;
    return <Line size="big">{SEAT_NAMES[last.seat]} threw {tileName(last.tile, house.rules)}</Line>;
  }
  if (!advice) return null;
  if (phase === 'turn' && advice.win?.score.ok) {
    return <><Line size="big" tone="good">You win!</Line><Line tone="good">{scoreLabel(advice.win.score, house)}</Line></>;
  }
  if (phase === 'turn') return <TurnInfo table={table} help={help} advice={advice} focusTile={focusTile} />;

  if (house.rules === 'american' && table.card.length === 0) {
    return <><Line size="big">Your card is empty</Line><Line tone="quiet">Add your hands under Settings</Line></>;
  }
  return (
    <>
      {help === 'check'
        ? note
          ? <><Line size="big" tone={note.good ? 'good' : 'gold'}>{note.text}</Line><Line>{note.why}</Line></>
          : <Line size="big">{practice ? 'Watch the table' : whoseTurn(table)}</Line>
        : (
          <>
            <Headline advice={advice} />
            {advice.stuck && <Warning risk="risky">{advice.stuck}</Warning>}
            {help === 'full' && (advice.ready ? <ReadyLine ready={advice.ready} house={house} compact /> : <Counts items={advice.helps} most={7} />)}
          </>
        )}
    </>
  );
}

const whoseTurn = (table: TableState) => (table.who === 0 ? 'Add the tile you drew' : `What did ${SEAT_NAMES[table.who]} throw?`);

function Headline({advice}: {advice: Advice | Option}) {
  if (advice.away >= IMPOSSIBLE - 2) return <Line size="big">No hand fits these tiles yet</Line>;
  const american = /[A-Z0-9]{2}/.test(advice.plan);
  return (
    <div className="tc-headline">
      <Line size="big" tone={advice.away === 0 && !advice.ready?.problem ? 'good' : 'plain'}>
        {advice.away > 0 ? `${advice.away} from ready` : advice.ready?.problem ? 'Ready, but look:' : 'Ready!'}
      </Line>
      {advice.away > 0 && <Line size="small" tone="quiet">{advice.total} tiles help{advice.plan && !american ? ` · ${advice.plan}` : ''}</Line>}
    </div>
  );
}

function TurnInfo({table, help, advice, focusTile}: {table: TableState; help: Help; advice: Advice; focusTile: Tile | null}) {
  if (help === 'check') return <><Line size="big">Your throw</Line><Line tone="quiet">I will tell you afterwards</Line></>;
  const option = advice.options.find(entry => entry.tile === focusTile) ?? advice.best;
  if (!option || !advice.best) return null;
  const isBest = option.tile === advice.best.tile;
  if (help === 'hint') {
    return (
      <>
        <Headline advice={advice} />
        <Line tone="gold">{advice.nudge}</Line>
        <RiskLine risk={option.risk} />
      </>
    );
  }
  const note = isBest ? null : feedback(table, advice, option.tile);
  return (
    <>
      <Headline advice={option} />
      <Line tone={isBest ? 'gold' : 'plain'}>
        {isBest || !note ? advice.reason : lookedAt(note, option, shortName(option.tile, table.house.rules))}
      </Line>
      {advice.win && !advice.win.score.ok
        ? <Warning risk="risky">Complete, but {lowerFirst(advice.win.score.problem!)}</Warning>
        : option.stuck ? <Warning risk="risky">{option.stuck}</Warning> : <RiskLine risk={option.risk} />}
    </>
  );
}

const lowerFirst = (text: string) => text[0]!.toLowerCase() + text.slice(1);

/** One line about a tile that is not the suggested one. The warning below it already names a danger. */
const lookedAt = (note: Feedback, option: Option, name: string): string =>
  note.good ? `${name}: just as good` : option.risk.why && note.why.includes(option.risk.why) ? note.text : `${name}: ${note.why}`;

function RiskLine({risk}: {risk: Risk}) {
  if (risk.level === 'safe') return null;
  return <Warning risk={risk.level}>{risk.level === 'risky' ? 'Risky' : 'Careful'}: {risk.why}</Warning>;
}

function Warning({risk, children}: {risk: 'risky' | 'caution'; children: ReactNode}) {
  return (
    <div className="tc-warning" {...ink(risk === 'risky' ? 'risky' : 'warn')}>
      <svg viewBox="0 0 24 24" className="tc-sign" aria-hidden="true">
        <path d="M12 3 22 21H2Z" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinejoin="round" />
        <path d="M12 9v6M12 17.6v.6" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />
      </svg>
      <TextView as="p" textStyle={TextStyle.LABEL_EMPHASIZED} {...ink(risk === 'risky' ? 'risky' : 'warn')}>{children}</TextView>
    </div>
  );
}

const unitOf = (score: Score, house: HouseRules) => `${score.units} ${house.rules === 'hk' ? 'faan' : house.rules === 'riichi' ? 'han' : 'pts'}`;

function ReadyLine({ready, house, compact = false}: {ready: Ready; house: HouseRules; compact?: boolean}) {
  const claimed = ready.waits.filter(wait => wait.onDiscard);
  const own = ready.waits.filter(wait => !wait.onDiscard);
  const usable = claimed.length > 0 ? claimed : own.filter(wait => wait.worth > 0);
  const size = compact ? 'small' : 'normal';
  return (
    <div className={compact ? 'tc-ready tc-compact' : 'tc-ready'}>
      <div className="tc-waits">
        {ready.waits.map(wait => (
          <span key={wait.kind} className="tc-wait">
            <TileFace tile={wait.kind} />
            <TextView as="span" textStyle={TextStyle.META2_EMPHASIZED}>×{wait.left}</TextView>
            {!compact && ready.waits.length <= 5 && (
              <TextView as="span" textStyle={TextStyle.META2}>{wait.onDiscard || ready.problem ? unitOf(wait.score, house) : 'own draw'}</TextView>
            )}
          </span>
        ))}
      </div>
      {ready.problem && <Warning risk="risky">{ready.problem}</Warning>}
      {usable.length > 0 && (
        <Line tone={ready.problem ? 'plain' : 'good'} size={size}>
          {ready.left} left · {scoreRange(usable.map(wait => wait.score), house)}{ready.needsRiichi ? ' with riichi' : ''}
        </Line>
      )}
      {claimed.length > 0 && own.length > 0 && (
        <Line size="small">Only on your own draw: {own.length <= 3 ? own.map(wait => shortName(wait.kind, house.rules)).join(', ') : `${own.length} of these`}</Line>
      )}
    </div>
  );
}

export function TurnDetails({table, advice, focusTile}: {table: TableState; advice: Advice; focusTile: Tile | null}) {
  const option = advice.options.find(entry => entry.tile === focusTile) ?? advice.best;
  if (!option || advice.win?.score.ok) return null;
  return (
    <div className="tc-details">
      <Line tone="quiet" size="small">{option.ready ? 'Winning tiles' : 'Tiles that help, and how many are left'}</Line>
      {option.ready ? <ReadyLine ready={option.ready} house={table.house} /> : <Counts items={option.helps} most={advice.lines.length > 0 ? 6 : 13} />}
      {advice.lines.length > 0 && (
        <div className="tc-lines">
          {advice.lines.slice(0, 2).map(({line, away}) => <Line key={line.id} size="small">{line.text} · {away === 0 ? 'ready' : `${away} away`}</Line>)}
        </div>
      )}
    </div>
  );
}

function ResultTitle({table}: {table: TableState}) {
  const result = table.result!;
  if (result.winner === null) return <Line size="big">Hand over, no winner</Line>;
  const how = result.by === 'self' ? 'on their own draw' : result.from === 0 ? 'on your tile' : `on ${SEAT_NAMES[result.from ?? 0]}’s tile`;
  return result.winner === 0
    ? <Line size="big" tone="good">You win!</Line>
    : <Line size="big">{SEAT_NAMES[result.winner]} wins {how}</Line>;
}

