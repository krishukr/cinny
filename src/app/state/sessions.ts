/*
Cinny Project
Copyright 2021-present Ajay Bura
SPDX-License-Identifier: AGPL-3.0-only
https://cinny.in

Please see LICENSE file in root of repository for full details.
*/

import { atom } from 'jotai';
import { atomWithLocalStorage } from './utils/atomWithLocalStorage';
import {
  CLIENT_SESSIONS_STORE_KEY,
  getFallbackSession,
  getLastActiveUserId,
  removeFallbackSession,
  Session,
  Sessions,
} from '../../client/sessions';
import { getLocalStorageItem, setLocalStorageItem } from '../../client/localStorage';
import { rememberLegacyWebPush } from '../../client/legacyWebPush';
import { migrateLegacySettings } from './settingsStore';

const baseSessionsAtom = atomWithLocalStorage<Sessions>(
  CLIENT_SESSIONS_STORE_KEY,
  (key) => {
    const sessions = getLocalStorageItem<Sessions>(key, []) ?? [];
    const fallbackSession = getFallbackSession();
    if (!fallbackSession) return sessions;

    // Do not replace a newer login or add a second copy after an interrupted migration.
    const existing = sessions.find((session) => session.userId === fallbackSession.userId);
    if (
      !existing ||
      (existing.baseUrl === fallbackSession.baseUrl &&
        existing.deviceId === fallbackSession.deviceId)
    ) {
      // Capture the opt-in for the original device before consuming the global settings.
      rememberLegacyWebPush(fallbackSession);
    }
    migrateLegacySettings(window.localStorage, fallbackSession.userId);

    const migrated = existing ? sessions : [...sessions, fallbackSession];
    if (!existing) setLocalStorageItem(key, migrated);
    removeFallbackSession();
    return migrated;
  },
  (key, value) => {
    setLocalStorageItem(key, value);
  }
);

export type SessionsAction = {
  type: 'PUT';
  session: Session;
};

export const sessionsAtom = atom<Sessions, [SessionsAction], undefined>(
  (get) => get(baseSessionsAtom),
  (get, set, action) => {
    if (action.type === 'PUT') {
      const sessions = [...get(baseSessionsAtom)];
      const sessionIndex = sessions.findIndex(
        (session) => session.userId === action.session.userId
      );
      if (sessionIndex === -1) {
        sessions.push(action.session);
      } else {
        sessions.splice(sessionIndex, 1, action.session);
      }
      set(baseSessionsAtom, sessions);
    }
  }
);

export const sessionUserIdAtom = atom<string | undefined>(getLastActiveUserId());
