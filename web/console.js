// The console: a form on the left, every check of it on the right. Each press is a
// real transaction. cosigner/story.mjs does the work and tells what happens.
import { EvmDeposits } from '../cosigner/evm.mjs';
import { page } from '../cosigner/links.mjs';
import {
  BaseStory, HAUL, HONEST, LARGE, MIST, Story, readAmount,
} from '../cosigner/story.mjs';
import { UNIT, Chain, units } from '../tools/chain.mjs';
import evm from '../deployments/evm.json';
import { link } from './doors.js';
import { remember } from './mine.js';
import {
  baseSetupRows, ownerRows, payoutRows, pipeline, protectRows, setupRows,
} from './pipeline.js';
import { proofPanel } from './proof-panel.js';
import { day, recorded, recordedOn } from './recorded.js';
import { controls } from './schematic.js';

const $ = (query) => document.querySelector(query);
const PAID_IN = BigInt(evm.deposit.stroops);

/** The steps fill in the form. Everybody may change it after that. `file` is their name in the recording. */
const STEPS = [
  { name: 'Steal with one key', file: 'steal', form: ['thief', 'thief', HAUL, 'none'], told: 'You are the thief, and you have the only key to this bridge. Submit the payout.' },
  { name: 'Add Drawbridge', file: 'protect', told: 'You are the owner now. Give the wallet a second key that belongs to Drawbridge. The coins stay where they are.' },
  { name: 'Fake deposit', file: 'fake', form: ['thief', 'thief', HAUL, 'made-up'], told: 'You are the thief again. You claim that a customer paid in, but nobody did.' },
  { name: 'Tiny deposit', file: 'tiny', form: ['thief', 'thief', HAUL, 'tiny'], told: `A sneaky one. You really pay in ${units(MIST)}, and then ask for ${units(HAUL)}.` },
  { name: 'Honest deposit', file: 'honest', form: ['ana', 'leo', HONEST, 'ana'], told: `You are Ana. You pay in ${units(HONEST)} on the first blockchain, so that Leo gets ${units(HONEST)} on Stellar.` },
  { name: 'Over the limit', file: 'large', form: ['ana', 'leo', LARGE, 'ana'], told: `You are Ana, and you pay in ${units(LARGE)}. It is a real deposit, but more than may leave in a day.` },
];
const BASE = { name: 'Deposit from Base', form: ['owner', 'leo', PAID_IN, 'ours'] };
const DEPOSITS = {
  futurenet: [['none', 'None'], ['made-up', 'Made up'], ['tiny', `Real, but only ${units(MIST)}`], ['ana', "Ana's deposit"]],
  base: [['ours', 'Ours, 0.001 ETH'], ['other', 'Real, to another address'], ['made-up', 'Made up'], ['none', 'None']],
};
const PROTECT = 1;

export function startConsole() {
  const pipe = pipeline($('#pipeline'));
  const map = controls($('#try .schematic'));
  const { proof, clear: forget } = proofPanel($('#proof'));
  const fields = ['as', 'to', 'amount', 'deposit', 'source'].map((id) => $(`#${id}`));
  const [as, to, amount, deposit, source] = fields;
  const stepButtons = [...document.querySelectorAll('#steps ol button')];
  const tell = (...words) => $('#told').replaceChildren(...words);

  /** The step that fills in the form, or undefined while the source is Base. */
  let at = 0;
  /** Results of each step, so that Back shows them again. */
  let views = new Map();
  let shown;
  /** The source that the lists of the form are for. */
  let listed;
  let busy = false;
  /** The recorded run takes the place of the networks. */
  let playing = false;
  /** Whether the recording paid the deposit from Base already. */
  let paidOnBase = false;
  /** One bridge for each source: { story, ready, view, balances }. */
  let worlds = {};

  const here = () => worlds[source.value];
  const key = () => (source.value === 'base' ? 'base' : at);

  // What is on the page

  function showBalances(balances) {
    if (!balances) return;
    for (const name of ['wallet', 'thief', 'leo']) {
      const { amount: sum, page: where } = balances[name];
      $(`[data-name=${name}]`).replaceChildren(link(sum, where));
    }
    $('[data-name=keys]').textContent = balances.keys;
    $('[data-name=ledger]').textContent = balances.ledger;
    map.guarded(balances.guarded);
  }

  function showRaw(raw) {
    for (const place of document.querySelectorAll('[data-raw]')) {
      const one = raw?.[place.dataset.raw];
      place.textContent = typeof one === 'object' ? JSON.stringify(one, null, 2) : one ?? 'Nothing';
    }
  }

  function show(view) {
    shown = view;
    pipe.show(view.title, view.names);
    [...view.rows.values()].forEach(pipe.set);
    pipe.mark(playing && view.rows.size ? `Recorded on ${recordedOn}` : undefined);
    if (view.seconds) pipe.time(view.seconds);
    showRaw(view.raw);
  }

  const fresh = (title, names) => ({ title, names, rows: new Map() });
  const sourceName = () => (source.value === 'base' ? 'Base Sepolia' : 'Stellar Futurenet');
  const emptyView = () => (key() === PROTECT ? fresh('Add Drawbridge', protectRows)
    : fresh(`Payout: ${key() === 'base' ? BASE.name : STEPS[at].name}`, payoutRows(sourceName())));

  /** What a story tells goes to the view that is running, also if another one is on the page. */
  function watcher(world) {
    return ({ row, balances, moved, raw }) => {
      if (worlds[world.name] !== world) return;
      if (row) {
        world.view.rows.set(row.row, row);
        if (shown === world.view) pipe.set(row);
      }
      if (raw) {
        world.view.raw = raw;
        if (shown === world.view) showRaw(raw);
      }
      if (balances) {
        world.balances = balances;
        if (here() === world) showBalances(balances);
      }
      if (moved && here() === world) map.move(moved.to, moved.amount);
    };
  }

  /** Rows that heard nothing by the end. After an error the open ones got no answer. */
  function close(view, broken) {
    for (const [row] of view.names) {
      const state = view.rows.get(row)?.state ?? 'idle';
      if (state !== 'idle' && !(broken && state === 'running')) continue;
      const end = { row, state: state === 'running' ? 'error' : 'skipped', detail: '' };
      view.rows.set(row, end);
      if (shown === view) pipe.set(end);
    }
  }

  // The form

  function options(select, list) {
    select.replaceChildren(...list.map(([value, text]) => new Option(text, value)));
  }

  function fill([who, receiver, sum, what]) {
    as.value = who;
    to.value = receiver;
    amount.value = units(sum);
    deposit.value = what;
    complain();
  }

  /** People with a keyboard keep their place when the button that they pressed goes away. */
  function hide(button, yes) {
    if (yes && document.activeElement === button) $('#submit').focus({ preventScroll: true });
    button.hidden = yes;
  }

  function complain(text = '') {
    $('#wrong').textContent = text;
    amount.toggleAttribute('aria-invalid', Boolean(text));
  }

  /** What can be pressed and changed now. */
  function settle() {
    const story = here()?.story;
    const off = (button, yes) => { button.disabled = false; button.toggleAttribute('aria-disabled', yes); if (yes) button.setAttribute('aria-disabled', 'true'); };
    const protecting = key() === PROTECT;
    const waiting = playing ? shown.held : story?.waiting;
    const deciding = Boolean(waiting) && as.value === 'owner' && !story?.paused;
    for (const field of [as, to, amount, deposit]) field.disabled = busy || playing || protecting;
    if (playing && key() === 'base') deposit.disabled = busy;
    // The owner decides about the payout that waits, and about no other one.
    if (deciding) for (const field of [to, amount, deposit]) field.disabled = true;
    source.disabled = busy;
    $('#submit').textContent = protecting ? 'Add Drawbridge' : deciding ? 'Approve and pay it' : 'Sign and submit payout';
    off($('#submit'), busy);
    for (const button of [...stepButtons, $('#restart'), $('#play'), $('#cancel'), $('#resume')]) off(button, busy);
    off($('#back'), busy || (at === 0 && key() !== 'base'));
    off($('#next'), busy || at === STEPS.length - 1);
    $('#next').className = views.get(key())?.done && at < STEPS.length - 1 ? '' : 'quiet';
    hide($('#cancel'), !deciding);
    hide($('#resume'), !(playing ? shown.paused : story?.paused));
    stepButtons.forEach((button, i) => {
      if (key() === i) button.setAttribute('aria-current', 'step');
      else button.removeAttribute('aria-current');
      button.classList.toggle('done', Boolean(views.get(i)?.done));
    });
  }

  /** Goes to a step, or to the deposit from Base. */
  function choose(next) {
    const base = next === 'base';
    source.value = base ? 'base' : 'futurenet';
    // The select itself may have changed already, so it cannot say what the lists are for.
    const changed = listed !== source.value;
    listed = source.value;
    if (!base) at = next;
    if (changed) {
      // Only two deposits from Base are in the recording.
      options(deposit, DEPOSITS[source.value].slice(0, playing && base ? 2 : undefined));
      options(to, base ? [['leo', `Receiver ${evm.deposit.to.slice(0, 4)}…${evm.deposit.to.slice(-4)}`], ['thief', 'The thief']] : [['thief', 'The thief'], ['leo', 'Leo']]);
      $('#unit').textContent = base ? 'XLM' : 'coins';
      $('[data-label=leo]').textContent = base ? 'Receiver' : 'Leo';
      map.source(sourceName());
    }
    map.rest();
    const step = base ? BASE : STEPS[at];
    if (step.form) fill(step.form);
    const view = views.get(key());
    if (!playing) {
      world(source.value);
      showBalances(here().balances);
    }
    // While a bridge is being made, its own steps stay in sight.
    if (view) show(view);
    else if (!playing && !here().made) show(here().view);
    else show(emptyView());
    if (playing && view) showBalances(view.balances);
    if (view?.said) tell(view.said);
    else if (base) tell(...aboutBase());
    else tell(step.told);
    if (views.get(key())?.held) as.value = 'owner';
    settle();
  }

  const aboutBase = () => [
    `We made this deposit on ${day(evm.paidAt)}: `, link('0.001 ETH', page('base-sepolia', 'tx', evm.deposit.hash)),
    ' to ', link('our test vault', page('base-sepolia', 'account', evm.vault)),
    `. At our test rate that is ${units(PAID_IN)} XLM. Our own bridge `, link('paid it', page('testnet', 'tx', evm.payout.hash)),
    ' and ', link('refused it the second time', page('testnet', 'tx', evm.refusal.note)), '. Yours can do the same.',
  ];

  // Bridges

  /** A bridge for this source. The first one starts when the page opens. */
  function world(name) {
    if (worlds[name]) return worlds[name];
    const base = name === 'base';
    const mine = { name, view: fresh(base ? 'Your second test bridge, for XLM' : 'Your test bridge', base ? baseSetupRows : setupRows) };
    worlds[name] = mine;
    const watch = watcher(mine);
    mine.story = base ? new BaseStory(new Chain('testnet'), evm, new EvmDeposits(evm), watch) : new Story(new Chain('testnet'), new Chain('futurenet'), watch);
    // One after the other, because friendbot does not like many questions at once.
    const before = base && worlds.futurenet ? worlds.futurenet.ready.catch(() => {}) : Promise.resolve();
    mine.ready = before.then(async () => {
      if (shown === mine.view) pipe.start();
      const result = await mine.story.open();
      mine.made = true;
      result.proofs.forEach((one) => { if (worlds[name] === mine) proof(one); });
      if (shown === mine.view) pipe.stop();
    }).catch((error) => {
      console.error(error);
      if (worlds[name] === mine) {
        close(mine.view, true);
        if (shown === mine.view) pipe.stop();
        // The next press tries again. Silence does not, because it would wait as long again.
        mine.failed = error;
        if (!busy) noAnswer(error);
      }
      throw error;
    });
    mine.ready.catch(() => {});
    return mine;
  }

  /** Runs one thing that changes the networks, and shows each part of it. */
  async function run(view, work) {
    const where = key();
    busy = true;
    settle();
    try {
      if (here().failed) {
        delete worlds[source.value];
        world(source.value);
        show(here().view);
        pipe.start();
      }
      const mine = here();
      // On a phone the checks are below the form, so the page goes there.
      if ($('#pipeline').getBoundingClientRect().top > innerHeight * 0.7) $('#told').scrollIntoView({ block: 'start' });
      if (!mine.made) tell('Your test bridge is still being made. Your payout goes out as soon as it is ready.');
      await mine.ready;
      if (here() !== mine) return;
      const go = async (next, action) => {
        mine.view = next;
        map.rest();
        show(next);
        pipe.start();
        const started = performance.now();
        const result = await action(mine.story);
        close(next);
        next.seconds = (performance.now() - started) / 1000;
        pipe.stop();
        result.proofs.forEach(proof);
        return result;
      };
      // Steps 3 to 6 are about a bridge that has Drawbridge.
      if (where !== PROTECT && where !== 'base' && where > PROTECT && !mine.story.w.signer) {
        tell('This step needs Drawbridge, so the wallet gets its second key first.');
        await protect(go);
      }
      tell(where === PROTECT ? 'The wallet gets its second key.' : 'Each row changes when it really happens.');
      const result = where === PROTECT ? await protect(go) : await go(view, work);
      const last = mine.view;
      Object.assign(last, { said: result.said, done: true, held: Boolean(result.held) });
      views.set(where, last);
      tell(result.said);
      hide($('#play'), true);
      if (result.held || mine.story.waiting) as.value = 'owner';
      else if (view?.owner) { as.value = (where === 'base' ? BASE : STEPS[where]).form?.[0] ?? 'owner'; }
    } catch (error) {
      console.error(error);
      pipe.stop();
      const mine = here();
      if (mine) close(mine.view, true);
      noAnswer(error);
    } finally {
      busy = false;
      settle();
    }
  }

  async function protect(go) {
    const view = fresh('Add Drawbridge', protectRows);
    const result = await go(view, (story) => story.protect());
    Object.assign(view, { said: result.said, done: true });
    views.set(PROTECT, view);
    remember(result.rulebook);
    return result;
  }

  function noAnswer(error) {
    // The first blockchain is silent, so nothing can come in. The recording takes over.
    if (error.name === 'Silent') {
      play();
      tell(`Stellar Futurenet does not answer right now, so this is our recording from ${recordedOn}. Its transactions are real.`);
      return;
    }
    tell('A test network did not answer, so this step is not finished. Press the button again in a moment, or play the recorded run.');
    $('#play').hidden = false;
  }

  // The recorded run

  function play() {
    reset();
    playing = true;
    hide($('#play'), true);
    $('#restart').textContent = 'Try it live again';
    showBalances(recorded('open').balances);
    choose(0);
    tell(`This is our recording from ${recordedOn}. Its transactions are real. Go through the steps.`);
  }

  /** One step of the recording, all at once. Nothing here pretends to happen now. */
  function playStep(name, where) {
    const { title, rows, balances, raw, moved, said, proofs, seconds, held } = recorded(name);
    const names = title === 'protect' ? protectRows : title === 'owner' ? ownerRows
      : [...(title === 'approve' ? ownerRows.slice(0, 1) : []), ...payoutRows(sourceName())];
    const view = {
      title: where === 'base' ? `Payout: ${BASE.name}` : STEPS[where].name, names, rows: new Map(rows.map((one) => [one.row, one])), balances, raw, said, seconds, done: true, held, paused: name === 'cancel',
    };
    close(view);
    views.set(where, view);
    map.rest();
    show(view);
    showBalances(balances);
    if (moved) map.move(moved.to, moved.amount);
    proofs.forEach(proof);
    tell(said);
    as.value = held ? 'owner' : as.value;
    settle();
  }

  // Presses

  function submit() {
    if (busy) return;
    const where = key();
    const deciding = as.value === 'owner' && (playing ? shown.held : here()?.story.waiting && !here().story.paused);
    if (playing) {
      if (where === 'base') playStep({ ours: paidOnBase ? 'base again' : 'base ours', other: 'base other' }[deposit.value], where);
      else playStep(deciding ? 'approve' : STEPS[where].file, where);
      if (where === 'base' && deposit.value === 'ours') paidOnBase = true;
      return;
    }
    if (where === PROTECT) { run(); return; }
    if (deciding) {
      const view = fresh('Payout: Approved by the owner', [...ownerRows.slice(0, 1), ...payoutRows(sourceName())]);
      run(Object.assign(view, { owner: true }), (story) => story.approve());
      return;
    }
    const sum = readAmount(amount.value);
    if (!sum) { complain('Write an amount like 250 or 0.001.'); amount.focus(); return; }
    if (deposit.value === 'ana' && as.value === 'ana' && sum > 9_900n * UNIT) { complain('Ana has 9,900 test coins. Write a smaller amount.'); amount.focus(); return; }
    complain();
    const wish = { as: as.value, to: to.value, amount: sum, deposit: deposit.value };
    run(emptyView(), (story) => story.submit(wish));
  }

  function decide(name, title) {
    if (busy) return;
    if (playing) { playStep(name, 5); return; }
    run(Object.assign(fresh(title, ownerRows), { owner: true }), (story) => story[name]());
  }

  function reset() {
    worlds = {};
    views = new Map();
    playing = false;
    paidOnBase = false;
    listed = undefined;
    forget();
    complain();
    map.guarded(false);
    showRaw();
    hide($('#play'), true);
    $('#restart').textContent = 'Start again with a new bridge';
  }

  $('#payout').addEventListener('submit', (event) => {
    event.preventDefault();
    // From a field that will be locked now, so that the focus stays on the page.
    if (!busy) $('#submit').focus({ preventScroll: true });
    submit();
  });
  const press = (button, action) => { button.addEventListener('click', () => { if (!busy && !button.hasAttribute('aria-disabled')) action(); }); };
  stepButtons.forEach((button, i) => press(button, () => choose(i)));
  press($('#back'), () => choose(key() === 'base' ? at : at - 1));
  press($('#next'), () => choose(at + 1));
  press($('#cancel'), () => decide('cancel', 'The owner cancels it'));
  press($('#resume'), () => decide('resume', 'The owner opens the bridge again'));
  press($('#play'), play);
  press($('#restart'), () => { reset(); choose(0); });
  source.addEventListener('change', () => choose(source.value === 'base' ? 'base' : at));
  as.addEventListener('change', settle);
  amount.addEventListener('input', () => complain());
  $('#again').append(link('Check your own bridge like a stranger would', './proof.html'), '.');
  source.value = 'futurenet';
  map.guarded(false);
  choose(0);
  pipe.start();
}
