// npm run decide -- <rulebook> <key-file> approve|cancel <deposit>
// npm run decide -- <rulebook> <key-file> pause|resume|apply|stop
// npm run decide -- <rulebook> <key-file> limit <amount per day>
//
// The control room for the command line. Without a deposit number, look at
// `npm run decide -- <rulebook>`, which lists what waits.
import { Rulebook } from '../cosigner/rulebook.mjs';
import { stroops } from '../cosigner/policy.mjs';
import { Chain, units } from './chain.mjs';
import { keyFrom } from './keys.mjs';

const [contract, file, action, value] = process.argv.slice(2);
const ACTIONS = {
  approve: (book, key) => book.approve(key, value),
  cancel: (book, key) => book.cancel(key, value),
  release: (book, key) => book.release(key, value),
  pause: (book, key) => book.pause(key),
  resume: (book, key) => book.resume(key),
  apply: (book, key) => book.apply(key),
  stop: (book, key) => book.stop(key),
  limit: (book, key) => book.setLimit(key, stroops(value)),
};
/** The contract's own numbers, in words. */
const WHY = {
  305: 'The rulebook does not know this deposit',
  307: 'It is signed already and can still arrive',
  309: 'This key may not do that',
  310: 'It is not waiting for a decision',
  311: 'It does not fit the limit yet',
  312: 'All payouts are paused',
  313: 'The change has to wait longer',
  314: 'No change is waiting',
  315: 'The change waited too long. Propose it again.',
};

if (!contract || (action && !ACTIONS[action]) || (['approve', 'cancel', 'release', 'limit'].includes(action) && !value)) {
  console.error(`npm run decide -- <rulebook> [key-file ${Object.keys(ACTIONS).join('|')} [deposit or amount]]`);
  process.exit(1);
}
try {
  const chain = new Chain('testnet');
  const book = new Rulebook(chain, contract);
  if (action) {
    const { hash } = await ACTIONS[action](book, keyFrom(file));
    console.log(`Done: ${chain.link(hash)}`);
  }
  const [room, paused, list] = await Promise.all([book.room(), book.paused(), book.all()]);
  console.log(`${units(room.room)} can leave now, ${units(room.used)} of ${units(room.limit)} used${paused ? '. All payouts are paused.' : '.'}`);
  const waiting = list.filter((one) => one.state.name === 'Held');
  for (const one of waiting) console.log(`Waits: ${units(one.amount)} to ${one.to}\n  deposit ${one.deposit}`);
  if (!waiting.length) console.log('Nothing waits for a decision.');
} catch (error) {
  console.error(WHY[error.code] ?? error.message);
  process.exit(1);
}
