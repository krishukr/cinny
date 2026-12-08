import assert from 'node:assert/strict';
import test from 'node:test';
import { getSyncPresence, readUserPresence } from '../src/client/presence.ts';

const receivedAt = Date.UTC(2025, 7, 14, 10, 30);

test('sync reports online while focused and unavailable otherwise', () => {
  assert.equal(getSyncPresence(true), 'online');
  assert.equal(getSyncPresence(false), 'unavailable');
});

test('presence keeps the status message and anchors last activity to receipt time', () => {
  const content = { presence: 'unavailable', last_active_ago: 300_000, status_msg: 'In a call' };
  assert.deepEqual(readUserPresence(content, receivedAt), {
    presence: 'unavailable',
    status: 'In a call',
    active: false,
    lastActiveTs: receivedAt - 300_000,
  });
  assert.equal(
    readUserPresence({ ...content, last_active_ago: 0 }, receivedAt).lastActiveTs,
    receivedAt
  );
});

test('missing, legacy or invalid activity ages do not imply a last-seen time', () => {
  assert.equal(
    readUserPresence({ presence: 'offline', last_active_ago: 5_000 }).lastActiveTs,
    undefined
  );
  for (const age of [undefined, null, -1, NaN, Infinity, '5000', receivedAt]) {
    assert.equal(
      readUserPresence({ presence: 'offline', last_active_ago: age }, receivedAt).lastActiveTs,
      undefined
    );
  }
  assert.equal(readUserPresence(undefined, receivedAt), undefined);
  assert.equal(readUserPresence({}, receivedAt), undefined);
});
