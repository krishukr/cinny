import assert from 'node:assert/strict';
import test from 'node:test';
import { isMobilePhone } from '../src/app/utils/user-agent.ts';

test('the phone-only sound guard does not also mute tablets or desktop browsers', () => {
  globalThis.window = { navigator: { userAgent: '' } };
  try {
    for (const [device, expected] of [
      ['iPhone; CPU iPhone OS 17_0 like Mac OS X', true],
      ['iPad; CPU OS 17_0 like Mac OS X', false],
      ['Macintosh; Intel Mac OS X 10_15_7', false],
    ]) {
      window.navigator.userAgent = `Mozilla/5.0 (${device}) AppleWebKit/605.1.15 Safari/605.1.15`;
      assert.equal(isMobilePhone(), expected, device);
    }
  } finally {
    delete globalThis.window;
  }
});
