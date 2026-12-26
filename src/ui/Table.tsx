import {Button, ButtonRail, TextStyle, TextView} from '@wearables-ui-toolkit/mrbd';
import {memo, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode} from 'react';
import type {Advice} from '../engine/coach.ts';
import {SEAT_NAMES} from '../engine/danger.ts';
import {dealtFlowers, openClaims, refusal, unseen, type Action, type TableState} from '../engine/table.ts';
import {isBonus, kindOf, sortTiles, tileName} from '../engine/tiles.ts';
import type {Tile} from '../engine/types.ts';
import {holdCamera, startCamera, stopCamera, useCamera, type CameraNow} from './camera.ts';
import {CameraMark, Following, Reading, ReadingInfo, ReadingRow, REASONS} from './CameraViews.tsx';
import {commandsFor, PLAY, startKey, theirKong, type CameraUse, type Mode} from './commands.ts';
import {Choice, HandRow, inOrder, Line, Screen, useStartFocus} from './parts.tsx';
import {advise, adviseClaim, clearMessage, follow, keepRules, perform, startHand, tableNow, undo, usesCamera, useData, type Help} from './store.ts';
import {Info, TurnDetails} from './TableInfo.tsx';
import {CalledPicker, ClaimView, claimLabel, FixPicker, Others, Picker, Picks, ResultView, SeatStrip, Tiles} from './TableViews.tsx';
import {TilePad} from './TilePad.tsx';
import {useComputerPlayers} from './useComputerPlayers.ts';
import {useThinkAhead} from './useThinkAhead.ts';

export function Table() {
  const data = useData();
  const table = tableNow(data);
  useEffect(keepRules, []);
  if (!table) return <NoTable />;
  return (
    <LiveTable
      key={data.settings.mode} table={table} help={data.settings.help} practice={data.settings.mode === 'practice'} wantsCamera={usesCamera(data)} />
  );
}

function NoTable() {
  useStartFocus('start', 'none');
  return (
    <Screen name="table">
      <Line size="big">No hand yet</Line>
      <div className="tc-foot"><ButtonRail><Button title="New hand" alwaysShowText data-key="start" onClick={startHand} /></ButtonRail></div>
    </Screen>
  );
}

function LiveTable({table, help, practice, wantsCamera}: {table: TableState; help: Help; practice: boolean; wantsCamera: boolean}) {
  const {message, note} = useData();
  const camera = useCamera();
  const use: CameraUse = !wantsCamera ? 'none' : camera.status === 'live' ? 'on' : 'off';
  const {house, phase} = table;
  const [mode, showMode] = useState<Mode>(PLAY);
  const [looked, setLooked] = useState<Tile | null>(null);
  const [undoing, setUndoing] = useState(false);
  // The hand and the suggestion are drawn first; the pad and the buttons follow.
  const late = useDeferredValue(table);
  // Until they have followed, a pinch on what they still show must not count.
  const outdated = late.phase !== table.phase || late.who !== table.who || late.discards.length !== table.discards.length;
  const lateLooked = useDeferredValue(looked);
  const fresh = useRef(true);
  useLayoutEffect(() => { fresh.current = !outdated; }, [outdated]);
  useComputerPlayers(practice && phase === 'wait', table);
  useThinkAhead(!practice && phase === 'wait' && table.who === 0 && late === table, table);
  // The camera belongs to this screen: leaving it lets go, and only another pinch starts it again.
  useEffect(() => stopCamera, []);
  useEffect(() => { holdCamera(mode.name !== 'play'); }, [mode.name]);

  const advice = phase === 'turn' || phase === 'wait' ? adviceNow(table) : null;
  const best = advice?.best?.tile ?? null;
  const tiles = useMemo(() => inOrder(table.hand.concealed), [table.hand.concealed]);
  const drawnKey = table.drawn === null ? null : [...tiles].reverse().find(entry => entry.tile === table.drawn)?.key ?? null;

  const setMode = useCallback((next: Mode) => {
    setUndoing(false);
    clearMessage();
    showMode(next);
  }, []);
  const act = useCallback((action: Action) => {
    setUndoing(false);
    const done = perform(action);
    if (done) {
      showMode(PLAY);
      setLooked(null);
    }
    return done;
  }, []);
  const actLate = useCallback((action: Action) => fresh.current && act(action), [act]);
  const isFresh = useCallback(() => fresh.current, []);
  const onUndo = useCallback(() => {
    showMode(PLAY);
    setLooked(null);
    setUndoing(true);
    undo();
  }, []);
  // While something is being put right, a pinch on a tile must never throw it.
  const throws = phase === 'turn' && mode.name === 'play';
  const onHand = useCallback((tile: Tile) => {
    if (throws) act({do: 'discard', tile});
    else setMode({name: 'fix', tile});
  }, [throws, act, setMode]);
  // The suggested tile is described anyway, so landing on it changes nothing.
  const onLook = useCallback((tile: Tile) => setLooked(tile === best ? null : tile), [best]);

  const claim = phase === 'claim' ? adviseClaim(table) : null;
  const start = undoing ? 'undo' : startKey(table, mode, help, advice, drawnKey, tiles, claim !== null && claim.verdict === 'take' && help !== 'check', use);
  // What others throw must not pull the focus away while the camera enters it.
  const moment = use === 'on' && mode.name === 'play'
    ? [phase, use, table.turns, table.declaring, undoing].join()
    : [phase, use, JSON.stringify(mode), phase === 'deal' ? '' : table.discards.length, table.turns, table.replacement, table.declaring, undoing].join();
  useStartFocus(start, moment, late, late === table);

  const onCamera = useCallback((on: boolean) => {
    setMode(PLAY);
    if (on) startCamera();
    else stopCamera();
  }, [setMode]);
  // Tiles that were read already need not be entered again.
  const read = phase === 'deal' && table.hand.concealed.length === 0 ? camera.view : null;
  const onByHand = () => {
    setMode({name: 'byHand'});
    if (read) follow(read.row.flatMap(({tile}): Action[] => (tile === null ? [] : [{do: 'add', tile}])));
  };
  const reading = use === 'on' && phase === 'deal' && mode.name === 'play';
  const canPick = phase === 'turn' || (!practice && phase !== 'over' && phase !== 'claim');
  return (
    <Screen name="table" data-phase={phase} data-drawn={late === table ? 'yes' : 'no'} onSwipe={clearMessage}>
      <div className={`tc-info${use === 'none' ? '' : ' tc-marked-info'}`} aria-live="polite">
        {use !== 'none' && <CameraMark on={use === 'on'} />}
        {message
          ? <Line tone="warn">{message}</Line>
          : reading ? <ReadingInfo camera={camera} table={table} />
            : use === 'off' && phase !== 'turn' && phase !== 'over' && phase !== 'claim' && mode.name === 'play' ? <CameraOff camera={camera} />
              : question(table, mode) ?? <Info table={table} mode={mode} help={help} advice={advice} focusTile={looked ?? best} note={note} practice={practice} />}
      </div>
      {reading ? <ReadingRow view={camera.view} table={table} /> : <HandRow
        tiles={tiles} melds={table.hand.melds} rules={house.rules} label="My hand" drawnKey={drawnKey}
        lifted={phase === 'turn' && help === 'full' && mode.name === 'play' ? best : null}
        {...(canPick ? {onPick: onHand, onLook} : {})} />}
      {reading ? <Reading camera={camera} table={table} />
        : <Middle table={late} mode={mode} help={help} practice={practice} looked={lateLooked} act={actLate} setMode={setMode} watching={use === 'on' && mode.name === 'play' ? camera : null} />}
      <Rail
        table={late} mode={mode} practice={practice} camera={use} act={act} setMode={setMode} onUndo={onUndo} onCamera={onCamera} onByHand={onByHand}
        isFresh={isFresh} />
    </Screen>
  );
}

/** After "Riichi" only a throw that stays ready will do, and without a card there is nothing to advise. */
function adviceNow(table: TableState): Advice {
  const advice = advise(table);
  if (table.house.rules === 'american' && table.card.length === 0) return {...advice, best: null, options: []};
  if (!table.declaring || !advice.best) return advice;
  const options = advice.options.filter(option => option.away === 0);
  const best = options.find(option => option.tile === advice.best!.tile) ?? options[0] ?? null;
  return {...advice, options, best, ...(best && best.tile !== advice.best.tile ? {reason: 'This throw leaves you ready', risk: best.risk} : {})};
}

/** What is asked while something is being chosen, where the usual lines do not say it. */
function question(table: TableState, mode: Mode): ReactNode {
  const {rules} = table.house;
  if (mode.name === 'theirKong') return <Line size="big">{mode.seat === null ? 'Who shows a kong?' : `${SEAT_NAMES[mode.seat]}’s kong: which tile?`}</Line>;
  if (mode.name === 'called' && mode.seat !== null) return <Line size="big">What did {SEAT_NAMES[mode.seat]} make of it?</Line>;
  if (mode.name === 'mend') {
    const {seat, tile} = table.discards[mode.at]!;
    return <><Line size="big">{SEAT_NAMES[seat]} threw {tileName(tile, rules)}?</Line><Line tone="quiet">Pick the right tile</Line></>;
  }
  if (table.phase === 'turn' && rules === 'american' && table.card.length === 0 && mode.name === 'play') {
    return <><Line size="big">Your card is empty</Line><Line tone="quiet">Add your hands under Settings</Line></>;
  }
  return null;
}

function CameraOff({camera}: {camera: CameraNow}) {
  if (camera.status === 'live') return null;
  const [title, help] = REASONS[camera.status];
  return <><Line size="big">{title}</Line><Line tone="quiet">{help}</Line></>;
}

type Act = (action: Action) => boolean;

/** Below the hand: the pad while tiles are entered, details on my turn, choices when something is offered. */
const Middle = memo(function Middle({table, mode, help, practice, looked, act, setMode, watching}: {
  table: TableState; mode: Mode; help: Help; practice: boolean; looked: Tile | null; act: Act; setMode: (mode: Mode) => void; watching: CameraNow | null;
}) {
  const {house, phase} = table;
  const playing = mode.name === 'play' || mode.name === 'byHand';
  const waiting = phase === 'wait' && playing;
  const showPad = !practice && !watching && ((phase === 'deal' && mode.name !== 'fix') || phase === 'dora' || mode.name === 'dora' || (mode.name === 'fix' && mode.tile !== null)
    || mode.name === 'mend' || (mode.name === 'theirKong' && mode.seat !== null) || waiting);
  const copies = unseen(table);
  const left = (tile: Tile) => (refusal(table, tile) ? 0 : isBonus(tile) ? 1 : copies[kindOf(tile)]!);
  const onPad = (tile: Tile) => {
    if (mode.name === 'fix' && mode.tile !== null) act({do: 'fix', from: mode.tile, to: tile});
    else if (mode.name === 'mend') act({do: 'mend', at: mode.at, tile});
    else if (mode.name === 'theirKong') act(theirKong(table, mode.seat!, tile));
    else if (phase === 'dora' || mode.name === 'dora') act({do: 'dora', tile});
    // A flower that was dealt; one that I draw later needs a replacement.
    else if (phase === 'deal' || (isBonus(tile) && dealtFlowers(table) && !(table.who === 0 && table.discards.length > 0))) act({do: 'add', tile});
    else act(table.who === 0 ? {do: 'draw', tile} : {do: 'seen', seat: table.who, tile});
  };
  return (
    <div className="tc-middle">
      {showPad && waiting && <SeatStrip table={table} />}
      {showPad && <TilePad house={house} left={left} onPick={onPad} />}
      {phase === 'turn' && playing && help === 'full' && !(house.rules === 'american' && table.card.length === 0) && <TurnDetails table={table} advice={adviceNow(table)} focusTile={looked} />}
      {phase === 'claim' && <ClaimView table={table} help={help} act={act} />}
      {(phase === 'wait' || phase === 'dora') && (practice || watching) && mode.name === 'play' && <Others table={table} />}
      {(phase === 'wait' || phase === 'dora') && watching && <Following view={watching.view} />}
      {phase === 'over' && <ResultView table={table} />}
      {mode.name === 'open' && (
        <Picker>
          {openClaims(table, mode.type).map((option, index) => (
            <Choice key={index} k={`pick-${index}`} className="tc-option" label={claimLabel(option, house)} onPick={() => act({do: 'claim', claim: option})}>
              {option.type === 'chow'
                ? <><Tiles tiles={[option.tile]} /><TextView as="span" textStyle={TextStyle.META2}>+</TextView><Tiles tiles={sortTiles(option.with)} /></>
                : <Tiles tiles={sortTiles([...option.with, option.tile])} />}
            </Choice>
          ))}
        </Picker>
      )}
      {mode.name === 'fix' && mode.tile === null && <FixPicker table={table} setMode={setMode} />}
      {mode.name === 'called' && <CalledPicker table={table} seat={mode.seat} act={act} setMode={setMode} />}
      {mode.name === 'theirKong' && mode.seat === null && (
        <Picks picks={([1, 2, 3] as const).map(seat => ({label: SEAT_NAMES[seat], run: () => setMode({name: 'theirKong', seat})}))} />
      )}
      {mode.name === 'riichi' && (
        <Picks picks={([1, 2, 3] as const).map(seat => ({
          label: `${SEAT_NAMES[seat]}${table.others[seat]!.riichi ? ' (undo)' : ''}`, run: () => act({do: 'otherRiichi', seat}),
        }))} />
      )}
    </div>
  );
});

const Rail = memo(function Rail({isFresh, ...props}: {
  table: TableState; mode: Mode; practice: boolean; camera: CameraUse; act: Act; setMode: (mode: Mode) => void; onUndo: () => void;
  onCamera: (on: boolean) => void; onByHand: () => void; isFresh: () => boolean;
}) {
  // Other buttons begin at the left again, however far the last ones were scrolled.
  const {mode, table, camera} = props;
  return (
    <div className="tc-rail">
      <ButtonRail key={[mode.name, table.phase, camera].join()}>
        {commandsFor(props).map(command => <Button key={command.key} title={command.title} alwaysShowText data-key={command.key} onClick={() => { if (isFresh()) command.run(); }} />)}
      </ButtonRail>
    </div>
  );
});
