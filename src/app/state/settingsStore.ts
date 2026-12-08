/*
Cinny Project
Copyright 2021-present Ajay Bura
SPDX-License-Identifier: AGPL-3.0-only
https://cinny.in

Please see LICENSE file in root of repository for full details.
*/

import type { Settings } from './settings';

export const LEGACY_SETTINGS_KEY = 'settings';
export const getSettingsStoreKey = (userId: string): string => `${LEGACY_SETTINGS_KEY}${userId}`;

type SettingsStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
type StoredSettings = Record<string, unknown>;

function readStoredSettings(storage: SettingsStorage, key: string): StoredSettings | undefined {
  const raw = storage.getItem(key);
  if (raw === null) return undefined;
  try {
    const value: unknown = JSON.parse(raw);
    if (value && typeof value === 'object' && !Array.isArray(value)) return value as StoredSettings;
  } catch {
    // Ignore malformed records and let the settings atom supply defaults.
  }
  return undefined;
}

const legacyKeys = ['roomAvatars', 'useInAppNotifications', 'usePushNotifications'];

function normalizeSettings(prefs: StoredSettings): Partial<Settings> {
  const normalized = { ...prefs };
  const migrateBoolean = (current: string, legacy: string) => {
    if (typeof prefs[current] === 'boolean') return;
    if (typeof prefs[legacy] === 'boolean') normalized[current] = prefs[legacy];
    else delete normalized[current];
  };
  migrateBoolean('roomListShowAvatar', 'roomAvatars');
  migrateBoolean('showNotifications', 'useInAppNotifications');
  legacyKeys.forEach((key) => delete normalized[key]);
  return normalized as Partial<Settings>;
}

export function readUserSettings(storage: SettingsStorage, userId: string): Partial<Settings> {
  const key = getSettingsStoreKey(userId);
  const prefs = readStoredSettings(storage, key);
  if (!prefs) return {};

  const normalized = normalizeSettings(prefs);
  // Earlier 5.x builds may already have copied the old fields into a per-user record.
  if (legacyKeys.some((legacyKey) => Object.hasOwn(prefs, legacyKey))) {
    storage.setItem(key, JSON.stringify(normalized));
  }
  return normalized;
}

// Only the singleton-session migration knows whose global settings these were.
export function migrateLegacySettings(storage: SettingsStorage, userId: string): void {
  const legacy = readStoredSettings(storage, LEGACY_SETTINGS_KEY);
  if (!legacy) return;

  const key = getSettingsStoreKey(userId);
  const current = readStoredSettings(storage, key);
  const combined = { ...normalizeSettings(legacy), ...(current && normalizeSettings(current)) };
  // Persist the merge before consuming the legacy record so a failed write can be retried.
  storage.setItem(key, JSON.stringify(combined));
  storage.removeItem(LEGACY_SETTINGS_KEY);
}
