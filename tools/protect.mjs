// npm run protect -- plan.json wallet-key-file
//
// Protects a wallet: puts its limits on Stellar and makes it need two of three
// keys. Prints the settings for the co-signer. See cosigner/plan.example.json.
import { readFileSync, writeFileSync } from 'node:fs';
import { Asset } from '@stellar/stellar-sdk';
import { Rulebook } from '../cosigner/rulebook.mjs';
import { protect } from '../cosigner/wallet.mjs';
import { stroops } from '../cosigner/policy.mjs';
import { Chain, NETWORKS } from './chain.mjs';
import { upload } from './deployment.mjs';
import { keyFrom } from './keys.mjs';

const [file, key] = process.argv.slice(2);
if (!file || !key) {
  console.error('npm run protect -- plan.json wallet-key-file');
  process.exit(1);
}
try {
  const plan = JSON.parse(readFileSync(file, 'utf8'));
  if (!NETWORKS[plan.network]?.test) throw new Error('This has not been audited and runs on test networks only');
  const chain = new Chain(plan.network);
  const walletKey = keyFrom(key);
  const wallet = walletKey.publicKey();
  const asset = new Asset(...plan.asset.split(':'));
  await upload(chain, walletKey, 'payouts');
  const rulebook = await Rulebook.deploy(chain, walletKey, {
    wallet,
    token: asset.contractId(chain.network.passphrase),
    owner: plan.owner,
    guardians: plan.guardians,
    cosigner: plan.cosigner,
    window: 86_400,
    wait: 86_400,
    limit: stroops(plan.limitPerDay),
  });
  console.log(`The limits are public: ${rulebook.contract}`);
  const { hash, unseenBefore } = await protect(chain, walletKey, { ...plan, asset });
  console.log(`The wallet needs two of three keys: ${chain.link(hash)}`);
  if (unseenBefore) console.log(`! Public servers forget. A spending permission from before ${unseenBefore.toISOString().slice(0, 10)} could exist. A new wallet has none.`);
  const settings = {
    network: plan.network, wallet, asset: plan.asset, backup: plan.backup, rulebook: rulebook.contract, deposits: plan.deposits,
  };
  const out = file.replace(/(\.json)?$/, '.settings.json');
  writeFileSync(out, `${JSON.stringify(settings, null, 2)}\n`);
  console.log(`Start the co-signer: npm run cosigner -- ${out} cosigner-key-file`);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
