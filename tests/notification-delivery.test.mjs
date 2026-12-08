import assert from 'node:assert/strict';
import test from 'node:test';
import { usesBackgroundNotifications } from '../src/push/notificationChannel.ts';
import {
  getLiveNotificationEvents,
  matchesBackgroundNotification,
  matchesLiveNotification,
} from '../src/push/desktopPreview.ts';

const alice = '@alice:example.org';
const bob = '@bob:example.org';
const room = '!one:example.org';
const otherRoom = '!two:example.org';

const message = (id, extra) => ({
  event_id: id,
  sender: bob,
  type: 'm.room.message',
  content: { body: 'Hello' },
  ...extra,
});

const live = getLiveNotificationEvents(
  {
    rooms: {
      join: {
        [room]: {
          timeline: {
            events: [
              message('$message'),
              message('$sticker', { type: 'm.sticker' }),
              message('$encrypted', { type: 'm.room.encrypted' }),
              message('$own', { sender: alice }),
              message('$state', { state_key: '' }),
              message('$reaction', { type: 'm.reaction' }),
            ],
          },
        },
        [otherRoom]: { timeline: { limited: true, events: [message('$backfill')] } },
        '!count-only:example.org': { unread_notifications: { notification_count: 1 } },
      },
    },
  },
  alice
);

test('only a usable registration or this account’s pending known opt-in defers desktop delivery', () => {
  assert.equal(usesBackgroundNotifications(true, 'enabled', false), true);
  assert.equal(usesBackgroundNotifications(true, 'needs-cleanup', true), true);
  assert.equal(usesBackgroundNotifications(true, 'disabled', true), false);
  assert.equal(usesBackgroundNotifications(true, 'needs-repair', true), false);
  assert.equal(usesBackgroundNotifications(true, undefined, true), true);
  assert.equal(usesBackgroundNotifications(true, undefined, false), false);
  assert.equal(usesBackgroundNotifications(false, 'enabled', true), false);
});

test('desktop candidates exclude history gaps, self messages, state and count-only updates', () => {
  assert.deepEqual(live, new Map([[room, new Set(['$message', '$sticker', '$encrypted'])]]));
  assert.deepEqual(getLiveNotificationEvents({}, alice), new Map());
});

test('only uses a preview backed by a matching unread homeserver notification', () => {
  const info = { room_id: room, event: message('$message'), read: false };
  const eligible = new Set([room]);
  assert.equal(matchesLiveNotification(info, live, eligible), true);
  assert.equal(matchesLiveNotification({ ...info, read: true }, live, eligible), false);
  assert.equal(matchesLiveNotification(info, live, new Set()), false);
  assert.equal(
    matchesLiveNotification({ ...info, room_id: otherRoom }, live, new Set([otherRoom])),
    false
  );
  assert.equal(
    matchesLiveNotification({ ...info, event: message('$some-other') }, live, eligible),
    false
  );
});

test('only a visible push with the same recipient, room and event can cover a page notification', () => {
  const data = {
    type: 'cinny-web-push',
    v: 2,
    roomId: room,
    eventId: '$message',
    recipients: [alice],
  };
  assert.equal(matchesBackgroundNotification(data, alice, room, '$message'), true);
  assert.equal(matchesBackgroundNotification(data, bob, room, '$message'), false);
  assert.equal(
    matchesBackgroundNotification({ ...data, recipients: [alice, bob] }, bob, room, '$message'),
    true
  );
  assert.equal(matchesBackgroundNotification(data, alice, otherRoom, '$message'), false);
  assert.equal(matchesBackgroundNotification(data, alice, room, '$other'), false);
  assert.equal(
    matchesBackgroundNotification({ ...data, eventId: undefined }, alice, room, '$message'),
    false
  );
  assert.equal(
    matchesBackgroundNotification({ ...data, type: 'other' }, alice, room, '$message'),
    false
  );
});
