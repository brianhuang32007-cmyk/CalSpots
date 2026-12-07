// The one place Groups pages touch the realtime client (client/src/lib/realtime.js).
import { subscribe } from '../../lib/realtime.js';

/** subscribe(event, fn) → unsubscribe. */
export function subscribeLive(event, fn) {
  const off = subscribe(event, fn);
  return typeof off === 'function' ? off : () => {};
}
