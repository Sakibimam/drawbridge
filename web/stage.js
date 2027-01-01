// The picture of the demo. It can move people and the bag, and let them speak.
// It knows nothing about the networks: story.js says what happened.
import { stage } from './art.js';

const SVG = 'http://www.w3.org/2000/svg';
const still = matchMedia('(prefers-reduced-motion: reduce)');
/** Where each of them stands. Left and right are far outside of any screen. */
export const PLACE = { ana: 62, guard: 432, leo: 584, thief: 584, door: 404, left: -5000, right: 5000 };

export const pause = (ms) => new Promise((done) => { setTimeout(done, ms); });

export function theStage(place) {
  place.innerHTML = stage;
  const find = (name) => place.querySelector(`.${name}`);
  const at = {};
  const put = (name, x, facing) => {
    find(name).style.transform = `translateX(${x}px)`;
    if (facing) find(name).querySelector('.turn')?.setAttribute('transform', `scale(${facing} 1)`);
    at[name] = { x, facing: facing ?? at[name]?.facing };
  };

  /** Just outside of what this screen shows, in the units of the drawing. */
  function edges() {
    const { left, right } = place.getBoundingClientRect();
    const { a, e } = place.querySelector('svg').getScreenCTM();
    return [(left - e) / a - 90, (right - e) / a + 90];
  }

  /** Goes there and stops. `speed` is units in a second. */
  async function go(name, x, { speed = 230, back = false } = {}) {
    const from = at[name].x;
    if (from === x) return;
    // Nobody waits while somebody walks through the part that this screen does not show.
    const [first, last] = edges();
    const start = Math.max(first, Math.min(last, from));
    const end = Math.max(first, Math.min(last, x));
    const pace = speed * Math.max(1, (last - first) / 1160);
    const facing = (end > start) === !back ? 1 : -1;
    put(name, x, name === 'purse' ? undefined : facing);
    if (still.matches) return;
    find(name).classList.add('walks');
    const walk = find(name).animate(
      [{ transform: `translateX(${start}px)` }, { transform: `translateX(${end}px)` }],
      { duration: (Math.abs(end - start) / pace) * 1000, easing: name === 'purse' ? 'ease-in-out' : 'linear' },
    );
    await walk.finished.catch(() => {});
    find(name).classList.remove('walks');
  }

  const face = (name, facing) => put(name, at[name].x, facing);

  function hush() { find('bubble').replaceChildren(); }

  /** One bubble at a time, or nobody knows where to look. */
  function say(name, ...lines) {
    hush();
    const bubble = find('bubble');
    const size = Number.parseFloat(getComputedStyle(bubble).fontSize);
    const texts = lines.map((text) => {
      const one = document.createElementNS(SVG, 'text');
      one.textContent = text;
      bubble.append(one);
      return one;
    });
    const width = Math.max(...texts.map((one) => one.getComputedTextLength())) + 36;
    const height = lines.length * size * 1.22 + 22;
    const head = at[name].x + at[name].facing * 9;
    const x = Math.max(6, Math.min(634 - width, head - width / 2));
    const y = 132 - height;
    const tail = Math.max(x + 26, Math.min(x + width - 26, head));
    texts.forEach((one, i) => {
      one.setAttribute('x', x + width / 2);
      one.setAttribute('y', y + 11 + size * (0.93 + i * 1.22));
    });
    const shape = document.createElementNS(SVG, 'path');
    shape.setAttribute('d', `M${x + 14} ${y}H${x + width - 14}q14 0 14 14V${y + height - 14}q0 14-14 14H${tail + 12}L${head} ${y + height + 30} ${tail - 10} ${y + height}H${x + 14}q-14 0-14-14V${y + 14}q0-14 14-14z`);
    bubble.prepend(shape);
  }

  const show = (name, on = true) => place.classList.toggle(name, on);
  const text = (name, value) => { find(name).textContent = value; };

  function bag(amount, x) {
    text('sum', amount);
    put('purse', x);
    show('has-bag');
  }

  /** Everybody where they are when the story starts. */
  function begin() {
    place.className = '';
    hush();
    put('ana', PLACE.left, 1);
    put('guard', PLACE.right, -1);
    put('leo', PLACE.right, -1);
    put('thief', PLACE.right, -1);
    put('purse', 270);
    text('paid', 'nothing');
    text('balance', '');
  }

  /** Remembers the picture, so that a step that failed can start again from it. */
  function save() {
    const people = Object.entries(at).map(([name, { x, facing }]) => [name, x, facing]);
    const [look, paid, sum, balance] = [place.className, ...['paid', 'sum', 'balance'].map((name) => find(name).textContent)];
    return () => {
      hush();
      place.className = look;
      people.forEach((one) => put(...one));
      text('paid', paid);
      text('sum', sum);
      text('balance', balance);
    };
  }

  begin();
  return { go, face, say, hush, show, text, bag, begin, save };
}
