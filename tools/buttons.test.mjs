import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

// A press before the code of a page has loaded would do nothing, and nobody would know why.
for (const page of ['index', 'proof', 'token']) {
  test(`the buttons of ${page}.html are off until its code has loaded`, () => {
    const html = readFileSync(new URL(`../web/${page}.html`, import.meta.url), 'utf8');
    const buttons = html.match(/<button[^>]*>/g);
    assert.ok(buttons.length);
    for (const one of buttons) assert.match(one, /^<button disabled/);
  });
}
