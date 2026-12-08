/*
Cinny Project
Copyright 2021-present Ajay Bura
SPDX-License-Identifier: AGPL-3.0-only
https://cinny.in

Please see LICENSE file in root of repository for full details.
*/

import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getStatus, GetStatusOK } from 'neurone/lib/api/matrix/client/v3/presence';
import { Presence } from 'neurone/lib/api/types';
import { parseMatrixResp } from 'neurone/lib/matrix-request';
import { useClient } from './useClient';
import { useObservableValuePromise } from './useObservableValue';
import { readUserPresence, UserPresence } from '../../client/presence';

const useStoredPresence = (userId: string) => {
  const ct = useClient();
  const presencePromise = useMemo(
    () => ct.storage.presence.observableRead.get(userId),
    [ct, userId]
  );
  return useObservableValuePromise(presencePromise);
};

export const useUserPresence = (userId: string): UserPresence | undefined => {
  const { value } = useStoredPresence(userId);
  return readUserPresence(value?.content, value?.receivedAt);
};

// Only fetch on the profile card, not for every entry in a room's member list.
export const useUserProfilePresence = (userId: string): UserPresence | undefined => {
  const { session, requestAuthJSON } = useClient();
  const { value, pending } = useStoredPresence(userId);
  const local = readUserPresence(value?.content, value?.receivedAt);
  // Older cached events store an elapsed age without a timestamp to anchor it to.
  const needsLookup = !local || value?.receivedAt === undefined;
  const { data } = useQuery({
    queryKey: ['presence', session.baseUrl, session.userId, session.deviceId, userId],
    enabled: !pending && needsLookup,
    queryFn: async ({ signal }) => {
      const response = await requestAuthJSON(getStatus({ pathParams: { userId } }), signal);
      // Presence can be disabled or not visible to this account.
      if (!response.ok) return null;
      const receivedAt = Date.now();
      const [, status] = await parseMatrixResp<GetStatusOK>(response);
      return readUserPresence(status, receivedAt) ?? null;
    },
    retry: false,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  return needsLookup ? data ?? local : local;
};

export const usePresenceLabel = (): Record<Presence, string> =>
  useMemo(
    () => ({
      online: 'Active',
      unavailable: 'Busy',
      offline: 'Away',
    }),
    []
  );
