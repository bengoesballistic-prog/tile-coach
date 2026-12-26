import {Button, ButtonRail, InputTextView, ScrollView, TextStyle, TextView} from '@wearables-ui-toolkit/mrbd';
import {useState, type KeyboardEvent} from 'react';
import {formatLine, parseLine, tidyLine, usesSuit, type CardLine} from '../engine/american.ts';
import {back, open} from './nav.ts';
import {Choice, Line, Screen, useStartFocus} from './parts.tsx';
import {changeCard, SAMPLE_LINES, useData} from './store.ts';

/** The wearer's own American card. Nothing here comes from a printed card. */

/** A new card comes out each spring. */
export function cardIsOld(year: number, today = new Date()): boolean {
  return today >= new Date(year + 1, 3, 1);
}

const arrows = (turn: (step: 1 | -1) => void) => (event: KeyboardEvent<HTMLElement>) => {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  turn(event.key === 'ArrowRight' ? 1 : -1);
};

export function CardList() {
  const {card} = useData();
  useStartFocus('add-line', 'card');
  const year = (step: 1 | -1) => changeCard(own => ({...own, year: own.year + step}));
  return (
    <Screen name="card" title="My card">
      <ScrollView className="tc-list" ariaLabel="My hands" tabIndex={0}>
        <div className="tc-list-inset">
        <Choice k="card-year" className="tc-row" label={`Card year ${card.year}. Swipe to change`} onPick={() => year(1)} onKeyDown={arrows(year)}>
          <TextView as="span" textStyle={TextStyle.LABEL} className="tc-row-name">Year</TextView>
          <TextView as="span" textStyle={TextStyle.LABEL_EMPHASIZED} className="tc-row-value">‹ {card.year} ›</TextView>
        </Choice>
        {cardIsOld(card.year) && card.lines.length > 0 && <Line tone="warn" size="small">A newer card may be out: check your hands</Line>}
        {card.lines.length === 0 && <Line tone="quiet" size="small">Type the hands from your own card. Until then, practice uses made-up hands.</Line>}
        {card.lines.map(line => (
          <Choice key={line.id} k={`line-${line.id}`} className="tc-row" label={`${line.text}, ${line.value} points. Pinch to edit`} onPick={() => open({name: 'line', id: line.id})}>
            <TextView as="span" textStyle={TextStyle.META2_EMPHASIZED}>{line.text}</TextView>
            <TextView as="span" textStyle={TextStyle.META2} className="tc-row-value">{line.concealed ? 'C ' : ''}{line.value}</TextView>
          </Choice>
        ))}
        </div>
      </ScrollView>
      <div className="tc-rail">
        <ButtonRail>
          <Button title="Add a hand" alwaysShowText data-key="add-line" onClick={() => open({name: 'line', id: null})} />
          <Button title="Use made-up hands" alwaysShowText disabled={card.lines.length > 0} data-key="samples" onClick={() => changeCard(own => ({...own, lines: SAMPLE_LINES}))} />
        </ButtonRail>
      </div>
    </Screen>
  );
}

const COLOUR_NAMES = ['blue', 'red', 'green'];
const COLOURS = ['var(--tc-blue)', 'var(--tc-red)', 'var(--tc-green)'];

export function LineEditor({id}: {id: string | null}) {
  const {card} = useData();
  const saved = card.lines.find(line => line.id === id);
  const [text, setText] = useState(saved?.text ?? '');
  const [value, setValue] = useState(saved?.value ?? 25);
  const [slide, setSlide] = useState(saved?.slide ?? false);
  const [concealed, setConcealed] = useState(saved?.concealed ?? false);
  useStartFocus('line-field', 'line');
  const parsed = parseLine(text);
  const recolour = (at: number) => {
    const groups = parsed.groups.map((group, index) => (index === at ? {...group, colour: (group.colour + 1) % 3} : group));
    setText(formatLine(groups));
  };
  const remove = () => {
    changeCard(own => ({...own, lines: own.lines.filter(line => line.id !== id)}));
    back();
  };
  const store = () => {
    const line: CardLine = {id: saved?.id ?? `h${Date.now()}`, text: tidyLine(text), slide, concealed, value};
    changeCard(own => ({...own, lines: saved ? own.lines.map(old => (old.id === saved.id ? line : old)) : [...own.lines, line]}));
    back();
  };
  return (
    <Screen name="line">
      <div className="tc-body">
        <InputTextView
          text={text} hint="FF 111 4444 77 DDD" onTextChange={setText}
          inputProps={{'aria-label': 'One hand from your card', ...{'data-key': 'line-field'}}} />
        <Line size="small" tone={parsed.error ? (text ? 'warn' : 'quiet') : 'good'}>
          {parsed.error ? (text ? parsed.error : 'F flower, D dragon, N E W S winds, 0 soap') : 'Pinch a group to match its color on your card'}
        </Line>
        <div className="tc-groups">
          {parsed.groups.map((group, index) => (
            <Choice
              key={index} k={`group-${index}`} className="tc-group"
              label={`${group.size} times ${group.symbol}${usesSuit(group) ? `, ${COLOUR_NAMES[group.colour]}` : ''}`}
              onPick={() => { if (usesSuit(group)) recolour(index); }}>
              <TextView as="span" textStyle={TextStyle.LABEL_EMPHASIZED} {...(usesSuit(group) ? {style: {color: COLOURS[group.colour]}} : {})}>
                {group.symbol.repeat(group.size)}{usesSuit(group) ? ` ${'abc'[group.colour]}` : ''}
              </TextView>
            </Choice>
          ))}
        </div>
        <Choice k="line-value" className="tc-row" label={`Value ${value}. Swipe to change`} onPick={() => setValue(value + 5)} onKeyDown={arrows(step => setValue(Math.max(5, value + step * 5)))}>
          <TextView as="span" textStyle={TextStyle.META1} className="tc-row-name">Value</TextView>
          <TextView as="span" textStyle={TextStyle.META1_EMPHASIZED} className="tc-row-value">‹ {value} ›</TextView>
        </Choice>
        <Choice k="line-slide" className="tc-row" label={`Numbers: ${slide ? 'any, moving together' : 'exactly these'}`} onPick={() => setSlide(!slide)} onKeyDown={arrows(() => setSlide(!slide))}>
          <TextView as="span" textStyle={TextStyle.META1} className="tc-row-name">Numbers</TextView>
          <TextView as="span" textStyle={TextStyle.META1_EMPHASIZED} className="tc-row-value">‹ {slide ? 'Any, moving together' : 'Exactly these'} ›</TextView>
        </Choice>
        <Choice k="line-concealed" className="tc-row" label={concealed ? 'Concealed' : 'May be exposed'} onPick={() => setConcealed(!concealed)} onKeyDown={arrows(() => setConcealed(!concealed))}>
          <TextView as="span" textStyle={TextStyle.META1} className="tc-row-name">Type</TextView>
          <TextView as="span" textStyle={TextStyle.META1_EMPHASIZED} className="tc-row-value">‹ {concealed ? 'C: concealed' : 'X: exposed'} ›</TextView>
        </Choice>
      </div>
      <div className="tc-rail">
        <ButtonRail>
          <Button title="Save" alwaysShowText disabled={parsed.error !== undefined} data-key="line-save" onClick={store} />
          <Button title="Delete" alwaysShowText disabled={!saved} data-key="line-delete" onClick={remove} />
        </ButtonRail>
      </div>
    </Screen>
  );
}
