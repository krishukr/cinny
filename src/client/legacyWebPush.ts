/*
Cinny Project
Copyright 2021-present Ajay Bura
SPDX-License-Identifier: AGPL-3.0-only
https://cinny.in

Please see LICENSE file in root of repository for full details.
*/

import { LegacyWebPush, readLegacyWebPush } from '../push/webPush';
import { LEGACY_SETTINGS_KEY } from '../app/state/settingsStore';
import { getLocalStorageItem, setLocalStorageItem } from './localStorage';
import type { Session } from './sessions';

const getMigrationKey = ({ baseUrl, userId, deviceId }: Session): string =>
  `legacy-web-push:${JSON.stringify([baseUrl, userId, deviceId])}`;

export function rememberLegacyWebPush(session: Session): void {
  // Only call this while the old singleton session is still available. Never assign its global
  // settings or subscription to whichever account happens to be opened first in 5.x.
  const legacy = readLegacyWebPush(
    getLocalStorageItem<unknown>(LEGACY_SETTINGS_KEY, null),
    getLocalStorageItem<PushSubscriptionJSON | null>('webPushSubscription', null)
  );
  if (legacy) setLocalStorageItem(getMigrationKey(session), legacy);
}

export const getLegacyWebPush = (session: Session): LegacyWebPush | null =>
  getLocalStorageItem(getMigrationKey(session), null);

export const clearLegacyWebPush = (session: Session): void => {
  localStorage.removeItem(getMigrationKey(session));
};
