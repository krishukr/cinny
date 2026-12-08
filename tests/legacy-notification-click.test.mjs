import assert from 'node:assert/strict';
import test from 'node:test';
import { matchRoutes } from 'react-router-dom';
import {
  getAutomaticNotificationRecipient,
  getNotificationChoiceAccounts,
  LEGACY_NOTIFICATION_PATH,
  normalizeLegacyHashEntry,
  parseLegacyNotificationPath,
  parseStoredNotificationTarget,
  readLegacyNotificationTarget,
} from '../src/push/clickRoute.ts';

const alice = { userId: '@alice:example.org' };
const bob = { userId: '@bob:example.net' };
const roomId = '!room:example.org';
const eventId = '$message';
const legacy = { kind: 'legacy-notification', roomId, eventId };

test('accepts legacy room and event URLs, including URL-encoded and old base64 event IDs', () => {
  assert.deepEqual(parseLegacyNotificationPath(`/to/${roomId}/${eventId}`), legacy);
  assert.deepEqual(parseLegacyNotificationPath(`/to/${encodeURIComponent(roomId)}`), {
    kind: 'legacy-notification',
    roomId,
  });
  assert.deepEqual(parseLegacyNotificationPath(`/to/${roomId}/$chunk/more+`), {
    ...legacy,
    eventId: '$chunk/more+',
  });
  assert.deepEqual(
    parseLegacyNotificationPath(`/to/${encodeURIComponent(roomId)}/%24chunk%2Fmore%2B`),
    {
      ...legacy,
      eventId: '$chunk/more+',
    }
  );
  for (const path of [
    '/to/_',
    '/to//%24event',
    `/to/${roomId}/https://wrong.example/`,
    `/to/${roomId}/%bad`,
    '/home/',
  ]) {
    assert.equal(parseLegacyNotificationPath(path), undefined, path);
  }
});

test('legacy notification URLs outrank the generic space room route', () => {
  const routes = [
    { path: '/:spaceIdOrAlias/:roomIdOrAlias/:eventId?', id: 'space-room' },
    { path: LEGACY_NOTIFICATION_PATH, id: 'legacy' },
  ];
  for (const path of [
    `/to/${roomId}`,
    `/to/${roomId}/${eventId}`,
    `/to/${roomId}/%24id%2Fsegment`,
  ]) {
    assert.equal(matchRoutes(routes, path)?.at(-1)?.route.id, 'legacy');
  }
});

test('normalizes a physical legacy path to the hash basename in the same deployment', () => {
  const url = new URL(`https://web.example.org/team/chat/to/${roomId}/${eventId}`);
  assert.equal(
    normalizeLegacyHashEntry(url, '/team/chat/', 'internal')?.href,
    'https://web.example.org/team/chat/#/internal/to/!room%3Aexample.org/%24message'
  );
  const unrelated = new URL(`https://web.example.org/team/chat-other/to/${roomId}/${eventId}`);
  assert.equal(normalizeLegacyHashEntry(unrelated, '/team/chat/', 'internal'), undefined);
  const hash = new URL(`https://web.example.org/team/chat/to/${roomId}/${eventId}#/internal/home`);
  assert.equal(normalizeLegacyHashEntry(hash, '/team/chat/', 'internal'), undefined);
});

test('legacy system notifications carry only validated coordinates, never a purported recipient', () => {
  for (const type of ['m.room.message', 'm.sticker', 'm.room.encrypted']) {
    assert.deepEqual(
      readLegacyNotificationTarget({
        type,
        room_id: roomId,
        event_id: eventId,
        sender: alice.userId,
        recipient: bob.userId,
        content: { body: 'do not store this' },
        url: 'https://wrong.example/',
      }),
      legacy
    );
  }
  assert.equal(readLegacyNotificationTarget({ type: 'm.room.member', room_id: roomId }), undefined);
  assert.equal(
    readLegacyNotificationTarget({ type: 'm.sticker', room_id: roomId, event_id: 'invalid' }),
    undefined
  );
  assert.deepEqual(parseStoredNotificationTarget(legacy), legacy);
  assert.equal(parseStoredNotificationTarget({ ...legacy, roomId: 'invalid' }), undefined);
  assert.deepEqual(
    parseStoredNotificationTarget({ v: 1, recipient: alice.userId, roomId, eventId }),
    {
      v: 2,
      recipients: [alice.userId],
      roomId,
      eventId,
    }
  );
});

test('only a truly single signed-in account can open a legacy link without choosing', () => {
  assert.deepEqual(getNotificationChoiceAccounts([alice, bob], legacy, false), [alice, bob]);
  assert.equal(getAutomaticNotificationRecipient([alice, bob], legacy, 2), undefined);
  assert.equal(getAutomaticNotificationRecipient([alice], legacy, 1), alice.userId);
  assert.equal(getAutomaticNotificationRecipient([alice], legacy, 3), undefined);
  assert.equal(getAutomaticNotificationRecipient([], legacy, 0), undefined);
  assert.deepEqual(getNotificationChoiceAccounts([alice, alice, bob], legacy, true), [bob]);
  const current = { v: 2, recipients: [bob.userId], roomId, eventId };
  assert.deepEqual(getNotificationChoiceAccounts([alice, bob], current, false), []);
  assert.deepEqual(getNotificationChoiceAccounts([alice, bob], current, true), [bob]);
  assert.equal(getAutomaticNotificationRecipient([bob], current, 2), bob.userId);
});
