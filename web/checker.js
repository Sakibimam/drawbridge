// The first screen: which token, how many ways, how much.
import { StrKey } from '@stellar/stellar-sdk';
import { Chain, units } from '../tools/chain.mjs';
import { check, headline, plainName } from '../tools/check.mjs';
import { mints, suggest } from '../tools/history.mjs';
import { doors, make } from './doors.js';

const chains = { mainnet: new Chain('mainnet'), testnet: new Chain('testnet') };
const $ = (query) => document.querySelector(query);
const form = $('#ask');
const input = $('#asset');
const choices = $('#choices');
const answer = $('#answer');
/** Goes up with each question, so that a slow old answer never replaces a new one. */
let turn = 0;
let search = 0;
let timer;

const NOWHERE = /^(There is no live contract|Nobody has issued)/;
const complete = (text) => StrKey.isValidContract(text)
  || (/^[A-Za-z0-9]{1,12}[:\-\s]+G[A-Z2-7]{55}(-\d)?$/.test(text));

export function startChecker() {
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    clearTimeout(timer);
    const text = input.value.trim();
    if (complete(text)) ask(text);
    else choose(text, true);
  });
  input.addEventListener('input', () => {
    clearTimeout(timer);
    choices.replaceChildren();
    const text = input.value.trim();
    if (text.length >= 2 && !complete(text)) timer = setTimeout(() => choose(text), 300);
  });
  document.querySelectorAll('[data-asset]').forEach((button) => {
    button.onclick = () => ask(button.dataset.asset);
    button.disabled = false;
  });
  form.querySelector('button').disabled = false;
  const shared = () => {
    let hash = '';
    try { hash = decodeURIComponent(location.hash); } catch { /* not a link of ours */ }
    const [, network, asset] = /^#(mainnet|testnet)=(.+)$/.exec(hash) ?? [];
    if (asset && complete(asset)) ask(asset, network);
    else if (hash.length > 1 && network) say('This link does not name a token. Type its name, or paste CODE:ISSUER or a contract address.');
  };
  addEventListener('hashchange', shared);
  shared();
}

/** Names are not unique on Stellar, so the person picks. We never guess. */
async function choose(text, submitted) {
  if (text.length < 2) {
    if (submitted) say('Type a token name, or paste CODE:ISSUER or a contract address.');
    return;
  }
  const mine = ++search;
  let records;
  try {
    const url = `https://api.stellar.expert/explorer/public/asset?search=${encodeURIComponent(text)}&sort=rating&order=desc&limit=6`;
    const found = await fetch(url);
    if (!found.ok) throw new Error(String(found.status));
    records = (await found.json())._embedded.records;
  } catch {
    if (mine === search && submitted) say('The name search does not answer right now. Paste CODE:ISSUER or a contract address instead.');
    return;
  }
  if (mine !== search) return;
  const known = records.filter((r) => typeof r.asset === 'string' && r.asset !== 'XLM');
  choices.replaceChildren(...known.map((r) => {
    const [code, issuer] = r.asset.split('-');
    const name = issuer ? code : plainName(r.tomlInfo?.code ?? r.code) || 'Contract token';
    const id = issuer ?? r.asset;
    const button = make('button');
    button.type = 'button';
    button.append(make('strong', '', name), ` ${plainName(r.domain) || 'no website'} `, make('small', '', `${id.slice(0, 4)}…${id.slice(-4)}`));
    button.onclick = () => ask(issuer ? `${code}:${issuer}` : r.asset, undefined, true);
    const row = make('li');
    row.append(button);
    return row;
  }));
  // An old message would now stand above the answer to it.
  if (known.length && !answer.querySelector('.verdict')) answer.replaceChildren();
  if (!known.length && submitted) say('No token has that name. Paste CODE:ISSUER or a contract address.');
}

function say(text, waiting = false) {
  answer.replaceChildren(make('p', waiting ? 'waiting' : '', text));
}

/** `chosen` from a list that is gone now, so the focus needs a new place. */
async function ask(asset, network, chosen = false) {
  const mine = ++turn;
  search += 1;
  let chain = chains[network ?? 'mainnet'];
  choices.replaceChildren();
  input.value = asset;
  say('Reading the issuer, its offers and permissions, and every contract that may print.', true);
  answer.scrollIntoView({ block: 'nearest' });
  let result;
  try {
    result = await check(chain, asset).catch((error) => {
      if (network || !NOWHERE.test(error.message)) throw error;
      chain = chains.testnet;
      return check(chain, asset).catch((second) => {
        throw NOWHERE.test(second.message) ? new Error('Neither mainnet nor testnet has that token') : second;
      });
    });
    if (mine !== turn) return;
    history.replaceState(null, '', `#${chain.network.name}=${asset}`);
    show(chain, result);
    if (chosen) answer.focus();
  } catch (error) {
    if (mine !== turn) return;
    console.error(error);
    const ours = error.constructor === Error && !error.response;
    say(ours ? `${error.message}.` : 'The public servers did not answer. Wait a moment, then check again.');
    return;
  }
  if (result.admin?.startsWith('C')) await showLimit(chain, result, mine);
}

function show(chain, result) {
  const head = make('div', 'verdict');
  head.append(make('h2', '', headline(result)));
  if (result.pasted) head.append(make('p', '', `You pasted a contract that can print ${result.code}. This is about ${result.code} itself.`));
  if (chain.network.name === 'testnet') head.append(make('p', '', 'This is a test token on testnet.'));
  if (result.supply !== undefined) head.append(make('p', '', `${units(result.supply, result.decimals)} ${result.code} exist.`));
  const list = make('div');
  doors(list, result.paths, { chain, open: (next) => ask(next, chain.network.name) });
  const note = make('p', 'note', 'This is what the ledger shows, not a judgement of the project. One key can still be shared by several people, and other chains can have limits that nobody can see from here.');
  answer.replaceChildren(head, list, make('div', 'limit'), note);
}

/** What the token really minted, and a limit that fits it. */
async function showLimit(chain, { code, contract, decimals }, mine) {
  const place = answer.querySelector('.limit');
  try {
    const { list, days, complete: all } = await mints(chain, contract);
    if (mine !== turn) return;
    const found = suggest(list);
    place.append(make('h3', '', 'A limit that would fit'));
    if (!found) {
      place.append(make('p', '', `Nothing was minted in the last ${days} days, so there is no history to go by.`));
      return;
    }
    const amount = (v) => `${units(v, decimals)} ${code}`;
    place.append(
      make('p', 'number', `${amount(found.limit)} a day`),
      make('p', '', `In the last ${days} days there were ${all ? '' : 'at least '}${found.count.toLocaleString('en-US')} mints. The busiest 24 hours saw ${amount(found.day)}. With this limit, ${found.held ? `${found.held} of them would have waited` : 'none of them would have waited'}.`),
    );
  } catch (error) {
    console.error(error);
  }
}
