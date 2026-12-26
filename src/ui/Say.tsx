import {Button, ButtonRail, InputTextView, TextStyle, TextView} from '@wearables-ui-toolkit/mrbd';
import {useMemo, useState} from 'react';
import {parseSpeech, type SpokenEvent} from '../engine/dictation.ts';
import {back} from './nav.ts';
import {Line, Screen, useStartFocus} from './parts.tsx';
import {applySpoken} from './spoken.ts';
import {tableNow, useData} from './store.ts';
import {TileFace} from './TileFace.tsx';

const EXAMPLES = {
  deal: 'three four five bamboo, red dragon pair',
  play: 'right five dots, across north, I draw two bamboo',
};
const VERBS: Record<SpokenEvent['action'], string> = {
  draw: 'draw', discard: 'throw', seen: 'throws', pung: 'pung', kong: 'kong', quint: 'quint', chow: 'chow', pass: 'pass', undo: 'undo',
};
const NAMES = ['I', 'Right', 'Across', 'Left'];

export function Say() {
  const data = useData();
  const table = tableNow(data);
  const {rules, seat} = table?.house ?? data.settings;
  const dealing = table?.phase === 'deal' || table?.phase === 'dora';
  const [text, setText] = useState('');
  const spoken = useMemo(() => parseSpeech(text, rules, dealing ? {dealing} : {seat}), [text, rules, dealing, seat]);
  useStartFocus('say-field', 'say');
  const ready = spoken.tiles.length > 0 || spoken.events.length > 0;
  const count = spoken.tiles.length;
  const sendTitle = dealing && count ? `Add ${count} tiles` : 'Enter';
  const send = () => {
    if (!ready) return;
    applySpoken(spoken);
    back(table?.phase === 'deal' && tableNow()?.phase === 'deal');
  };
  return (
    <Screen name="say" title="Say or write tiles">
      <div className="tc-body">
        <InputTextView
          text={text} hint="Pinch, then speak" onTextChange={setText} onSend={send} showActionButton={false}
          inputProps={{'aria-label': 'Tiles', ...{'data-key': 'say-field'}}} />
        {text === ''
          ? <Line tone="quiet">Like “{dealing ? EXAMPLES.deal : EXAMPLES.play}”</Line>
          : (
            <>
              {(dealing || spoken.events.length === 0)
                ? <div className="tc-heard">{spoken.tiles.map((tile, index) => <TileFace key={index} tile={tile} />)}</div>
                : [...(spoken.first ? [{action: 'next' as const, who: 0 as const, tiles: spoken.first}] : []), ...spoken.events].map((event, index) => (
                  <div key={index} className="tc-heard">
                    <TextView as="span" textStyle={TextStyle.LABEL}>{event.action === 'next' ? 'Next' : `${NAMES[event.who]} ${VERBS[event.action]}`}</TextView>
                    {event.tiles.map((tile, at) => <TileFace key={at} tile={tile} />)}
                  </div>
                ))}
              {spoken.unknown.length > 0 && <Line tone="warn">Not understood: {spoken.unknown.join(', ')}</Line>}
            </>
          )}
      </div>
      <div className="tc-rail">
        <ButtonRail>
          <Button title={sendTitle} alwaysShowText disabled={!ready} data-key="say-add" onClick={send} />
          <Button title="Clear" alwaysShowText disabled={text === ''} data-key="say-clear" onClick={() => setText('')} />
        </ButtonRail>
      </div>
    </Screen>
  );
}
