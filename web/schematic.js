// One line: where the money comes in, who checks it, the wallet with its two key
// slots, and who gets paid. The amount only moves when a transaction is confirmed.
const key = (name) => `<svg class="key ${name}" viewBox="0 0 28 14"><circle cx="7" cy="7" r="4.5"/><path d="M11.5 7H25M21 7v4M25 7v3"/></svg>`;

/** vite.config.js puts this into the page, so that it is there before any code runs. */
export const schematic = `<div class="schematic" role="img" aria-label="A payment comes in on the source chain. Drawbridge checks it and holds the second key of the bridge wallet. The wallet pays receivers on Stellar.">
  <div class="node source"><b>Source chain</b><small>Stellar Futurenet</small></div>
  <i class="wire"></i>
  <div class="node shield"><svg viewBox="0 0 20 24"><path d="M10 1.5l8 3v7c0 5-3.4 8.800-8 11-4.600-2.200-8-6-8-11v-7z"/><path class="tick" d="M6 12l3 3 5-6"/></svg><b>Drawbridge</b></div>
  <i class="wire"></i>
  <div class="node bridge"><b>Bridge wallet</b><span>${key('first')}${key('second')}</span></div>
  <i class="wire"></i>
  <div class="node receivers"><b>Receivers</b><small>on Stellar</small></div>
  <span class="pill" hidden></span>
</div>`;

const LONG = 400;

/** Controls one of them: what the source is called, whether the second key is in, and the amount. */
export function controls(place) {
  const pill = place.querySelector('.pill');
  const middle = (name) => {
    const [one, all] = [place.querySelector(name), place].map((element) => element.getBoundingClientRect());
    return one.left - all.left + one.width / 2;
  };
  return {
    source(name) { place.querySelector('.source small').textContent = name; },
    guarded(yes) { place.classList.toggle('open', !yes); },
    rest() { pill.hidden = true; },
    move(to, amount) {
      const [from, until] = (to === 'bridge' ? ['.source', '.bridge'] : ['.bridge', '.receivers']).map(middle);
      pill.textContent = amount;
      pill.hidden = false;
      const half = pill.offsetWidth / 2;
      const at = (x) => `translateX(${Math.max(0, Math.min(x - half, place.clientWidth - 2 * half))}px)`;
      pill.style.transform = at(until);
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      pill.animate([{ transform: at(from), opacity: 0 }, { opacity: 1, offset: 0.25 }, { transform: at(until), opacity: 1 }], { duration: LONG, easing: 'ease-in-out' });
    },
  };
}
