import type {KeyboardEvent} from 'react';

/**
 * Where a swipe goes. The controls of a screen form rows: up and down change the row, left and right
 * walk along it. Every control is in exactly one row, so every control can be reached, also where the
 * browser does not move focus by itself or where parts of a full screen overlap.
 */

/** Always one row, whatever the shapes of the controls in it. */
const ROWS = '.tc-rail, .tc-foot, .tc-hand, .tc-strip, .tc-pad-row';
/** Lists that may be longer than the display. */
const LISTS = '.tc-picker, .tc-list, .tc-rows';

const usable = (element: HTMLElement) =>
  element.getClientRects().length > 0 && !element.hasAttribute('disabled') && element.getAttribute('aria-disabled') !== 'true';

function rowsOf(screen: HTMLElement, from: HTMLElement): HTMLElement[][] {
  const rows: HTMLElement[][] = [];
  let last: {part: Element | null; box: DOMRect} | null = null;
  for (const element of screen.querySelectorAll<HTMLElement>('[data-key]')) {
    if (element !== from && !usable(element)) continue;
    const part = element.closest(ROWS);
    const box = element.getBoundingClientRect();
    const middle = box.top + box.height / 2;
    const sameRow = last !== null && last.part === part && (part !== null || (middle > last.box.top && middle < last.box.bottom));
    if (sameRow) rows[rows.length - 1]!.push(element);
    else rows.push([element]);
    last = {part, box};
  }
  return rows;
}

const centre = (element: HTMLElement) => {
  const {left, width} = element.getBoundingClientRect();
  return left + width / 2;
};

/** Coming from above or below: the chosen seat, the first button, or else what is nearest. */
function entrance(row: HTMLElement[], from: HTMLElement): HTMLElement {
  const chosen = row.find(element => element.getAttribute('aria-pressed') === 'true');
  if (chosen) return chosen;
  if (row[0]!.closest('.tc-rail, .tc-foot')) return row[0]!;
  const x = centre(from);
  return row.reduce((a, b) => (Math.abs(centre(b) - x) < Math.abs(centre(a) - x) ? b : a));
}

export function moveFocus(event: KeyboardEvent<HTMLElement>): void {
  if (event.defaultPrevented || !event.key.startsWith('Arrow')) return;
  const from = (event.target as HTMLElement).closest<HTMLElement>('[data-key]');
  if (!from) return;
  const across = event.key === 'ArrowLeft' || event.key === 'ArrowRight';
  // In a text field, left and right move the cursor.
  if (across && from.matches('input, textarea')) return;
  event.preventDefault();
  const rows = rowsOf(event.currentTarget, from);
  const at = rows.findIndex(row => row.includes(from));
  const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : -1;
  // A list of choices reads on in its next line.
  const row = from.closest('.tc-picker') ? [...from.closest('.tc-picker')!.querySelectorAll<HTMLElement>('[data-key]')] : rows[at]!;
  const to = across ? row[row.indexOf(from) + step] : rows[at + step] && entrance(rows[at + step]!, from);
  if (!to) return;
  to.focus({preventScroll: true});
  if (to.closest(LISTS)) to.scrollIntoView({block: 'nearest'});
}
