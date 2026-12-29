// The first screen: which token, how many ways, how much.
import { StrKey } from '@stellar/stellar-sdk';
import { Chain, units } from '../tools/chain.mjs';
import { check, headline } from '../tools/check.mjs';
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

const complete = (text) => StrKey.isValidContract(text)
  || (/^[A-Za-z0-9]{1,12}[:\-\s]+G[A-Z2-7]{55}(-\d)?$/.test(text));

export function startChecker() {
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const text = input.value.trim();
    if (complete(text)) ask(text);
    else choose(text, true);
  });
  let timer;
  input.addEventListener('input', () => {
    clearTimeout(timer);
    choices.replaceChildren();
    const text = input.value.trim();
    if (text.length >= 2 && !complete(text)) timer = setTimeout(() => choose(text), 300);
  });
  document.querySelectorAll('[data-asset]').forEach((button) => {
    button.onclick = () => ask(button.dataset.asset);
  });
  const shared = () => {
    const [, network, asset] = /^#(mainnet|testnet)=(.+)$/.exec(decodeURIComponent(location.hash)) ?? [];
    if (asset && complete(asset)) ask(asset, network);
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
  const mine = ++turn;
  let records;
  try {
    const url = `https://api.stellar.expert/explorer/public/asset?search=${encodeURIComponent(text)}&sort=rating&order=desc&limit=6`;
    const found = await fetch(url);
    if (!found.ok) throw new Error(String(found.status));
    records = (await found.json())._embedded.records;
  } catch {
    if (mine === turn && submitted) say('The name search does not answer right now. Paste CODE:ISSUER or a contract address instead.');
    return;
  }
  if (mine !== turn) return;
  const known = records.filter((r) => r.asset !== 'XLM');
  choices.replaceChildren(...known.map((r) => {
    const [code, issuer] = r.asset.split('-');
    const name = issuer ? code : r.tomlInfo?.code ?? r.code ?? 'Contract token';
    const id = issuer ?? r.asset;
    const button = make('button');
    button.type = 'button';
    button.append(make('strong', '', name), ` ${r.domain ?? 'no website'} `, make('small', '', `${id.slice(0, 4)}…${id.slice(-4)}`));
    button.onclick = () => ask(issuer ? `${code}:${issuer}` : r.asset);
    const row = make('li');
    row.append(button);
    return row;
  }));
  if (!known.length && submitted) say('No token has that name. Paste CODE:ISSUER or a contract address.');
}

function say(text, waiting = false) {
  answer.replaceChildren(make('p', waiting ? 'waiting' : '', text));
}

async function ask(asset, network = 'mainnet') {
  const mine = ++turn;
  const chain = chains[network];
  choices.replaceChildren();
  input.value = asset;
  history.replaceState(null, '', `#${network}=${asset}`);
  say('Reading the issuer, its offers and permissions, and every contract that may print.', true);
  answer.scrollIntoView({ block: 'nearest' });
  let result;
  try {
    result = await check(chain, asset);
  } catch (error) {
    if (mine !== turn) return;
    console.error(error);
    const ours = error.constructor === Error && !error.response;
    say(ours ? `${error.message}.` : 'The public servers did not answer. Wait a moment, then check again.');
    return;
  }
  if (mine === turn) show(chain, result);
  if (mine === turn && result.admin?.startsWith('C')) await showLimit(chain, result, mine);
}

function show(chain, result) {
  const head = make('div', 'verdict');
  head.append(make('h2', '', headline(result)));
  if (result.supply !== undefined) head.append(make('p', '', `${units(result.supply, result.decimals)} ${result.code} exist${chain.network.name === 'testnet' ? ' on testnet' : ''}.`));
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
