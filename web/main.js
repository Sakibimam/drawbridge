import demo from '../deployments/testnet.json';
import survey from '../deployments/mainnet-survey.json';
import { startAxelar, startStatus } from './axelar.js';
import { startChecker } from './checker.js';
import { link, make } from './doors.js';
import { startTrial } from './trial.js';

const $ = (query) => document.querySelector(query);
const row = (text, href) => {
  const li = make('li');
  li.append(link(text, href));
  return li;
};
const tx = (name) => `https://stellar.expert/explorer/testnet/tx/${demo.transactions[name]}`;
$('#recorded').append(
  row('5 SAFE sent through Axelar', tx('5 SAFE sent over Axelar')),
  row('5 SAFE minted on arrival', tx('5 SAFE minted')),
  row('150 SAFE sent through Axelar', tx('150 SAFE sent over Axelar')),
  row('150 SAFE held on arrival', tx('150 SAFE held')),
);
const contract = (name, id) => row(name, `https://stellar.expert/explorer/testnet/contract/${id}`);
$('#contracts').append(
  contract('Drawbridge of the SAFE token', demo.drawbridge), contract('SAFE token', demo.safe.contract),
  contract('Hacked demo bridge', demo.bridge), contract('Axelar token manager', demo.axelar.manager),
);
const { classicIssuer: who, lockedIssuers: locked, assets, day } = survey;
$('#found').textContent = `On ${day} we read the ${assets.classic} best rated classic assets on mainnet. `
  + `For ${who['one key'] + who['several keys']} of them the issuer's own keys can still print any amount: one key is enough for ${who['one key']}, `
  + `and ${who['several keys']} need several together. ${who.locked} issuers are locked. We checked ${locked.checked} of those in full, `
  + `and for ${locked.everythingClosed} nobody can print any more.`;

startChecker();
startTrial();
startAxelar();
startStatus();
