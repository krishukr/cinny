/*
Cinny Project
Copyright 2021-present Ajay Bura
SPDX-License-Identifier: AGPL-3.0-only
https://cinny.in

Please see LICENSE file in root of repository for full details.
*/

const DISABLE_UPDATE_PROMPT = 'cinny_dont_show_sw_update_prompt';

export function watchServiceWorkerUpdates(
  serviceWorker: ServiceWorkerContainer,
  window: Pick<Window, 'localStorage' | 'confirm' | 'location'>
): void {
  let previous = serviceWorker.controller;
  let prompted = false;

  serviceWorker.addEventListener('controllerchange', () => {
    const current = serviceWorker.controller;
    if (!current || current === previous) return;
    const isUpdate = previous !== null;
    previous = current;
    if (!isUpdate || prompted) return;
    try {
      if (window.localStorage.getItem(DISABLE_UPDATE_PROMPT) === 'true') return;
    } catch {
      // Storage access can be blocked; the refresh prompt still works.
    }
    prompted = true;
    if (window.confirm('A new version of Cinny is available. Refresh to update?')) {
      window.location.reload();
    }
  });
}
