/*
Cinny Project
Copyright 2021-present Ajay Bura
SPDX-License-Identifier: AGPL-3.0-only
https://cinny.in

Please see LICENSE file in root of repository for full details.
*/

import type { BrowserPushStatus } from './lifecycle';

export function usesBackgroundNotifications(
  canReceivePush: boolean,
  status: BrowserPushStatus | undefined,
  hasKnownRegistration: boolean
): boolean {
  if (!canReceivePush) return false;
  // Cleanup can fail even though the current pusher is working. While a status check is
  // unavailable, only defer to the worker for an account already known to have opted in.
  if (status === undefined) return hasKnownRegistration;
  return status === 'enabled' || status === 'needs-cleanup';
}
