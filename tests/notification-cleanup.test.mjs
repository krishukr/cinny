import assert from 'node:assert/strict';
import test from 'node:test';
import { getAppBadgeUpdate, updateAppBadge } from '../src/push/appBadge.ts';
import {
  areNotificationCountsClear,
  clearReadMessageNotifications,
} from '../src/push/notificationCleanup.ts';

const alice = '@alice:example.org';
const bob = '@bob:example.org';
const cutoff = 1000;

function makeRegistration({ available = true } = {}) {
  const visible = new Map();
  const closed = [];
  const shown = [];
  const add = (tag, recipients, options = {}) => {
    const { displayedAt = 10, ...extra } = options;
    visible.set(tag, {
      tag,
      title: 'Title',
      body: 'Message',
      icon: '/icon.png',
      data: {
        type: 'cinny-web-push',
        kind: 'message',
        displayedAt,
        v: 2,
        recipients,
        roomId: '!room:example.org',
        eventId: `$${tag || 'untagged'}`,
      },
      ...extra,
      close() {
        closed.push(tag);
        visible.delete(tag);
      },
    });
  };
  const registration = {
    scope: 'https://web.example.org/',
    getNotifications: async ({ tag } = {}) =>
      tag ? [...visible.values()].filter((n) => n.tag === tag) : [...visible.values()],
    showNotification: async (title, options) => {
      shown.push({ title, ...options });
      add(options.tag, options.data.recipients, { ...options, title });
    },
  };
  const locks = {
    request: async (_key, options, action) => {
      assert.equal(options.ifAvailable, true);
      return action(available ? {} : null);
    },
  };
  return { visible, registration, locks, add, closed, shown };
}

test('only the last active account can publish its badge; no account clears it', async () => {
  assert.equal(getAppBadgeUpdate(alice, bob, 9), undefined);
  assert.equal(getAppBadgeUpdate(bob, bob, undefined), undefined);
  assert.equal(getAppBadgeUpdate(bob, bob, 9), 9);
  assert.equal(getAppBadgeUpdate(undefined, bob, 9), 0);

  const calls = [];
  const api = {
    setAppBadge: async (count) => calls.push(count),
    clearAppBadge: async () => calls.push('clear'),
  };
  await updateAppBadge(api, 9);
  await updateAppBadge(api, 0);
  await updateAppBadge({ setAppBadge: api.setAppBadge }, 0);
  await updateAppBadge({}, 9);
  await updateAppBadge({ setAppBadge: () => Promise.reject(new Error('denied')) }, 9);
  await updateAppBadge(api, -1);
  assert.deepEqual(calls, [9, 'clear', 0]);
});

test('both room and thread notification counts, including highlights, must be clear', () => {
  assert.equal(areNotificationCountsClear([], []), true);
  assert.equal(areNotificationCountsClear([{ unread: { notification_count: 1 } }], []), false);
  assert.equal(areNotificationCountsClear([], [{ unread: { highlight_count: 1 } }]), false);
  assert.equal(
    areNotificationCountsClear([{ unread: {} }], [{ unread: { notification_count: 0 } }]),
    true
  );
});

test('read cleanup only closes older messages identified for the account, not newer messages or invitations', async () => {
  const { registration, locks, add, closed, visible } = makeRegistration();
  add('alice-read', [alice]);
  add('bob', [bob]);
  add('new', [alice], { displayedAt: cutoff });
  add('no-metadata', [alice], { data: { type: 'cinny-web-push' } });
  add('invite', [alice]);
  delete visible.get('invite').data.kind;
  await clearReadMessageNotifications(registration, locks, alice, cutoff, () => true);
  assert.deepEqual(closed, ['alice-read']);
  assert.deepEqual([...visible.keys()], ['bob', 'new', 'no-metadata', 'invite']);
});

test('read cleanup silently removes only the read recipient from a grouped alert', async () => {
  const { registration, locks, add, shown, closed, visible } = makeRegistration();
  add('group', [alice, bob], { body: 'Message\n\nReceived by 2 accounts' });
  await clearReadMessageNotifications(registration, locks, alice, cutoff, () => true);
  assert.equal(shown.length, 1);
  assert.equal(shown[0].tag, 'group');
  assert.equal(shown[0].silent, true);
  assert.equal(shown[0].body, 'Message');
  assert.deepEqual(shown[0].data.recipients, [bob]);
  assert.equal(shown[0].data.displayedAt, 10);
  assert.deepEqual(closed, []);
  await clearReadMessageNotifications(registration, locks, bob, cutoff, () => true);
  assert.equal(visible.size, 0);
  assert.deepEqual(closed, ['group']);
});

test('cleanup leaves a busy tag and a session with new unread messages intact', async () => {
  const busy = makeRegistration({ available: false });
  busy.add('locked', [alice, bob]);
  await clearReadMessageNotifications(busy.registration, busy.locks, alice, cutoff, () => true);
  assert.deepEqual(busy.closed, []);
  assert.deepEqual(busy.shown, []);
  const nowUnread = makeRegistration();
  nowUnread.add('new-count', [alice]);
  let calls = 0;
  await clearReadMessageNotifications(
    nowUnread.registration,
    nowUnread.locks,
    alice,
    cutoff,
    () => {
      calls += 1;
      return calls <= 2;
    }
  );
  assert.deepEqual(nowUnread.closed, []);
  assert.deepEqual(nowUnread.shown, []);
});
