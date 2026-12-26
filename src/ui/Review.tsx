import {Button, ButtonRail} from '@wearables-ui-toolkit/mrbd';
import {useMemo, useState} from 'react';
import {advise} from '../engine/coach.ts';
import {worstDiscards} from '../engine/review.ts';
import {sortTiles, tileName} from '../engine/tiles.ts';
import {back} from './nav.ts';
import {HandRow, Line, Screen, useStartFocus} from './parts.tsx';
import {startHand, useData} from './store.ts';
import {TileFace} from './TileFace.tsx';

/** After a practice hand: my three costliest discards. */
export function Review() {
  const {practice} = useData();
  const lessons = useMemo(() => worstDiscards(practice?.decisions ?? [], 3), [practice]);
  const [at, setAt] = useState(0);
  useStartFocus(lessons.length > 1 ? 'review-next' : 'review-again', 'review');
  const lesson = lessons[at];
  const nextTitle = at + 1 < lessons.length ? 'Next one' : 'First one';
  const again = () => {
    startHand();
    back();
  };
  return (
    <Screen name="review" title={lesson ? `Discard to review ${at + 1} of ${lessons.length}` : 'Nothing to fix'}>
      {lesson ? (
        <div className="tc-lesson">
          <HandRow
            tiles={sortTiles(lesson.table.hand.concealed).map((tile, index) => ({tile, key: String(index)}))}
            melds={lesson.table.hand.melds} rules={lesson.table.house.rules} lifted={lesson.better} marked={lesson.thrown} label="My hand then" />
          <div className="tc-versus">
            <span><Line tone="warn">You threw</Line><TileFace tile={lesson.thrown} /><Line size="small">{tileName(lesson.thrown, lesson.table.house.rules)}</Line></span>
            <span><Line tone="gold">Better</Line><TileFace tile={lesson.better} /><Line size="small">{tileName(lesson.better, lesson.table.house.rules)}</Line></span>
          </div>
          <Line>{lesson.why}</Line>
          <Line tone="quiet" size="small">Turn {lesson.turn} · {advise(lesson.table).reason}</Line>
        </div>
      ) : <div className="tc-lesson"><Line tone="quiet">Every discard was as good as the coach’s.</Line></div>}
      <div className="tc-rail">
        <ButtonRail>
          <Button title={nextTitle} alwaysShowText disabled={lessons.length < 2} data-key="review-next" onClick={() => setAt((at + 1) % lessons.length)} />
          <Button title="New practice hand" alwaysShowText data-key="review-again" onClick={again} />
        </ButtonRail>
      </div>
    </Screen>
  );
}
