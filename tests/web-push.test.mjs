import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canRestoreLegacyWebPush,
  createWebPusher,
  getWebPushNotification,
  isWebPusher,
  parseWebPushConfig,
  readLegacyWebPush,
  WEB_PUSH_NOTIFICATION,
} from '../src/push/webPush.ts';

const config = {
  pushNotifyUrl: 'https://push.example.org/_matrix/push/v1/notify',
  vapidPublicKey: Buffer.concat([Buffer.from([4]), Buffer.alloc(64)]).toString('base64url'),
  webPushAppID: 'org.example.cinny.web',
};
const subscription = {
  endpoint: 'https://delivery.example.org/subscription',
  keys: { p256dh: 'public-key', auth: 'auth-secret' },
};

test('only accepts a complete HTTPS gateway configuration', () => {
  assert.deepEqual(parseWebPushConfig(config), config);
  assert.equal(parseWebPushConfig(null), undefined);
  assert.equal(
    parseWebPushConfig({ ...config, pushNotifyUrl: 'http://push.example.org' }),
    undefined
  );
  assert.equal(parseWebPushConfig({ ...config, vapidPublicKey: 'invalid' }), undefined);
  assert.equal(parseWebPushConfig({ ...config, webPushAppID: '' }), undefined);
});

test('registers with append so another account can keep its pusher on the same subscription', () => {
  const pusher = createWebPusher(config, subscription, 'en');
  assert.equal(pusher.append, true);
  assert.equal(pusher.pushkey, subscription.keys.p256dh);
  assert.deepEqual(pusher.data, {
    url: config.pushNotifyUrl,
    endpoint: subscription.endpoint,
    auth: subscription.keys.auth,
    events_only: true,
  });
  assert.equal(isWebPusher(pusher, config, subscription), true);
  assert.equal(isWebPusher({ ...pusher, kind: 'email' }, config, subscription), false);
  assert.equal(isWebPusher({ ...pusher, app_id: 'other' }, config, subscription), false);
  assert.equal(isWebPusher({ ...pusher, pushkey: 'other' }, config, subscription), false);
  assert.throws(() => createWebPusher(config, { keys: {} }, 'en'), /incomplete/);
});

test('records only explicit legacy opt-ins without copying the subscription auth secret', () => {
  assert.equal(readLegacyWebPush({ usePushNotifications: false }, subscription), undefined);
  assert.equal(readLegacyWebPush({ usePushNotifications: true }, null), undefined);
  assert.deepEqual(readLegacyWebPush({ usePushNotifications: true }, subscription), {
    endpoint: subscription.endpoint,
    pushkey: subscription.keys.p256dh,
  });
});

test('restores only with the old opt-in, permission, original browser subscription and VAPID key', () => {
  const key = Uint8Array.from(Buffer.from(config.vapidPublicKey, 'base64url')).buffer;
  const legacy = readLegacyWebPush({ usePushNotifications: true }, subscription);
  assert.equal(canRestoreLegacyWebPush(legacy, subscription, key, config, 'granted'), true);
  assert.equal(canRestoreLegacyWebPush(null, subscription, key, config, 'granted'), false);
  assert.equal(canRestoreLegacyWebPush(legacy, subscription, key, config, 'denied'), false);
  assert.equal(
    canRestoreLegacyWebPush(legacy, subscription, new ArrayBuffer(65), config, 'granted'),
    false
  );
  assert.equal(
    canRestoreLegacyWebPush(
      legacy,
      { ...subscription, endpoint: 'https://other.example' },
      key,
      config,
      'granted'
    ),
    false
  );
  assert.equal(
    canRestoreLegacyWebPush(
      legacy,
      { ...subscription, keys: { ...subscription.keys, p256dh: 'other' } },
      key,
      config,
      'granted'
    ),
    false
  );
});

test('shows plain message text with sender and room, without using formatted HTML', () => {
  assert.deepEqual(
    getWebPushNotification({
      type: 'm.room.message',
      sender_display_name: 'Alice',
      room_name: 'General',
      content: { body: '你好！\nHello!', formatted_body: '<b>different text</b>' },
    }),
    { title: 'Alice in General', body: '你好！\nHello!' }
  );
  assert.deepEqual(
    getWebPushNotification({ type: 'm.room.message', content: { body: 'An anonymous preview' } }),
    { title: 'New Cinny message', body: 'An anonymous preview' }
  );
});

test('shows sticker text and does not repeat the sender name in a DM title', () => {
  assert.deepEqual(
    getWebPushNotification({
      type: 'm.sticker',
      sender_display_name: 'Alice',
      room_name: 'Alice',
      content: { body: 'Waving cat' },
    }),
    { title: 'Alice', body: 'Waving cat' }
  );
  assert.deepEqual(
    getWebPushNotification({ type: 'm.sticker', room_name: 'General', content: { body: 42 } }),
    { title: 'General', body: 'New sticker' }
  );
});

test('shows invitation details for both supported membership formats', () => {
  assert.deepEqual(
    getWebPushNotification({
      type: 'm.room.member',
      membership: 'invite',
      sender_display_name: 'Alice',
      room_name: 'General',
    }),
    { title: 'New Cinny invitation', body: 'Alice invites you to General' }
  );
  assert.deepEqual(
    getWebPushNotification({
      type: 'm.room.member',
      sender_display_name: 'Alice',
      content: { membership: 'invite' },
    }),
    { title: 'New Cinny invitation', body: 'Invitation from Alice' }
  );
});

test('does not display payload content for encrypted, unknown or count-only events', () => {
  const content = { body: 'unexpected text', ciphertext: 'encrypted bytes' };
  assert.deepEqual(getWebPushNotification({ type: 'm.room.encrypted', content }), {
    title: 'New encrypted Cinny message',
  });
  assert.deepEqual(getWebPushNotification({ type: 'unknown', content }), {
    title: 'New Cinny notification',
  });
  assert.deepEqual(getWebPushNotification({ counts: { unread: 10 }, content }), {
    title: 'New Cinny notification',
  });
  assert.deepEqual(getWebPushNotification(undefined), { title: 'New Cinny notification' });
});

test('built worker sends previews to the notification UI, not to click data', async () => {
  const scope = 'https://web.example.org/chat/';
  const events = new Map();
  const shown = [];
  const opened = [];
  const windows = [{ url: `${scope}home/`, focus: () => assert.fail('wrong account tab') }];
  globalThis.self = {
    addEventListener: (type, listener) => events.set(type, listener),
    registration: {
      scope,
      showNotification: async (...args) => shown.push(args),
    },
    clients: {
      matchAll: async () => windows,
      openWindow: async (url) => opened.push(url),
    },
  };
  try {
    await import('../dist/sw.js');
    assert.equal(typeof events.get('fetch'), 'function');
    assert.equal(typeof events.get('message'), 'function');
    let pending;
    const waitUntil = (promise) => {
      pending = promise;
    };
    events.get('push')({
      data: {
        json: () => {
          throw new SyntaxError('invalid push payload');
        },
      },
      waitUntil,
    });
    await pending;
    assert.deepEqual(shown, [
      [
        'New Cinny notification',
        {
          icon: `${scope}public/android/android-chrome-192x192.png`,
          data: { type: WEB_PUSH_NOTIFICATION },
        },
      ],
    ]);
    events.get('push')({
      data: {
        json: () => ({
          type: 'm.room.message',
          sender_display_name: 'Alice',
          room_name: 'General',
          content: { body: 'Hello from the homeserver' },
        }),
      },
      waitUntil,
    });
    await pending;
    assert.deepEqual(shown[1], [
      'Alice in General',
      {
        body: 'Hello from the homeserver',
        icon: `${scope}public/android/android-chrome-192x192.png`,
        data: { type: WEB_PUSH_NOTIFICATION },
      },
    ]);
    let closes = 0;
    const notification = {
      data: shown[1][1].data,
      close: () => {
        closes += 1;
      },
    };
    events.get('notificationclick')({ notification, waitUntil });
    await pending;
    assert.deepEqual(opened, [scope]);

    let focused = false;
    windows.push({
      url: scope,
      focus: async () => {
        focused = true;
      },
    });
    events.get('notificationclick')({ notification, waitUntil });
    await pending;
    assert.equal(focused, true);
    assert.equal(closes, 2);
    assert.deepEqual(opened, [scope]);
  } finally {
    delete globalThis.self;
  }
});
