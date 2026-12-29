// npm run deploy:demo     Two tokens on testnet, one behind Drawbridge, one not.
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { Asset, Operation } from '@stellar/stellar-sdk';
import { Chain, UNIT, arg } from './chain.mjs';
import * as axelar from './axelar.mjs';
import { deployAsset, drawbridgeArgs, upload, wasm } from './deployment.mjs';
import { lock } from './issuer.mjs';

// The link needs a token on another chain. This one was made by somebody else for
// testing and is public. We only name it: nothing is sent to it.
const FAR_SIDE = { chain: 'ethereum-sepolia', token: '0xe1E86a687CeFC708553e493E880BA5f285efe6C2' };

const chain = new Chain('testnet');
const root = new URL('../', import.meta.url);
const say = (...words) => console.log(new Date().toISOString().slice(11, 19), ...words);
const out = { network: 'testnet', transactions: {} };
const note = (name, hash) => { out.transactions[name] = hash; say(name, chain.link(hash)); };
const hashOf = (name) => createHash('sha256').update(wasm(name)).digest();

const [owner, openIssuer, safeIssuer, holder] = await Promise.all(
  [1, 2, 3, 4].map(() => chain.newAccount()),
);
mkdirSync(new URL('.secrets', root), { recursive: true });
writeFileSync(new URL('.secrets/demo.json', root), JSON.stringify({
  owner: owner.secret(), openIssuer: openIssuer.secret(), safeIssuer: safeIssuer.secret(), holder: holder.secret(),
}, null, 2), { mode: 0o600 });

const open = new Asset('OPEN', openIssuer.publicKey());
const safe = new Asset('SAFE', safeIssuer.publicKey());
[out.open, out.safe] = (await Promise.all([
  deployAsset(chain, openIssuer, open), deployAsset(chain, safeIssuer, safe),
  chain.send(holder, Operation.changeTrust({ asset: safe })),
  (async () => { for (const name of ['drawbridge', 'demo_bridge', 'demo_desk']) await upload(chain, owner, name); })(),
])).slice(0, 2).map((contract, i) => ({ asset: [open, safe][i].toString(), contract }));
say('tokens and code are there');

const desk = await chain.deploy(owner, hashOf('demo_desk'));
const drawbridge = await chain.deploy(owner, hashOf('drawbridge'), drawbridgeArgs({
  token: out.safe.contract, owner: owner.publicKey(), guardian: desk,
}));
const bridge = await chain.deploy(owner, hashOf('demo_bridge'), [
  arg.address(out.open.contract), arg.address(drawbridge),
]);
Object.assign(out, { drawbridge, desk, bridge });
await chain.call(owner, desk, 'link', arg.address(drawbridge));
await chain.call(owner, drawbridge, 'set_limit', arg.address(bridge), arg.i128(1_000n * UNIT));
await chain.call(openIssuer, out.open.contract, 'set_admin', arg.address(bridge));
await chain.send(safeIssuer, Operation.payment({ destination: holder.publicKey(), asset: safe, amount: '500' }));
say('contracts are there');

const salt = randomBytes(32);
out.axelar = await axelar.register(chain, owner, drawbridge, salt);
await chain.call(owner, drawbridge, 'set_limit', arg.address(out.axelar.manager), arg.i128(100n * UNIT));

const unlocked = await chain.send(safeIssuer, Operation.payment({ destination: holder.publicKey(), asset: safe, amount: '1' }));
note('issuer key can mint before the lock', unlocked.hash);
const locked = await lock(chain, safeIssuer, safe, drawbridge);
note('issuer locked', locked.hash);
try {
  await chain.send(safeIssuer, Operation.payment({ destination: holder.publicKey(), asset: safe, amount: '1' }));
  throw new Error('The locked issuer still mints');
} catch (error) {
  if (!/Refused/.test(error.message)) throw error;
  say('the locked issuer is refused:', error.message);
}

await axelar.arrivedAtHub(out.axelar.metadata);
const link = await axelar.linkTo(chain, owner, salt, FAR_SIDE);
note('linked on Axelar', link.hash);
await axelar.arrivedAtHub(link.hash);
out.axelar.farSide = FAR_SIDE;

const small = await axelar.transfer(chain, holder, out.axelar.tokenId, holder.publicKey(), 5n * UNIT);
note('5 SAFE sent over Axelar', small.hash);
const large = await axelar.transfer(chain, holder, out.axelar.tokenId, holder.publicKey(), 150n * UNIT);
note('150 SAFE sent over Axelar', large.hash);
const save = () => writeFileSync(new URL('deployments/testnet.json', root), `${JSON.stringify(out, null, 2)}\n`);
save();
const [arrived, held] = await Promise.all([axelar.delivered(small.hash), axelar.delivered(large.hash)]);
note('5 SAFE minted', arrived);
note('150 SAFE held', held);
const count = await chain.read(drawbridge, 'held_count');
for (let id = 1; id <= count; id++) {
  const hold = await chain.read(drawbridge, 'held', arg.u32(id));
  if (hold?.bridge === out.axelar.manager) out.axelar.hold = id;
}
say('hold', out.axelar.hold);
out.madeAt = new Date().toISOString();
save();
