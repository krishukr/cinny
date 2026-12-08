/*
Cinny Project
Copyright 2021-present Ajay Bura
SPDX-License-Identifier: AGPL-3.0-only
https://cinny.in

Please see LICENSE file in root of repository for full details.
*/

import { useEffect } from 'react';
import {
  getLastActiveUserId,
  LAST_ACTIVE_USER_CHANGED,
  LAST_ACTIVE_USERID,
} from '../../client/sessions';
import { getAppBadgeUpdate, updateAppBadge } from '../../push/appBadge';

export function useAppBadge(userId: string, count: number | undefined): void {
  useEffect(() => {
    const update = () => {
      const nextCount = getAppBadgeUpdate(getLastActiveUserId(), userId, count);
      if (nextCount !== undefined) updateAppBadge(navigator, nextCount);
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === LAST_ACTIVE_USERID || event.key === null) update();
    };
    update();
    window.addEventListener(LAST_ACTIVE_USER_CHANGED, update);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(LAST_ACTIVE_USER_CHANGED, update);
      window.removeEventListener('storage', onStorage);
    };
  }, [count, userId]);
}
