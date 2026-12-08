/*
Cinny Project
Copyright 2021-present Ajay Bura
SPDX-License-Identifier: AGPL-3.0-only
https://cinny.in

Please see LICENSE file in root of repository for full details.
*/

type AppBadging = Partial<Pick<Navigator, 'setAppBadge' | 'clearAppBadge'>>;

export async function updateAppBadge(api: AppBadging, count: number): Promise<void> {
  if (!Number.isSafeInteger(count) || count < 0) return;
  try {
    if (count === 0 && api.clearAppBadge) await api.clearAppBadge();
    else await api.setAppBadge?.(count);
  } catch {
    // Badging may be unsupported, not installed, or denied by the browser.
  }
}

export function getAppBadgeUpdate(
  lastActiveUserId: string | undefined,
  userId: string,
  count: number | undefined
): number | undefined {
  if (!lastActiveUserId) return 0;
  return lastActiveUserId === userId ? count : undefined;
}
