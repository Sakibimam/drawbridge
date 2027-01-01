// The short answer about a coin must not say more than the checker knows.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { plainAnswer } from '../web/coins.js';

const say = (counts) => plainAnswer({ code: 'X', counts: { open: 0, capped: 0, delayed: 0, unknown: 0, ...counts } });

test('each kind of coin gets its own answer', () => {
  assert.deepEqual([{ open: 4 }, { capped: 1 }, { unknown: 2 }, {}].map((counts) => say(counts)[0]), ['open', 'capped', 'unknown', 'closed']);
  assert.match(say({})[1], /^Nobody can mint/);
});

test('ways that we cannot look into are always told', () => {
  for (const counts of [{ open: 1, unknown: 5 }, { capped: 1, unknown: 5 }, { unknown: 5 }]) assert.match(say(counts)[2], /5 (more|ways)/);
});

test('a limit is only promised when everything was read', () => {
  assert.match(say({ capped: 1, delayed: 1 })[1], /, with a limit or a wait/);
  assert.doesNotMatch(say({ capped: 1, unknown: 1 })[1], /, with a limit or a wait/);
});
