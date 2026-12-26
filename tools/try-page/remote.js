// Only for the test page, never part of the app on the glasses.
// Lets the page around the app press the four directions, pinch and Back.
{
  // On claude.ai only the page itself may ask for the camera, not a frame inside it.
  let outer = null;
  try {
    outer = parent.navigator.mediaDevices;
  } catch {
    // The page around comes from another place: then the frame asks for itself.
  }
  if (outer && navigator.mediaDevices) {
    navigator.mediaDevices.getUserMedia = wishes => outer.getUserMedia(wishes)
      .catch(error => { throw new DOMException(error.message, error.name); });
  }

  const canGoBack = () => (history.state?.tileCoach?.depth ?? 0) > 0;
  const tell = () => {
    const typing = document.activeElement?.matches('input, textarea') ?? false;
    parent.postMessage({tileCoach: 'state', typing, canGoBack: canGoBack()}, '*');
  };
  const goBack = () => { if (canGoBack()) history.back(); };

  addEventListener('message', event => {
    if (event.source !== parent || event.data?.tileCoach !== 'press') return;
    const {key} = event.data;
    if (key === 'Back') return goBack();
    // Some viewers only allow focus after the first touch: that press lights up the first control.
    if (!document.activeElement?.dataset.key) {
      document.querySelector('[data-key]')?.focus();
      if (key !== 'Enter') return setTimeout(tell, 60);
    }
    const send = type => (document.activeElement ?? document.body)
      .dispatchEvent(new KeyboardEvent(type, {key, code: key, bubbles: true, cancelable: true}));
    send('keydown');
    send('keyup');
    setTimeout(tell, 60);
  });
  addEventListener('keydown', event => { if (event.key === 'Escape') goBack(); });
  addEventListener('focusin', tell);
  addEventListener('popstate', () => setTimeout(tell, 60));
  addEventListener('load', () => setTimeout(tell, 300));
  // The page shows the camera's picture behind the app, where the wearer would see the world.
  addEventListener('tile-coach-camera', event => {
    const world = parent.document.getElementById('world');
    if (!world) return;
    world.srcObject = event.detail;
    world.hidden = !event.detail;
    if (event.detail) world.play().catch(() => undefined);
  });
}
