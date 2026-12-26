import {afterEach, beforeEach, describe, expect, test, vi} from 'vitest';
import {createCapture, type CaptureStatus} from '../src/camera/capture.ts';

/** A stand-in page and camera, so that every refusal and interruption can be played through. */
class Track extends EventTarget {
  stopped = false;
  stop() { this.stopped = true; }
}
const streamOf = (track: Track) => ({getTracks: () => [track]}) as unknown as MediaStream;
const refusal = (name: string) => Object.assign(new Error(name), {name});

let page: EventTarget & {hidden: boolean};
let view: EventTarget;
let log: CaptureStatus[];
const note = (status: CaptureStatus) => { log.push(status); };

beforeEach(() => {
  page = Object.assign(new EventTarget(), {hidden: false});
  view = new EventTarget();
  vi.stubGlobal('document', page);
  vi.stubGlobal('window', view);
  log = [];
});
afterEach(() => vi.unstubAllGlobals());

const hide = () => { page.hidden = true; page.dispatchEvent(new Event('visibilitychange')); };

describe('the camera', () => {
  test('asks for the large upright picture and goes live', async () => {
    const ask = vi.fn(async () => streamOf(new Track()));
    await createCapture(note, ask).start();
    expect(log).toEqual(['requesting', 'live']);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(ask.mock.calls[0])).not.toContain('exact');
  });

  test.each([
    ['NotFoundError', 'unavailable'], ['NotAllowedError', 'denied'], ['NotReadableError', 'busy'], ['AbortError', 'failed'],
  ])('%s is shown as %s, and nothing asks again by itself', async (name, status) => {
    const ask = vi.fn(async () => { throw refusal(name); });
    const camera = createCapture(note, ask);
    await camera.start();
    hide();
    page.hidden = false;
    page.dispatchEvent(new Event('visibilitychange'));
    expect(log).toEqual(['requesting', status]);
    expect(ask).toHaveBeenCalledTimes(1);
  });

  test('a page without any camera interface is unavailable', async () => {
    await createCapture(note, undefined).start();
    // Node has no camera, so the default is missing too.
    expect(log).toEqual(['unavailable']);
  });

  test('settles for any picture when the wish cannot be met', async () => {
    const ask = vi.fn().mockRejectedValueOnce(refusal('OverconstrainedError')).mockResolvedValueOnce(streamOf(new Track()));
    await createCapture(note, ask).start();
    expect(ask.mock.calls[1]).toEqual([{video: true}]);
    expect(log.at(-1)).toBe('live');
  });

  test('hiding the page lets go of the camera, and showing it does not start it again', async () => {
    const track = new Track();
    const ask = vi.fn(async () => streamOf(track));
    await createCapture(note, ask).start();
    hide();
    expect(track.stopped).toBe(true);
    page.hidden = false;
    page.dispatchEvent(new Event('visibilitychange'));
    expect(log).toEqual(['requesting', 'live', 'idle']);
    expect(ask).toHaveBeenCalledTimes(1);
  });

  test('leaving while the prompt is open releases the stream that arrives late', async () => {
    const track = new Track();
    let agree: (stream: MediaStream) => void = () => undefined;
    const camera = createCapture(note, () => new Promise(resolve => { agree = resolve; }));
    const started = camera.start();
    camera.stop();
    agree(streamOf(track));
    await started;
    expect(track.stopped).toBe(true);
    expect(log).toEqual(['requesting', 'idle']);
  });

  test('started twice it asks once, and after a stop only the newest answer counts', async () => {
    const tracks = [new Track(), new Track()];
    const answers: ((stream: MediaStream) => void)[] = [];
    const ask = vi.fn(() => new Promise<MediaStream>(resolve => { answers.push(resolve); }));
    const camera = createCapture(note, ask);
    void camera.start();
    void camera.start();
    expect(ask).toHaveBeenCalledTimes(1);
    camera.stop();
    const second = camera.start();
    answers[0]!(streamOf(tracks[0]!));
    answers[1]!(streamOf(tracks[1]!));
    await second;
    expect(tracks.map(track => track.stopped)).toEqual([true, false]);
    expect(log).toEqual(['requesting', 'idle', 'requesting', 'live']);
  });

  test('a track that ends by itself returns to idle', async () => {
    const track = new Track();
    await createCapture(note, async () => streamOf(track)).start();
    track.dispatchEvent(new Event('ended'));
    expect(log).toEqual(['requesting', 'live', 'idle']);
  });

  test('dispose stops everything and listens no longer', async () => {
    const track = new Track();
    const camera = createCapture(note, async () => streamOf(track));
    await camera.start();
    camera.dispose();
    expect(track.stopped).toBe(true);
    const before = log.length;
    hide();
    expect(log.length).toBe(before);
  });
});
