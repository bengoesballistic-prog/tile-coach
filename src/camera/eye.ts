import type {Glance} from './types.ts';
import type {FromWorker, ToWorker} from './worker.ts';

/** The page's side of the reader. It hands over single pictures and never waits for anything, so the page stays quick. */

/** Why reading is over for good: this browser cannot do it, or the reader broke down and has to be started again. */
export type EyeEnd = 'unable' | 'crashed';

export interface EyeOptions {
  /** Address of the folder with the reader's files, ending in a slash. */
  base: string;
  /** `took`: milliseconds this reading needed, away from the page. */
  onGlance(glance: Glance, took: number): void;
  /** The reader's files did not load; it keeps trying. After any other problem the eye is closed. */
  onProblem(problem: 'loading' | EyeEnd): void;
}

export interface Eye {
  /** Call for every new picture of the video. Costs next to nothing while none is wanted. */
  see(video: HTMLVideoElement): void;
  close(): void;
}

/** Longest side of the pictures the page has to copy itself. */
const LONGEST = 1280;
/** So often in a row a way of taking pictures may fail before the next one is tried. */
const TRIES = 3;
/** Milliseconds after which a reading will not come any more. Even slow glasses need only a few seconds. */
const SILENCE = 30_000;

export function openEye({base, onGlance, onProblem}: EyeOptions): Eye {
  const worker = new Worker(new URL('./worker.ts', import.meta.url), {type: 'module'});
  /** The worker is ready for a picture taken at this time or later. */
  let wantedFrom = Infinity;
  let answerBy = Infinity;
  let way: 'frame' | 'bitmap' | 'pixels' = typeof VideoFrame === 'function' ? 'frame' : typeof createImageBitmap === 'function' ? 'bitmap' : 'pixels';
  let misses = 0;
  let closed = false;
  let canvas: HTMLCanvasElement | null = null;
  const tell = (message: ToWorker, transfer: Transferable[] = []) => worker.postMessage(message, transfer);

  function close() {
    closed = true;
    worker.terminate();
  }

  function end(why: EyeEnd) {
    if (closed) return;
    close();
    onProblem(why);
  }

  /** One picture at a time: the next one is wanted once the worker says so. */
  function send(picture: VideoFrame | ImageBitmap | ImageData, at: number) {
    tell({kind: 'picture', picture, at}, ['data' in picture ? picture.data.buffer : picture]);
    [misses, wantedFrom, answerBy] = [0, Infinity, at + SILENCE];
  }

  worker.addEventListener('message', ({data}: MessageEvent<FromWorker>) => {
    if (closed) return;
    if (data.kind === 'next') {
      [wantedFrom, answerBy] = [performance.now() + data.after, Infinity];
      if (data.pixels) way = 'pixels';
    } else if (data.kind === 'glance') {
      onGlance(data.glance, data.took);
    } else if (data.problem === 'unable') {
      end('unable');
    } else {
      onProblem(data.problem);
    }
  });
  worker.addEventListener('error', () => end('crashed'));
  tell({kind: 'open', base});

  /** For browsers whose workers cannot look into a picture. */
  function copy(video: HTMLVideoElement, at: number) {
    const smaller = Math.min(1, LONGEST / Math.max(video.videoWidth, video.videoHeight));
    canvas ??= document.createElement('canvas');
    const [width, height] = [Math.round(video.videoWidth * smaller), Math.round(video.videoHeight * smaller)];
    if (canvas.width !== width || canvas.height !== height) [canvas.width, canvas.height] = [width, height];
    const pen = canvas.getContext('2d', {willReadFrequently: true, alpha: false})!;
    pen.drawImage(video, 0, 0, width, height);
    send(pen.getImageData(0, 0, width, height), at);
  }

  /** The picture the video shows now, or null when this way does not work here. */
  function frameOf(video: HTMLVideoElement): VideoFrame | null {
    try {
      const frame = new VideoFrame(video, {timestamp: 0});
      if (frame.displayWidth === video.videoWidth && frame.displayHeight === video.videoHeight) return frame;
      frame.close(); // some browsers forget to turn it upright
    } catch {
      // No picture yet, or not from this kind of video.
    }
    return null;
  }

  /** The next way of taking pictures, or the end when there is none left. */
  function stepDown() {
    if (way === 'pixels') return end('unable');
    way = way === 'frame' && typeof createImageBitmap === 'function' ? 'bitmap' : 'pixels';
    [misses, wantedFrom] = [0, 0];
  }

  function take(video: HTMLVideoElement, at: number) {
    if (way === 'pixels') return copy(video, at);
    if (way === 'frame') {
      const picture = frameOf(video);
      if (picture) send(picture, at);
      else if (++misses >= TRIES) stepDown();
      return;
    }
    wantedFrom = Infinity;
    createImageBitmap(video).then(picture => closed ? picture.close() : send(picture, at)).catch(stepDown);
  }

  return {
    see(video) {
      const at = performance.now();
      if (at > answerBy) return end('crashed');
      if (closed || at < wantedFrom || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || video.videoWidth === 0) return;
      try {
        take(video, at);
      } catch {
        stepDown(); // some browsers have such pictures but do not let them leave the page
      }
    },
    close,
  };
}
