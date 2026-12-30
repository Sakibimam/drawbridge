// npm run test:server     Protects a wallet and runs the server with the real commands.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Keypair, TransactionBuilder } from '@stellar/stellar-sdk';
import { createBridge, makeDeposit, writePayout } from '../cosigner/demo.mjs';
import { Chain, UNIT } from './chain.mjs';

const chain = new Chain('testnet');
const other = new Chain('futurenet');
const dir = mkdtempSync(join(tmpdir(), 'drawbridge-'));
const path = (name) => join(dir, name);
const PORT = 20_000 + Math.floor(Math.random() * 20_000);
let server;
try {
  const w = await createBridge(chain, other);
  const order = { to: w.customer.publicKey(), amount: 5n * UNIT };
  writeFileSync(path('wallet.key'), w.wallet.secret(), { mode: 0o600 });
  writeFileSync(path('cosigner.key'), w.cosigner.secret(), { mode: 0o600 });
  writeFileSync(path('wrong.key'), Keypair.random().secret(), { mode: 0o600 });
  writeFileSync(path('plan.json'), JSON.stringify({
    network: 'testnet',
    asset: `COIN:${w.issuer.publicKey()}`,
    limitPerDay: '1000',
    owner: w.owner.publicKey(),
    guardians: [w.guardian.publicKey()],
    cosigner: w.cosigner.publicKey(),
    backup: w.backup.publicKey(),
    deposits: { network: 'futurenet', vault: w.vault.publicKey(), asset: 'native' },
  }));
  order.deposit = await makeDeposit(other, w, order);
  console.log(execFileSync('node', ['tools/protect.mjs', path('plan.json'), path('wallet.key')], { encoding: 'utf8' }));
  const settings = JSON.parse(readFileSync(path('plan.settings.json'), 'utf8'));
  writeFileSync(path('run.json'), JSON.stringify({ ...settings, port: PORT }));

  assert.throws(() => execFileSync('node', ['cosigner/server.mjs', path('run.json'), path('wrong.key')], { stdio: 'pipe' }), /Not safe to start/);
  console.log('✓ with the wrong key the server does not start');

  server = spawn('node', ['cosigner/server.mjs', path('run.json'), path('cosigner.key')], { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((ready) => { server.stdout.once('data', ready); });
  const ask = async (tx) => {
    const answer = await fetch(`http://127.0.0.1:${PORT}/payouts`, { method: 'POST', body: JSON.stringify({ envelope: tx.toXDR() }) });
    return { status: answer.status, ...await answer.json() };
  };
  const theft = await ask(await writePayout(chain, w, { to: w.thief.publicKey(), amount: 9n * UNIT, deposit: 'cd'.repeat(32) }));
  assert.equal(theft.code, 'no-such-deposit');
  console.log(`✓ refused: ${theft.reason}`);
  const paid = await ask(await writePayout(chain, w, order));
  assert.equal(paid.status, 'signed');
  await chain.submit(TransactionBuilder.fromXDR(paid.envelope, chain.network.passphrase));
  console.log(`✓ paid: ${chain.link(paid.hash)}`);
} finally {
  server?.kill();
  rmSync(dir, { recursive: true });
}
