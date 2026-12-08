/*
Cinny Project
Copyright 2021-present Ajay Bura
SPDX-License-Identifier: AGPL-3.0-only
https://cinny.in

Please see LICENSE file in root of repository for full details.
*/

import { DBSchema, openDB } from 'idb';
import {
  isPushClickId,
  parseStoredNotificationTarget,
  PUSH_CLICK_TTL,
  NotificationClickTarget,
} from './clickRoute';

type ClickIntent = { route: NotificationClickTarget; expiresAt: number };
interface ClickDB extends DBSchema {
  clicks: {
    key: [scope: string, id: string];
    value: ClickIntent;
    indexes: { expiresAt: number };
  };
}

const openClickDB = () =>
  openDB<ClickDB>('cinny-web-push-clicks', 1, {
    upgrade(db) {
      db.createObjectStore('clicks').createIndex('expiresAt', 'expiresAt');
    },
  });

async function tryClickDB<T>(operation: () => Promise<T>): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation(),
      new Promise<undefined>((resolve) => {
        timer = setTimeout(resolve, 1000);
      }),
    ]);
  } catch {
    // Storage can be unavailable (e.g. disabled IndexedDB). The selector still works.
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

export function savePushClick(
  scope: string,
  route: NotificationClickTarget
): Promise<string | undefined> {
  return tryClickDB(async () => {
    const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) =>
      n.toString(16).padStart(2, '0')
    ).join('');
    const db = await openClickDB();
    try {
      const tx = db.transaction('clicks', 'readwrite');
      const expired = await tx.store
        .index('expiresAt')
        .getAllKeys(IDBKeyRange.upperBound(Date.now()));
      await Promise.all([
        ...expired.map((key) => tx.store.delete(key)),
        tx.store.add({ route, expiresAt: Date.now() + PUSH_CLICK_TTL }, [scope, id]),
        tx.done,
      ]);
      return id;
    } finally {
      db.close();
    }
  });
}

export function takePushClick(
  scope: string,
  id: string
): Promise<NotificationClickTarget | undefined> {
  if (!isPushClickId(id)) return Promise.resolve(undefined);
  return tryClickDB(async () => {
    const db = await openClickDB();
    try {
      const tx = db.transaction('clicks', 'readwrite');
      const key: [string, string] = [scope, id];
      const intent = await tx.store.get(key);
      await tx.store.delete(key);
      await tx.done;
      return intent && intent.expiresAt > Date.now()
        ? parseStoredNotificationTarget(intent.route)
        : undefined;
    } finally {
      db.close();
    }
  });
}
