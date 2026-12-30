// npm run extend     Runs on testnet. Contracts there expire if nobody uses them.
// This keeps the ones that the website shows, and their code, for five months.
// A reset of testnet still deletes them.
import { readFileSync } from 'node:fs';
import {
  Contract, Operation, SorobanDataBuilder, TransactionBuilder, xdr,
} from '@stellar/stellar-sdk';
import { fromHex } from '../cosigner/bytes.mjs';
import { Chain, arg } from './chain.mjs';
import { instances } from './contracts.mjs';
import { FOUNDRY } from './known.mjs';

const chain = new Chain('testnet');
const read = (name) => JSON.parse(readFileSync(new URL(`../deployments/${name}.json`, import.meta.url)));
const EXTEND_TO = 2_600_000;
const DAY = 17_280;

/** Each contract, and reads whose answers need all its entries that we want to keep. */
const { safe, drawbridge, bridge } = read('testnet');
const contracts = {
  example: [read('example').rulebook, ['latest', arg.u32(0)], ['config'], ['room']],
  replay: [read('replay').with.rulebook, ['latest', arg.u32(0)], ['config'], ['room']],
  SAFE: [safe.contract, ['name']],
  'Drawbridge of SAFE': [drawbridge, ['config'], ['held', arg.u32(1)]],
  'demo bridge': [bridge],
  foundry: [FOUNDRY.testnet],
};

const payer = await chain.newAccount();
for (const [name, [id, ...calls]] of Object.entries(contracts)) {
  const keys = new Map();
  const keep = (key) => { if (/^contract(Data|Code)$/.test(key.type)) keys.set(key.toXDR('base64'), key); };
  keep(new Contract(id).getFootprint());
  const hash = (await instances(chain, [id])).get(id)?.hash;
  if (hash) keep(xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: fromHex(hash) })));
  for (const call of calls) {
    const { transactionData } = await chain.simulate(id, ...call);
    [...transactionData.getReadOnly(), ...transactionData.getReadWrite()].forEach(keep);
  }
  const list = [...keys.values()];
  const life = async () => {
    const [{ entries }, { sequence }] = await Promise.all([chain.rpc.getLedgerEntries(...list), chain.latest()]);
    return Math.floor(Math.min(...entries.map((one) => one.liveUntilLedgerSeq - sequence)) / DAY);
  };
  const before = await life();
  const source = await chain.rpc.getAccount(payer.publicKey());
  const tx = await chain.rpc.prepareTransaction(new TransactionBuilder(source, {
    fee: '1000000', networkPassphrase: chain.network.passphrase,
  }).addOperation(Operation.extendFootprintTtl({ extendTo: EXTEND_TO }))
    .setSorobanData(new SorobanDataBuilder().setReadOnly(list).build())
    .setTimebounds(0, await chain.now() + 90).build());
  tx.sign(payer);
  await chain.finish(tx);
  console.log(`${name}: ${list.length} entries, ${before} days became ${await life()}`);
}
