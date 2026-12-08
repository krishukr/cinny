/*
Cinny Project
Copyright 2021-present Ajay Bura
SPDX-License-Identifier: AGPL-3.0-only
https://cinny.in

Please see LICENSE file in root of repository for full details.
*/

import { useCallback, useEffect, useState } from 'react';
import { atom, useStore } from 'jotai';
import { useNavigate } from 'react-router-dom';
import {
  getAutomaticNotificationRecipient,
  getNotificationChoiceAccounts,
  isPushClickId,
  LegacyNotificationTarget,
  matchPushRecipient,
  NotificationClickTarget,
  parsePushRoute,
  PUSH_CLICK_MESSAGE,
  PUSH_CLICK_PARAM,
  PUSH_CLICK_TTL,
  PushRoute,
} from '../../push/clickRoute';
import { takePushClick } from '../../push/clickStore';
import { parseWebPushConfig } from '../../push/webPush';
import type { Session } from '../../client/sessions';
import { getHomePath } from '../pages/pathUtils';
import { sessionUserIdAtom, sessionsAtom } from '../state/sessions';
import { useClientConfig } from './useClientConfig';

export const pendingWebPushClickAtom = atom<{ route: PushRoute; expiresAt: number } | undefined>(
  undefined
);

export function useColdWebPushClick(
  sessions: readonly Session[],
  legacy?: LegacyNotificationTarget
) {
  const { pushNotificationDetails } = useClientConfig();
  const enabled = parseWebPushConfig(pushNotificationDetails)?.clickRouting === true;
  const store = useStore();
  const navigate = useNavigate();
  const [choice, setChoice] = useState<
    { target: NotificationClickTarget; expiresAt: number } | undefined
  >(() => (legacy ? { target: legacy, expiresAt: Date.now() + PUSH_CLICK_TTL } : undefined));
  const accounts = choice ? getNotificationChoiceAccounts(sessions, choice.target, enabled) : [];

  const select = useCallback(
    (userId: string, automatic = false) => {
      if (!choice || choice.expiresAt <= Date.now()) return;
      const signedIn = store.get(sessionsAtom);
      const eligible = getNotificationChoiceAccounts(signedIn, choice.target, enabled);
      if (
        automatic &&
        getAutomaticNotificationRecipient(eligible, choice.target, signedIn.length) !== userId
      )
        return;
      const session = matchPushRecipient(eligible, userId);
      if (!session) return;
      const { roomId, eventId } = choice.target;
      const route: PushRoute = { v: 1, recipient: session.userId, roomId, eventId };
      store.set(sessionUserIdAtom, session.userId);
      store.set(pendingWebPushClickAtom, { route, expiresAt: choice.expiresAt });
      setChoice(undefined);
      navigate(getHomePath(), { replace: true });
    },
    [choice, enabled, navigate, store]
  );

  useEffect(() => {
    const url = new URL(window.location.href);
    const id = url.searchParams.get(PUSH_CLICK_PARAM);
    if (id === null) return undefined;

    // Strip the one-time handle even if the account or stored intent is missing.
    url.searchParams.delete(PUSH_CLICK_PARAM);
    window.history.replaceState(window.history.state, '', url);
    if (legacy || !isPushClickId(id)) return undefined;

    let cancelled = false;
    const scope = new URL(import.meta.env.BASE_URL, url.origin).href;
    takePushClick(scope, id).then((target) => {
      if (cancelled || !target) return;
      setChoice({ target, expiresAt: Date.now() + PUSH_CLICK_TTL });
    });
    return () => {
      cancelled = true;
    };
  }, [legacy]);

  const onlyAccount = getAutomaticNotificationRecipient(accounts, choice?.target, sessions.length);
  const hasAccounts = accounts.length > 0;
  useEffect(() => {
    if (onlyAccount) select(onlyAccount, true);
    else if (!hasAccounts) setChoice(undefined);
  }, [choice, hasAccounts, onlyAccount, select]);

  useEffect(() => {
    if (!choice) return undefined;
    const timer = setTimeout(
      () => setChoice(undefined),
      Math.max(0, choice.expiresAt - Date.now())
    );
    return () => clearTimeout(timer);
  }, [choice]);

  return hasAccounts && choice
    ? { accounts, select, legacy: 'kind' in choice.target, cancel: () => setChoice(undefined) }
    : undefined;
}

export function useWarmWebPushClick(userId: string | undefined) {
  const { pushNotificationDetails } = useClientConfig();
  const enabled = parseWebPushConfig(pushNotificationDetails)?.clickRouting === true;
  const store = useStore();

  useEffect(() => {
    if (!enabled || !userId || !('serviceWorker' in navigator)) return undefined;
    const workers = navigator.serviceWorker;
    const receive = (event: MessageEvent) => {
      const port = event.ports[0];
      if (!port || event.source !== workers.controller || event.data?.type !== PUSH_CLICK_MESSAGE) {
        return;
      }
      const route = parsePushRoute(event.data.route);
      const accept =
        route?.recipient === userId &&
        store.get(sessionUserIdAtom) === userId &&
        !!matchPushRecipient(store.get(sessionsAtom), userId);
      if (route && accept && event.data.probe === false) {
        store.set(pendingWebPushClickAtom, { route, expiresAt: Date.now() + PUSH_CLICK_TTL });
      }
      port.postMessage(accept);
      port.close();
    };
    workers.addEventListener('message', receive);
    return () => workers.removeEventListener('message', receive);
  }, [enabled, store, userId]);
}
