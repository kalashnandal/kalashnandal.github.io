import test from 'node:test';
import assert from 'node:assert/strict';
import { readMapsKey } from '../config.mjs';

test('reads the existing sibling page without executing it or caching the key', async () => {
  const seen = [];
  const key = await readMapsKey(async (url, options) => {
    seen.push({url, options});
    return {ok:true,text:async () => '<script>boot({key: "fixture-browser-key", v: "weekly"})</script>'};
  });
  assert.equal(key, 'fixture-browser-key');
  assert.ok(seen[0].url.pathname.endsWith('/never-again/index.html'));
  assert.deepEqual(seen[0].options, {cache:'no-store',credentials:'same-origin'});
});

test('rejects missing configuration and failed responses', async () => {
  for (const response of [{ok:false}, {ok:true,text:async () => '<html>No Maps config</html>'}]) {
    await assert.rejects(readMapsKey(async () => response), /configuration could not be loaded/);
  }
});

test('never echoes server errors that could contain a key or request URL', async () => {
  await assert.rejects(readMapsKey(async () => {throw new Error('key=PRIVATE_TEST_VALUE');}), (error) => {
    assert.doesNotMatch(error.message, /PRIVATE_TEST_VALUE/);
    return true;
  });
});
