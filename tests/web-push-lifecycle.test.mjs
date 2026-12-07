import assert from 'node:assert/strict';
import test from 'node:test';
import {
  browserPushStatus,
  deletePushers,
  finishWebPushRegistration,
  replaceBrowserSubscription,
  toPusherRemoval,
} from '../src/push/lifecycle.ts';

const old = { app_id: 'org.example.cinny.web', pushkey: 'old-browser-key' };
const current = { ...old, pushkey: 'current-browser-key' };
const email = { app_id: 'm.email', pushkey: 'alice@example.invalid' };

test('missing or expired subscriptions remain repairable without being shown as healthy', () => {
  assert.equal(browserPushStatus(undefined, [], false), 'disabled');
  assert.equal(browserPushStatus(undefined, [old], false), 'needs-repair');
  assert.equal(browserPushStatus(current, [current], false), 'needs-repair');
  assert.equal(browserPushStatus(current, [current], true), 'enabled');
  assert.equal(browserPushStatus(current, [current, old], true), 'needs-cleanup');
});

test('reset removes exact app and key pairs, reports partial failure and skips duplicates', async () => {
  const removed = [];
  const failed = await deletePushers([old, email, current, { ...old }], async (pusher) => {
    removed.push(toPusherRemoval(pusher));
    if (pusher === email) throw new Error('temporary error');
  });
  assert.deepEqual(removed, [
    { kind: null, ...old },
    { kind: null, ...email },
    { kind: null, ...current },
  ]);
  assert.deepEqual(failed, [email]);
});

test('replacing a pusher preserves the new key and retains only failed stale keys', async () => {
  const stale = { ...old, pushkey: 'another-stale-key' };
  const snapshots = [];
  const failed = await finishWebPushRegistration(
    current,
    [old, current, stale],
    (pushers) => snapshots.push(pushers),
    async (pushers) => {
      assert.deepEqual(snapshots, [[current, old, stale]]);
      assert.deepEqual(pushers, [old, stale]);
      return [old];
    }
  );
  assert.deepEqual(failed, [old]);
  assert.deepEqual(snapshots, [
    [current, old, stale],
    [current, old],
  ]);
});

test('replacement never unsubscribes from a subscription shared with another local account', async () => {
  const calls = [];
  const active = {
    unsubscribe: async () => {
      calls.push('unsubscribe');
      return true;
    },
  };
  const subscribe = async () => {
    calls.push('subscribe');
    return active;
  };

  await assert.rejects(replaceBrowserSubscription(active, true, subscribe), /other local accounts/);
  assert.deepEqual(calls, []);
  await replaceBrowserSubscription(null, true, subscribe);
  assert.deepEqual(calls.splice(0), ['subscribe']);
  await replaceBrowserSubscription(active, false, subscribe);
  assert.deepEqual(calls, ['unsubscribe', 'subscribe']);
});

test('recreate reports browser refusal and does not attempt a second subscribe', async () => {
  await assert.rejects(
    replaceBrowserSubscription({ unsubscribe: async () => false }, false, async () =>
      assert.fail('unexpected subscribe')
    ),
    /could not remove/
  );
});
