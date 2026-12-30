// npm run cosigner -- settings.json key-file
//
// The co-signer as a small server that a bridge can run or have run for it.
// It gets a payout that the bridge signed and gives back the second signature,
// or says why not.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { Asset } from '@stellar/stellar-sdk';
import { Chain, NETWORKS } from '../tools/chain.mjs';
import { keyFrom } from '../tools/keys.mjs';
import { Cosigner } from './cosigner.mjs';
import { StellarDeposits } from './deposits.mjs';
import { Rulebook } from './rulebook.mjs';
import { readWallet, spenders, weakSpots } from './wallet.mjs';

/** A signed payout is far smaller than this. */
const MAX_BODY = 8_192;
const MAX_WAITING = 50;

/** Builds a co-signer from settings, and refuses settings that protect nothing. */
export async function fromSettings(settings, key, report) {
  if (!NETWORKS[settings.network]?.test) throw new Error('The co-signer has not been audited and runs on test networks only');
  const chain = new Chain(settings.network);
  const rulebook = new Rulebook(chain, settings.rulebook);
  const [code, issuer] = settings.asset.split(':');
  const asset = new Asset(code, issuer);
  const config = await rulebook.config();
  const wrong = [];
  if (!await rulebook.genuine()) wrong.push('The rulebook runs code that we do not know');
  if (config.wallet !== settings.wallet) wrong.push('The rulebook belongs to another wallet');
  if (config.cosigner !== key.publicKey()) wrong.push('The rulebook names another co-signer');
  if (config.token !== asset.contractId(chain.network.passphrase)) wrong.push('The rulebook is for another asset');
  wrong.push(...weakSpots(await readWallet(chain, settings.wallet), {
    wallet: settings.wallet, cosigner: key.publicKey(), backup: settings.backup,
  }));
  const { open } = await spenders(chain, settings.wallet, asset);
  for (const spender of open) wrong.push(`${spender} may spend from the wallet without its signature`);
  if (wrong.length) throw new Error(`Not safe to start:\n- ${wrong.join('\n- ')}`);
  const { network, vault, asset: far } = settings.deposits;
  return new Cosigner({
    chain,
    key,
    wallet: settings.wallet,
    asset,
    rulebook,
    deposits: new StellarDeposits(new Chain(network), { vault, asset: far }),
    report,
  });
}

async function read(request) {
  let text = '';
  for await (const part of request) {
    text += part;
    if (text.length > MAX_BODY) return undefined;
  }
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export function serve(cosigner) {
  let waiting = 0;
  return createServer(async (request, response) => {
    const answer = (status, body) => {
      response.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      response.end(JSON.stringify(body));
    };
    if (request.method === 'GET' && request.url === '/') {
      return answer(200, { wallet: cosigner.wallet, rulebook: cosigner.rulebook.contract, cosigner: cosigner.key.publicKey() });
    }
    if (request.method !== 'POST' || request.url !== '/payouts') return answer(404, { error: 'Send payouts to POST /payouts' });
    if (waiting >= MAX_WAITING) return answer(503, { error: 'Too many payouts are waiting. Try again in a moment.' });
    waiting += 1;
    try {
      const body = await read(request);
      if (typeof body?.envelope !== 'string') return answer(400, { error: 'Send {"envelope": "<signed transaction>"}' });
      const result = await cosigner.sign(body.envelope);
      return answer(result.status === 'held' ? 202 : 200, result);
    } catch (error) {
      if (error.name === 'No') return answer(403, { status: 'refused', code: error.code, reason: error.message });
      // Nothing about the inside goes out. Without an answer nothing is signed.
      console.error(error.message);
      return answer(503, { status: 'unknown', error: 'The check could not be finished, so nothing was signed. Try again.' });
    } finally {
      waiting -= 1;
    }
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [settings, key] = process.argv.slice(2);
  if (!settings || !key) {
    console.error('npm run cosigner -- settings.json key-file');
    process.exit(1);
  }
  try {
    const { host = '127.0.0.1', port = 8787, ...rest } = JSON.parse(readFileSync(settings, 'utf8'));
    const log = ({ status, code, payout }) => console.log(new Date().toISOString(), status, code ?? '', payout?.to ?? '', payout?.amount ?? '');
    const cosigner = await fromSettings(rest, keyFrom(key), log);
    serve(cosigner).listen(port, host, () => console.log(`Co-signer for ${rest.wallet} on http://${host}:${port}`));
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
