import {createReader, type Peek, type Reader} from './reader.ts';
import type {Glance, Sighting} from './types.ts';

/**
 * Reads pictures away from the page, and decides which are worth it. A reading costs battery and warms the glasses, so it
 * happens only when there is something new to see, and on fast glasses never more than half of the time.
 */

export type ToWorker =
  | {kind: 'open'; base: string}
  | {kind: 'picture'; picture: VideoFrame | ImageBitmap | ImageData; at: number};

export type FromWorker =
  /** Ready for a picture taken `after` milliseconds from now or later. `pixels`: only plain pixels can be read here. */
  | {kind: 'next'; after: number; pixels: boolean}
  | {kind: 'glance'; glance: Glance; took: number}
  /** The files did not load yet, or nothing can be read here at all. */
  | {kind: 'problem'; problem: 'loading' | 'unable'};

// --- which pictures to read --------------------------------------------------------------------------------------------

/** Between the starts of two readings: usually, and once the same tiles have been seen for a while. */
const EVERY = 500;
const EVERY_WHEN_QUIET = 1000;
/** Reading rests as long as it works, but not when that would make the readings come further apart than this. */
const SLOWEST = 1500;
const QUIET_AFTER = 12_000;
/** A still view is read again after this long all the same: a tile changed in my row may look alike from afar. */
const STILL_FOR = 2000;
/** After this long without a reading a smeared picture is better than none, if only to say that it is smeared. */
const PATIENCE = 1500;
/** Until the next look after a picture that was not worth reading. */
const SMEARED_AGAIN = 90;
const STILL_AGAIN = 250;
/** Smeared: well below the sharpest of the last pictures, or hopeless by any measure. */
const SHARE_OF_BEST = 0.45;
const HOPELESS = 0.15;
const BEST_FADES = 0.97;

export interface Pace {
  /** Is this picture worth reading? */
  worth(peek: Peek, at: number): boolean;
  /** Call after every reading. */
  done(glance: Glance, took: number): void;
  /** Milliseconds until the next picture is wanted. */
  readonly rest: number;
}

/** Cells may differ by this much without anything having happened. */
const MARGIN = 12;
const CELLS = 2;

/**
 * Has something moved or appeared? The head is never quite still, so a cell counts only when it is brighter or darker than all
 * its neighbours were. The camera evens out the light by itself; that is taken off first.
 */
export function changed(before: Peek, now: Peek): boolean {
  const {small: old, across} = before;
  if (now.across !== across || now.small.length !== old.length || old.length === 0) return true;
  const gain = before.light / Math.max(now.light, 0.01);
  if (gain > 2 || gain < 0.5) return true;
  let cells = 0;
  for (let at = across + 1; at < old.length - across - 1; at++) {
    if (at % across === 0 || at % across === across - 1) continue;
    const value = now.small[at]! * gain;
    if (Math.abs(value - old[at]!) <= MARGIN) continue;
    let [low, high] = [255, 0];
    for (const line of [at - across, at, at + across]) for (let cell = line - 1; cell <= line + 1; cell++) {
      low = Math.min(low, old[cell]!);
      high = Math.max(high, old[cell]!);
    }
    if ((value > high + MARGIN || value < low - MARGIN) && ++cells >= CELLS) return true;
  }
  return false;
}

const answerOf = ({odds}: Sighting) => odds.indexOf(Math.max(...odds));

export function newPace(): Pace {
  let last: Peek | null = null;
  let looked: Peek | null = null;
  let [readAt, best, tiles, tilesSince, rest] = [-Infinity, 0, '', 0, 0];
  return {
    worth(peek, at) {
      best = Math.max(peek.sharp, best * BEST_FADES);
      looked = peek;
      const waited = at - readAt;
      if (waited < PATIENCE && peek.sharp < Math.max(HOPELESS, best * SHARE_OF_BEST)) {
        rest = SMEARED_AGAIN;
        return false;
      }
      if (waited < STILL_FOR && last && !changed(last, peek)) {
        rest = STILL_AGAIN;
        return false;
      }
      return true;
    },
    done(glance, took) {
      last = looked;
      readAt = glance.at;
      const seen = glance.sightings.map(answerOf).sort((a, b) => a - b).join(' ');
      if (seen !== tiles) [tiles, tilesSince] = [seen, glance.at];
      const every = glance.at - tilesSince > QUIET_AFTER ? EVERY_WHEN_QUIET : EVERY;
      rest = Math.max(every - took, Math.min(took, SLOWEST - took), SMEARED_AGAIN);
    },
    get rest() { return rest; },
  };
}

// --- the worker ----------------------------------------------------------------------------------------------------------

/** The page's side of the line; the DOM's types know workers only from outside. */
interface Line {
  postMessage(message: FromWorker, transfer?: Transferable[]): void;
  addEventListener(kind: 'message', listener: (event: MessageEvent<ToWorker>) => void): void;
}

const RETRY = 4000;
/** After so many failures in a row the page is asked for plain pixels, and after twice as many it is over. */
const TRIES = 2;
/** Phones may hand over far larger pictures than needed; those are made smaller first. */
const LONGEST = 2560;

/** A module of a few bytes that only engines with relaxed SIMD accept: one multiplication and addition in one step. */
const PROBE = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 19, 1, 17, 0, 65, 0, 253, 15, 65, 0, 253, 15, 65, 0, 253, 15, 253, 133, 2, 11]);
export const kernelFile = () => WebAssembly.validate(PROBE) ? 'reader-relaxed.wasm' : 'reader.wasm';

function attend(page: Line): void {
  let reader: Reader | null = null;
  let pen: OffscreenCanvasRenderingContext2D | null = null;
  let pixels = typeof OffscreenCanvas === 'undefined';
  let failed = 0;
  const pace = newPace();
  const next = (after: number) => page.postMessage({kind: 'next', after, pixels});
  const tell = (problem: 'loading' | 'unable') => page.postMessage({kind: 'problem', problem});

  async function get(address: string): Promise<ArrayBuffer> {
    const answer = await fetch(address);
    if (!answer.ok) throw new Error(`${address}: ${answer.status}`);
    return answer.arrayBuffer();
  }

  async function open(base: string): Promise<void> {
    if (typeof WebAssembly === 'undefined') return tell('unable');
    let files: ArrayBuffer[];
    try {
      files = await Promise.all([kernelFile(), 'finder.tcn', 'namer.tcn'].map(name => get(new URL(name, base).href)));
    } catch {
      tell('loading');
      setTimeout(() => void open(base), RETRY);
      return;
    }
    try {
      reader = await createReader({wasm: files[0]!, finder: files[1]!, namer: files[2]!});
      next(0);
    } catch (error) {
      console.error(error);
      tell('unable');
    }
  }

  /**
   * Straight into the reader's memory where the browser can do that. Drawing on a canvas takes four times as long, and
   * Chromium leaves the memory of every picture lying around for minutes.
   */
  async function copy(frame: VideoFrame, eyes: Reader): Promise<boolean> {
    const {visibleRect, displayWidth, displayHeight} = frame;
    // The camera may have seen more pixels than the video shows. That only helps, unless they are turned or stretched.
    const {width = 0, height = 0} = visibleRect ?? {};
    if (Math.abs(width * displayHeight / (height * displayWidth) - 1) > 0.02 || Math.max(width, height) > LONGEST) return false;
    const wish = {format: 'RGBA'} as VideoFrameCopyToOptions; // older browsers ignore it and offer their own format
    try {
      if (frame.allocationSize(wish) !== width * height * 4) return false;
      await frame.copyTo(eyes.room(width, height), wish);
      return true;
    } catch {
      return false;
    }
  }

  function draw(picture: VideoFrame | ImageBitmap, eyes: Reader): void {
    const [w, h] = 'displayWidth' in picture ? [picture.displayWidth, picture.displayHeight] : [picture.width, picture.height];
    const smaller = Math.min(1, LONGEST / Math.max(w, h));
    const [width, height] = [Math.round(w * smaller), Math.round(h * smaller)];
    pen ??= new OffscreenCanvas(width, height).getContext('2d', {willReadFrequently: true, alpha: false});
    if (!pen) throw new Error('no canvas');
    if (pen.canvas.width !== width || pen.canvas.height !== height) [pen.canvas.width, pen.canvas.height] = [width, height];
    pen.drawImage(picture, 0, 0, width, height);
    eyes.room(width, height).set(pen.getImageData(0, 0, width, height).data);
  }

  async function read(picture: VideoFrame | ImageBitmap | ImageData, at: number, eyes: Reader): Promise<void> {
    const from = performance.now();
    if ('data' in picture) eyes.room(picture.width, picture.height).set(picture.data);
    else {
      try {
        if (!('copyTo' in picture && await copy(picture, eyes))) draw(picture, eyes);
      } finally {
        picture.close();
      }
    }
    if (!pace.worth(eyes.peek(), at)) return;
    const glance = eyes.readRoom(at);
    const took = performance.now() - from;
    pace.done(glance, took);
    page.postMessage({kind: 'glance', glance, took});
  }

  page.addEventListener('message', ({data}) => {
    if (data.kind === 'open') return void open(data.base);
    if (!reader) return;
    read(data.picture, data.at, reader).then(() => {
      failed = 0;
      next(pace.rest);
    }, error => {
      console.error(error);
      failed += 1;
      if (failed >= TRIES * 2) return tell('unable');
      pixels ||= failed >= TRIES;
      next(EVERY);
    });
  });
}

// Tests import this file in Node, where there is no page to attend to.
const scope: object = globalThis;
const isWorker = (from: object): from is Line => 'WorkerGlobalScope' in from;
if (isWorker(scope)) attend(scope);
