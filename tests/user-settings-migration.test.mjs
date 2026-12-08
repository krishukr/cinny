import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getSettingsStoreKey,
  LEGACY_SETTINGS_KEY,
  migrateLegacySettings,
  readUserSettings,
} from '../src/app/state/settingsStore.ts';

const alice = '@alice:example.org';
const bob = '@bob:example.org';
const aliceKey = getSettingsStoreKey(alice);
const bobKey = getSettingsStoreKey(bob);

function makeStorage(entries = {}) {
  const values = new Map(Object.entries(entries));
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  };
}

test('opening another account never claims global settings', () => {
  const legacy = JSON.stringify({ roomAvatars: true, useInAppNotifications: false });
  const storage = makeStorage({ [LEGACY_SETTINGS_KEY]: legacy });
  assert.deepEqual(readUserSettings(storage, bob), {});
  assert.equal(storage.getItem(bobKey), null);
  assert.equal(storage.getItem(LEGACY_SETTINGS_KEY), legacy);
});

test('moves global preferences only to their confirmed owner and does not carry Web Push opt-in as a setting', () => {
  const storage = makeStorage({
    [LEGACY_SETTINGS_KEY]: JSON.stringify({
      roomAvatars: true,
      useInAppNotifications: false,
      isNotificationSounds: false,
      pageZoom: 120,
      usePushNotifications: true,
    }),
    [bobKey]: JSON.stringify({ showNotifications: true }),
  });
  migrateLegacySettings(storage, alice);
  const prefs = {
    roomListShowAvatar: true,
    showNotifications: false,
    isNotificationSounds: false,
    pageZoom: 120,
  };
  assert.deepEqual(readUserSettings(storage, alice), prefs);
  assert.deepEqual(JSON.parse(storage.getItem(aliceKey)), prefs);
  assert.deepEqual(readUserSettings(storage, bob), { showNotifications: true });
  assert.equal(storage.getItem(LEGACY_SETTINGS_KEY), null);
});

test('keeps explicit current values including false and only fills missing preferences', () => {
  const storage = makeStorage({
    [LEGACY_SETTINGS_KEY]: JSON.stringify({
      roomAvatars: true,
      useInAppNotifications: true,
      pageZoom: 120,
      twitterEmoji: true,
    }),
    [aliceKey]: JSON.stringify({
      roomListShowAvatar: false,
      showNotifications: false,
      pageZoom: 90,
    }),
  });
  migrateLegacySettings(storage, alice);
  assert.deepEqual(readUserSettings(storage, alice), {
    roomListShowAvatar: false,
    showNotifications: false,
    pageZoom: 90,
    twitterEmoji: true,
  });
  storage.setItem(aliceKey, JSON.stringify({ showNotifications: true }));
  migrateLegacySettings(storage, alice);
  assert.deepEqual(readUserSettings(storage, alice), { showNotifications: true });
});

test('normalizes an existing per-user record once, preferring new fields over old aliases', () => {
  const storage = makeStorage({
    [aliceKey]: JSON.stringify({
      roomAvatars: false,
      useInAppNotifications: true,
      showNotifications: false,
      usePushNotifications: true,
      editorToolbar: true,
    }),
  });
  const prefs = { roomListShowAvatar: false, showNotifications: false, editorToolbar: true };
  assert.deepEqual(readUserSettings(storage, alice), prefs);
  assert.deepEqual(JSON.parse(storage.getItem(aliceKey)), prefs);
  const writes = [];
  storage.setItem = (...args) => writes.push(args);
  assert.deepEqual(readUserSettings(storage, alice), prefs);
  assert.deepEqual(writes, []);
});

test('does not write invalid or missing legacy values as preferences', () => {
  for (const value of ['{', 'null', '[]', '"text"', 'undefined']) {
    const storage = makeStorage({ [LEGACY_SETTINGS_KEY]: value, [aliceKey]: value });
    migrateLegacySettings(storage, alice);
    assert.deepEqual(readUserSettings(storage, alice), {});
    assert.equal(storage.getItem(aliceKey), value);
  }
  const storage = makeStorage({
    [aliceKey]: JSON.stringify({ useInAppNotifications: 'false', roomAvatars: null }),
  });
  assert.deepEqual(readUserSettings(storage, alice), {});
});

test('keeps the global record if persisting its per-user copy fails', () => {
  const legacy = JSON.stringify({ useInAppNotifications: false });
  const current = JSON.stringify({ pageZoom: 90 });
  const storage = makeStorage({ [LEGACY_SETTINGS_KEY]: legacy, [aliceKey]: current });
  const { setItem } = storage;
  storage.setItem = () => {
    throw new Error('Storage quota exceeded');
  };
  assert.throws(() => migrateLegacySettings(storage, alice), /quota/);
  assert.equal(storage.getItem(LEGACY_SETTINGS_KEY), legacy);
  assert.equal(storage.getItem(aliceKey), current);
  storage.setItem = setItem;
  migrateLegacySettings(storage, alice);
  assert.equal(storage.getItem(LEGACY_SETTINGS_KEY), null);
  assert.deepEqual(readUserSettings(storage, alice), { showNotifications: false, pageZoom: 90 });
});
