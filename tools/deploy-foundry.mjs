// node tools/deploy-foundry.mjs     Needed once for each version of Drawbridge.
// Puts its code and a foundry for it on testnet. Write the printed line into
// tools/known.mjs.
import { Operation } from '@stellar/stellar-sdk';
import { Chain, arg } from './chain.mjs';
import { hashOf, upload } from './deployment.mjs';

const chain = new Chain('testnet');
const payer = await chain.newAccount();
await upload(chain, payer, 'drawbridge');
const id = await chain.deploy(payer, await upload(chain, payer, 'foundry'), [arg.bytes(hashOf('drawbridge'))]);
// Nobody needs this account again. Its keys end with this program.
await chain.send(payer, Operation.setOptions({ masterWeight: 0 }));
console.log(`testnet: '${id}',`);
