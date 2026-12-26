/** Owns the camera: one stream at a time, started only by the wearer, let go of whenever it is not in use. */

export type CaptureStatus =
  | 'idle'
  | 'requesting'
  | 'live'
  /** Not available to this page, and no prompt was shown. */
  | 'unavailable'
  /** Access was not granted. */
  | 'denied'
  /** Another capture or a call holds the camera. */
  | 'busy'
  | 'failed';

const FAILURE: Partial<Record<string, CaptureStatus>> = {
  NotFoundError: 'unavailable',
  NotAllowedError: 'denied',
  NotReadableError: 'busy',
};

/** The glasses offer 480 x 640 and 720 x 1280 upright; small tiles need the larger one. Phones use the back camera. */
const WISHES: MediaStreamConstraints = {
  video: {width: {ideal: 720}, height: {ideal: 1280}, frameRate: {ideal: 15}, facingMode: {ideal: 'environment'}},
};

type Ask = (wishes: MediaStreamConstraints) => Promise<MediaStream>;

export interface Capture {
  start: () => Promise<void>;
  stop: () => void;
  dispose: () => void;
}

export function createCapture(
  onChange: (status: CaptureStatus, stream: MediaStream | null) => void,
  // Tests hand in a stand-in that agrees or refuses on cue.
  ask: Ask | undefined = navigator.mediaDevices?.getUserMedia?.bind(navigator.mediaDevices),
): Capture {
  let stream: MediaStream | null = null;
  let pending = false;
  let request = 0;
  const release = (old: MediaStream) => old.getTracks().forEach(track => track.stop());

  function stop(status: CaptureStatus = 'idle') {
    request += 1; // a request still open lets go of its own stream when it settles
    pending = false;
    if (stream) release(stream);
    stream = null;
    onChange(status, null);
  }

  async function open(): Promise<MediaStream> {
    try {
      return await ask!(WISHES);
    } catch (error) {
      if (error instanceof Error && error.name === 'OverconstrainedError') return ask!({video: true});
      throw error;
    }
  }

  async function start(): Promise<void> {
    if (stream || pending || document.hidden) return;
    if (!ask) return stop('unavailable');
    const id = ++request;
    pending = true;
    onChange('requesting', null);
    try {
      const next = await open();
      if (id !== request) return release(next);
      pending = false;
      if (document.hidden) {
        release(next);
        return stop();
      }
      stream = next;
      // Access can be taken away at any moment.
      for (const track of next.getTracks()) track.addEventListener('ended', () => { if (stream === next) stop(); });
      onChange('live', next);
    } catch (error) {
      if (id === request) stop(FAILURE[error instanceof Error ? error.name : ''] ?? 'failed');
    }
  }

  // Leaving stops a live or pending camera but keeps a refusal on screen.
  const leave = () => { if (stream || pending) stop(); };
  const onVisibility = () => { if (document.hidden) leave(); };
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('pagehide', leave);
  return {
    start,
    stop: () => stop(),
    dispose() {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', leave);
      stop();
    },
  };
}
