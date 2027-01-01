// The website may only talk to the servers that vercel.json names. A server that
// is missing there works on our computers and fails online.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';

const root = new URL('..', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const { headers, outputDirectory } = JSON.parse(read('vercel.json'));
const policy = headers.flatMap((one) => one.headers).find(({ key }) => key === 'Content-Security-Policy').value;

test('every server of Stellar that the page asks is allowed', () => {
  const [, networks] = read('tools/chain.mjs').split('NETWORKS');
  const servers = networks.slice(0, networks.indexOf('\n};')).match(/https:\/\/[\w.-]+/g);
  assert.ok(servers.length > 6);
  servers.push('https://api.stellar.expert', 'https://api.axelarscan.io', 'https://testnet.api.axelarscan.io', JSON.parse(read('deployments/evm.json')).rpc);
  for (const server of servers) assert.ok(policy.includes(server), `${server} is missing in vercel.json`);
});

test('the token checker may start its WebAssembly', () => {
  assert.match(policy, /script-src 'self' 'wasm-unsafe-eval';/);
});

test('no page has code or styles inside, because the policy refuses them', () => {
  assert.equal(outputDirectory, 'web/dist');
  for (const page of readdirSync(new URL('web', root)).filter((name) => name.endsWith('.html'))) {
    assert.doesNotMatch(read(`web/${page}`), /<script(?![^>]*src=)|<style|\son\w+=|\sstyle=/, page);
  }
});
