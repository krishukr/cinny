import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canRestoreLegacyWebPush,
  createWebPusher,
  getWebPushNotification,
  isWebPusher,
  parseWebPushConfig,
  readLegacyWebPush,
  updateWebPusherRecipient,
  WEB_PUSH_NOTIFICATION,
} from '../src/push/webPush.ts';
import {
  getPushClickUrl,
  matchPushRecipient,
  matchPushRecipients,
  parsePushClickTarget,
  parsePushRoute,
  PUSH_CLICK_MESSAGE,
  PUSH_ROUTE_FIELD,
  readPushPayloadRoute,
  toPushClickTarget,
} from '../src/push/clickRoute.ts';
import { showForegroundNotification } from '../src/push/foregroundNotification.ts';

const alice = '@alice:example.org';
const bob = '@bob:example.org';
const room = '!room:example.org';
const eventId = '$event';
const eventRoute = { v: 1, recipient: alice, roomId: room, eventId };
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
  assert.deepEqual(parseWebPushConfig(config), { ...config, clickRouting: true });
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

test('adds each account MXID by default and honors an explicit opt-out', () => {
  const enabled = { ...config, clickRouting: true };
  const disabled = { ...config, clickRouting: false };
  assert.deepEqual(parseWebPushConfig(enabled), enabled);
  assert.deepEqual(parseWebPushConfig(disabled), disabled);
  assert.deepEqual(parseWebPushConfig({ ...config, clickRouting: 'invalid' }), disabled);
  assert.equal(
    createWebPusher(disabled, subscription, 'en', alice).data.default_payload,
    undefined
  );
  const pusherA = createWebPusher(config, subscription, 'en', alice);
  const pusherB = createWebPusher(enabled, subscription, 'en', bob);
  assert.equal(pusherA.pushkey, pusherB.pushkey);
  assert.deepEqual(pusherA.data.default_payload, {
    [PUSH_ROUTE_FIELD]: { v: 1, recipient: alice },
  });
  assert.deepEqual(pusherB.data.default_payload, { [PUSH_ROUTE_FIELD]: { v: 1, recipient: bob } });
});

test('enriches an existing pusher in place, once, without losing its settings', () => {
  const existing = createWebPusher(config, subscription, 'en');
  existing.data.default_payload = { custom: 'keep' };
  const update = updateWebPusherRecipient(config, existing, subscription, alice);
  assert.deepEqual(update, {
    ...existing,
    data: {
      ...existing.data,
      default_payload: { custom: 'keep', [PUSH_ROUTE_FIELD]: { v: 1, recipient: alice } },
    },
  });
  assert.equal(updateWebPusherRecipient(config, update, subscription, alice), undefined);
  assert.equal(
    updateWebPusherRecipient(
      config,
      existing,
      { ...subscription, endpoint: 'https://another.example/' },
      alice
    ),
    undefined
  );
  assert.equal(
    updateWebPusherRecipient({ ...config, clickRouting: false }, existing, subscription, alice),
    undefined
  );
});

test('only routes a valid versioned recipient and a uniquely matched signed-in account', () => {
  const payload = {
    [PUSH_ROUTE_FIELD]: { recipient: alice, v: 1, eventId: '$not-from-homeserver' },
    room_id: room,
    event_id: eventId,
    sender: bob,
    content: { body: 'not routing data' },
  };
  assert.deepEqual(readPushPayloadRoute(payload), eventRoute);
  assert.deepEqual(readPushPayloadRoute({ ...payload, room_id: '#alias:example.org' }), {
    v: 1,
    recipient: alice,
  });
  assert.deepEqual(readPushPayloadRoute({ ...payload, event_id: 'bad' }), {
    v: 1,
    recipient: alice,
    roomId: room,
  });
  assert.equal(
    readPushPayloadRoute({ ...payload, [PUSH_ROUTE_FIELD]: { v: 2, recipient: alice } }),
    undefined
  );
  assert.equal(
    readPushPayloadRoute({ sender: alice, room_id: room, event_id: eventId }),
    undefined
  );
  assert.equal(parsePushRoute({ recipient: 'https://example.org', v: 1 }), undefined);
  const account = { userId: alice, deviceId: 'a' };
  assert.equal(matchPushRecipient([{ userId: bob }, account], alice), account);
  assert.equal(matchPushRecipient([{ userId: bob }], alice), undefined);
  assert.equal(matchPushRecipient([account, { ...account, deviceId: 'b' }], alice), undefined);
});

test('reads legacy single-recipient data and filters grouped clicks to actual, unambiguous sessions', () => {
  const single = { v: 2, recipients: [alice], roomId: room, eventId };
  assert.deepEqual(parsePushClickTarget(eventRoute), single);
  const grouped = { ...single, recipients: [alice, bob] };
  assert.deepEqual(parsePushClickTarget({ ...grouped, recipients: [alice, bob, alice] }), grouped);
  assert.equal(parsePushClickTarget({ ...grouped, eventId: undefined }), undefined);
  assert.equal(
    parsePushClickTarget({ ...grouped, recipients: [alice, 'not a Matrix ID'] }),
    undefined
  );
  assert.equal(parsePushClickTarget({ ...grouped, v: 3 }), undefined);
  const sessionA = { userId: alice, deviceId: 'a' };
  const sessionB = { userId: bob, deviceId: 'b' };
  const other = { userId: '@charlie:example.org' };
  assert.deepEqual(matchPushRecipients([sessionA, sessionB, other], grouped), [sessionA, sessionB]);
  assert.deepEqual(matchPushRecipients([sessionB, other], grouped), [sessionB]);
  assert.deepEqual(
    matchPushRecipients([sessionA, { ...sessionA, deviceId: 'second' }, other], grouped),
    []
  );
});

test('cold click URL uses only an opaque one-time handle and the SW subdirectory', () => {
  const id = '1234567890abcdef1234567890abcdef';
  assert.equal(
    getPushClickUrl('https://web.example.org/chat/', id),
    `https://web.example.org/chat/?cinny-push=${id}`
  );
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
  const windows = [
    { url: `${scope}home/`, focused: true, focus: () => assert.fail('wrong account tab') },
  ];
  let windowChecks = 0;
  globalThis.self = {
    addEventListener: (type, listener) => events.set(type, listener),
    registration: {
      scope,
      showNotification: async (...args) => shown.push(args),
    },
    clients: {
      matchAll: async () => {
        windowChecks += 1;
        return windows;
      },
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
    assert.equal(windowChecks, 0, 'push delivery must not depend on focused pages');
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

    const probes = [];
    const received = [];
    let aliceFocused = false;
    windows[0] = {
      url: `${scope}home/`,
      postMessage: (msg, [port]) => {
        probes.push(msg);
        assert.equal(msg.probe, true, 'another account must not receive the event target');
        port.postMessage(false);
        port.close();
      },
      focus: () => assert.fail('wrong account tab'),
    };
    windows.push({
      url: `${scope}direct/`,
      postMessage: (msg, [port]) => {
        assert.equal(msg.type, PUSH_CLICK_MESSAGE);
        if (!msg.probe) received.push(msg.route);
        port.postMessage(true);
        port.close();
      },
      focus: async () => {
        aliceFocused = true;
      },
    });
    events.get('push')({
      data: {
        json: () => ({
          [PUSH_ROUTE_FIELD]: { v: 1, recipient: alice },
          room_id: room,
          event_id: eventId,
          type: 'm.room.encrypted',
          content: { body: 'do not show plaintext' },
          url: 'https://wrong.example/',
        }),
      },
      waitUntil,
    });
    await pending;
    assert.equal(windowChecks, 2, 'without coordination support, show the push without probing');
    const [encryptedTitle, encryptedOptions] = shown[2];
    assert.equal(encryptedTitle, 'New encrypted Cinny message');
    assert.equal(encryptedOptions.body, undefined);
    const { displayedAt, ...clickData } = encryptedOptions.data;
    assert.ok(displayedAt > 0);
    assert.deepEqual(clickData, {
      type: WEB_PUSH_NOTIFICATION,
      kind: 'message',
      ...toPushClickTarget(eventRoute),
    });
    events.get('notificationclick')({
      notification: { data: encryptedOptions.data, close() {} },
      waitUntil,
    });
    await pending;
    assert.deepEqual(
      probes.map(({ route }) => route),
      [{ v: 1, recipient: alice }]
    );
    assert.deepEqual(received, [eventRoute]);
    assert.equal(aliceFocused, true);
    assert.deepEqual(opened, [scope]);

    focused = false;
    aliceFocused = false;
    const legacyNotification = {
      data: { type: 'm.sticker', room_id: room, event_id: eventId, recipient: alice },
      close: () => {
        closes += 1;
      },
    };
    events.get('notificationclick')({ notification: legacyNotification, waitUntil });
    await pending;
    assert.equal(closes, 3);
    assert.equal(focused, true, 'without IndexedDB, fall back to the account selector');
    assert.equal(aliceFocused, false, 'legacy data must never address an account tab directly');
    assert.deepEqual(received, [eventRoute]);
  } finally {
    delete globalThis.self;
  }
});

test('built worker serializes same-event updates without merging distinct previews or dismissed notifications', async () => {
  const scope = 'https://web.example.org/chat/';
  const events = new Map();
  const active = new Map();
  const locks = new Map();
  const shown = [];
  const opened = [];
  let handlingClick = false;
  let deliveryWindowChecks = 0;
  const charlie = '@charlie:example.org';
  const listeners = {
    addEventListener: (name, callback) => events.set(name, callback),
    navigator: {
      locks: {
        request: (name, _options, callback) => {
          const next = (locks.get(name) ?? Promise.resolve()).then(callback);
          locks.set(
            name,
            next.catch(() => {})
          );
          return next;
        },
      },
    },
    registration: {
      scope,
      getNotifications: async ({ tag } = {}) =>
        tag ? (active.has(tag) ? [active.get(tag)] : []) : [...active.values()],
      showNotification: async (title, options) => {
        await new Promise((resolve) => setImmediate(resolve));
        shown.push({ title, ...options });
        if (options.tag) active.set(options.tag, { title, ...options });
      },
    },
    clients: {
      matchAll: async () => {
        if (!handlingClick) deliveryWindowChecks += 1;
        return [
          {
            url: `${scope}home/`,
            postMessage: () => assert.fail('grouped click must not pick a tab'),
          },
        ];
      },
      openWindow: async (url) => opened.push(url),
    },
  };
  globalThis.self = listeners;
  try {
    await import('../dist/sw.js?grouped');
    const push = (recipient, fields = {}) =>
      new Promise((resolve) => {
        events.get('push')({
          data: {
            json: () => ({
              [PUSH_ROUTE_FIELD]: { v: 1, recipient },
              room_id: room,
              event_id: eventId,
              type: 'm.room.message',
              content: { body: 'Hello' },
              ...fields,
            }),
          },
          waitUntil: (promise) => resolve(promise),
        });
      });
    await push(alice);
    const [first] = shown;
    assert.ok(first.tag);
    assert.equal(first.body, 'Hello');
    assert.equal(first.silent, undefined);
    assert.deepEqual(first.data.recipients, [alice]);
    await Promise.all([push(bob), push(charlie)]);
    const combined = active.get(first.tag);
    assert.equal(active.size, 1);
    assert.equal(combined.silent, true);
    assert.equal(combined.body, 'Hello\n\nReceived by 3 accounts');
    assert.deepEqual(new Set(combined.data.recipients), new Set([alice, bob, charlie]));
    await push(bob);
    assert.equal(active.get(first.tag).data.recipients.length, 3);

    await push(bob, { content: {} });
    await push(bob, { event_id: '$another' });
    await push(bob, { room_id: '!another:example.org' });
    assert.equal(active.size, 4);
    assert.deepEqual(
      shown.slice(-3).map((entry) => entry.data.recipients),
      [[bob], [bob], [bob]]
    );
    await push(bob, { event_id: undefined });
    assert.equal(shown.at(-1).tag, undefined);
    assert.equal(active.size, 4);

    handlingClick = true;
    await new Promise((resolve) => {
      events.get('notificationclick')({
        notification: {
          data: combined.data,
          close() {
            active.delete(first.tag);
          },
        },
        waitUntil: (promise) => resolve(promise),
      });
    });
    handlingClick = false;
    assert.deepEqual(opened, [scope]); // No IndexedDB in Node: fall back rather than auto-pick.
    await push(bob);
    assert.equal(active.get(first.tag).silent, undefined);
    assert.deepEqual(active.get(first.tag).data.recipients, [bob]);

    const pageEvent = '$page-first';
    const pageRoute = { ...eventRoute, eventId: pageEvent };
    const pageShow = () =>
      showForegroundNotification(
        listeners.registration,
        listeners.navigator.locks,
        pageRoute,
        { title: 'Page preview', body: 'Room message' },
        () => true
      );
    assert.equal(await pageShow(), 'shown');
    const original = shown.at(-1);
    const beforePush = shown.length;
    await push(alice, { event_id: pageEvent, content: { body: 'different push preview' } });
    assert.equal(shown.length, beforePush + 1, 'even a duplicate push calls showNotification');
    assert.equal(shown.at(-1).title, 'Page preview');
    assert.equal(shown.at(-1).silent, true);
    assert.equal(shown.at(-1).tag, original.tag);
    assert.equal(
      await pageShow(),
      'duplicate',
      'the page does not replay the already visible alert'
    );
    const backgroundEvent = '$worker-first';
    await push(alice, { event_id: backgroundEvent });
    assert.equal(shown.at(-1).body, 'Hello');
    assert.equal(shown.at(-1).silent, undefined);
    assert.equal(
      await showForegroundNotification(
        listeners.registration,
        listeners.navigator.locks,
        { ...pageRoute, eventId: backgroundEvent },
        { title: 'Late page preview' },
        () => true
      ),
      'duplicate',
      'a late page must not replace the background alert'
    );

    const concurrentEvent = '$concurrent-page-and-worker';
    await Promise.all([
      showForegroundNotification(
        listeners.registration,
        listeners.navigator.locks,
        { ...pageRoute, eventId: concurrentEvent },
        { title: 'Page preview' },
        () => true
      ),
      push(alice, { event_id: concurrentEvent }),
    ]);
    assert.equal([...active.values()].filter((n) => n.data.eventId === concurrentEvent).length, 1);
    assert.equal(
      await showForegroundNotification(
        listeners.registration,
        listeners.navigator.locks,
        { ...pageRoute, eventId: concurrentEvent, recipient: bob },
        { title: 'Bob preview' },
        () => true
      ),
      'shown',
      'a different account must not be suppressed'
    );

    listeners.navigator.locks.request = () => Promise.reject(new Error('Lock unavailable'));
    await push(alice);
    assert.equal(shown.at(-1).tag, undefined);
    assert.deepEqual(shown.at(-1).data.recipients, [alice]);
    assert.equal(deliveryWindowChecks, 0, 'push delivery must not probe or wait for a page');
  } finally {
    delete globalThis.self;
  }
});
