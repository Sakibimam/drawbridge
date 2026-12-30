// npm run test:permission     A theft with an old spending permission, live.
//
// The setup refuses such a wallet. Then this protects it by hand, to see that
// the server does not start and that the audit finds what was taken.
import assert from 'node:assert/strict';
import { Operation } from '@stellar/stellar-sdk';
import { audit } from '../cosigner/audit.mjs';
import { LIMIT, createBridge } from '../cosigner/demo.mjs';
import { Rulebook } from '../cosigner/rulebook.mjs';
import { fromSettings } from '../cosigner/server.mjs';
import { protect } from '../cosigner/wallet.mjs';
import { Chain, UNIT, arg } from './chain.mjs';
import { upload } from './deployment.mjs';

const chain = new Chain('testnet');
const w = await createBridge(chain, new Chain('futurenet'));
const [wallet, cosigner, backup, thief] = [w.wallet, w.cosigner, w.backup, w.thief].map((key) => key.publicKey());
const token = w.asset.contractId(chain.network.passphrase);
await chain.send(w.thief, Operation.createStellarAssetContract({ asset: w.asset }));
await chain.call(w.wallet, token, 'approve', arg.address(wallet), arg.address(thief), arg.i128(9n * UNIT), arg.u32((await chain.latest()).sequence + 100_000));
await assert.rejects(protect(chain, w.wallet, { cosigner, backup, asset: w.asset }), /may spend from this wallet/);
console.log('✓ the setup refuses a wallet that somebody else may spend from');

await upload(chain, w.owner, 'payouts');
const rulebook = await Rulebook.deploy(chain, w.owner, {
  wallet, token, owner: w.owner.publicKey(), guardians: [w.guardian.publicKey()], cosigner, window: 86_400, wait: 3_600, limit: LIMIT,
});
await chain.send(w.wallet, [
  ...[cosigner, backup].map((one) => Operation.setOptions({ signer: { ed25519PublicKey: one, weight: 1 } })),
  Operation.setOptions({ lowThreshold: 2, medThreshold: 2, highThreshold: 2 }),
]);
const settings = {
  network: 'testnet', wallet, backup, asset: w.asset.toString(), rulebook: rulebook.contract, deposits: { network: 'futurenet', vault: thief },
};
await assert.rejects(fromSettings(settings, w.cosigner), /may spend from the wallet/);
console.log('✓ the server does not start for a wallet that somebody else may spend from');
assert.match((await audit(chain, rulebook)).weak.join(), /may spend from the wallet/);
console.log('✓ the audit warns about it');
await chain.call(w.thief, token, 'transfer_from', arg.address(thief), arg.address(wallet), arg.address(thief), arg.i128(9n * UNIT));
await chain.caughtUp((await chain.latest()).sequence);
const { strange } = await audit(chain, rulebook);
assert.deepEqual(strange.map(({ why, amount }) => [why, amount]), [['Taken out without a payout', 9n * UNIT]]);
console.log('✓ and it finds what was taken');
