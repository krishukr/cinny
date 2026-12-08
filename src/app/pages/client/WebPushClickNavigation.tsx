/*
Cinny Project
Copyright 2021-present Ajay Bura
SPDX-License-Identifier: AGPL-3.0-only
https://cinny.in

Please see LICENSE file in root of repository for full details.
*/

import { useEffect } from 'react';
import { useAtomValue, useStore } from 'jotai';
import { useNavigate } from 'react-router-dom';
import { getEvent, GetEventOK } from 'neurone/lib/api/matrix/client/v3/rooms';
import { parseMatrixResp } from 'neurone/lib/matrix-request';
import type { ClientContext } from '../../../client/context';
import { matchPushRecipient } from '../../../push/clickRoute';
import { useClient } from '../../hooks/useClient';
import { useRoomNavigate } from '../../hooks/useRoomNavigate';
import { pendingWebPushClickAtom } from '../../hooks/useWebPushClick';
import { sessionsAtom, sessionUserIdAtom } from '../../state/sessions';
import { getInboxInvitesPath, getInboxNotificationsPath, getRootPath } from '../pathUtils';

const WAIT_FOR_SYNC_MS = 4000;
const CHECK_EVENT_MS = 4000;

function waitForRoom(ct: ClientContext, roomId: string, signal: AbortSignal): Promise<void> {
  const known = () => ct.rooms.join.read.includes(roomId) || ct.rooms.invite.read.includes(roomId);
  if (known() || !ct.firstSync.read || signal.aborted) return Promise.resolve();

  return new Promise((resolve) => {
    const unsubs: (() => void)[] = [];
    let timer: ReturnType<typeof setTimeout>;
    const finish = () => {
      clearTimeout(timer);
      unsubs.forEach((unsubscribe) => unsubscribe());
      signal.removeEventListener('abort', finish);
      resolve();
    };
    const check = () => {
      if (known() || !ct.firstSync.read) finish();
    };
    timer = setTimeout(finish, WAIT_FOR_SYNC_MS);
    unsubs.push(
      ct.rooms.join.subscribe(check),
      ct.rooms.invite.subscribe(check),
      ct.firstSync.subscribe(check)
    );
    signal.addEventListener('abort', finish, { once: true });
  });
}

async function accessibleEvent(
  ct: ClientContext,
  roomId: string,
  eventId: string,
  signal: AbortSignal
): Promise<boolean> {
  if (ct.roomToTimeline.read.get(roomId)?.findEvent(eventId)) return true;
  try {
    const limit = AbortSignal.timeout(CHECK_EVENT_MS);
    const response = await ct.requestAuthJSON(
      getEvent({ pathParams: { roomId, eventId } }),
      AbortSignal.any([signal, limit])
    );
    const [error, event] = await parseMatrixResp<GetEventOK>(response);
    return !error && event.event_id === eventId && (!event.room_id || event.room_id === roomId);
  } catch {
    return false;
  }
}

// Mounted only after ClientRoot's initial sync screen allows the target session to render.
export function WebPushClickNavigation() {
  const ct = useClient();
  const store = useStore();
  const navigate = useNavigate();
  const { navigateRoom } = useRoomNavigate();
  const pending = useAtomValue(pendingWebPushClickAtom);

  useEffect(() => {
    if (!pending) return undefined;
    const { route, expiresAt } = pending;
    const { recipient, roomId, eventId } = route;
    const controller = new AbortController();
    const { signal } = controller;
    const stillCurrent = () => !signal.aborted && store.get(pendingWebPushClickAtom) === pending;
    const selected = () =>
      stillCurrent() &&
      ct.session.userId === recipient &&
      store.get(sessionUserIdAtom) === recipient &&
      !!matchPushRecipient(store.get(sessionsAtom), recipient);
    const consume = () => {
      if (stillCurrent()) store.set(pendingWebPushClickAtom, undefined);
    };

    const open = async () => {
      if (!selected()) {
        if (stillCurrent()) navigate(getRootPath(), { replace: true });
        return;
      }
      const options = { replace: true };
      if (roomId && expiresAt > Date.now()) {
        await waitForRoom(ct, roomId, signal);
        if (!selected()) return;
        if (ct.rooms.invite.read.includes(roomId)) {
          navigate(getInboxInvitesPath(), options);
          return;
        }
        if (ct.rooms.join.read.includes(roomId)) {
          const target =
            eventId && (await accessibleEvent(ct, roomId, eventId, signal)) ? eventId : undefined;
          if (!selected()) return;
          if (ct.rooms.join.read.includes(roomId)) {
            await navigateRoom(roomId, target, options, signal);
            return;
          }
        }
      }
      navigate(getInboxNotificationsPath(), options);
    };

    open()
      .catch(() => {
        if (selected()) navigate(getInboxNotificationsPath(), { replace: true });
      })
      .finally(consume);
    return () => controller.abort();
  }, [ct, navigate, navigateRoom, pending, store]);

  return null;
}
