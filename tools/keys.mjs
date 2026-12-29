import { readFileSync } from 'node:fs';
import { Keypair } from '@stellar/stellar-sdk';

/** Keys come from files, never from arguments, which other programs can see. */
export function keyFrom(path) {
  if (!path) throw new Error('Name a file that holds the secret key');
  return Keypair.fromSecret(readFileSync(path, 'utf8').trim());
}
