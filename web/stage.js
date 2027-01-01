// The picture of the demo: the bridge's wallet, whoever wants the coins, and the
// bag between them. CSS moves the parts.
import { stage } from './art.js';

const STATES = ['waiting', 'crossed', 'held', 'back'];

/** Returns `show(state, cargo, who)`. `who` is thief or customer. No state hides the bag. */
export function theStage(place) {
  place.innerHTML = stage;
  const load = place.querySelector('.load');
  return (state, cargo, who) => {
    if (cargo !== undefined) load.querySelector('text').textContent = cargo;
    if (who) place.classList.toggle('customer', who === 'customer');
    load.classList.toggle('moves', Boolean(state));
    place.classList.remove(...STATES);
    load.getBoundingClientRect(); // applies the start position before it moves
    if (state) place.classList.add(state);
  };
}
