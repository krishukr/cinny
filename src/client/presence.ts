/*
Cinny Project
Copyright 2021-present Ajay Bura
SPDX-License-Identifier: AGPL-3.0-only
https://cinny.in

Please see LICENSE file in root of repository for full details.
*/

import type { Presence, StatusContent } from 'neurone/lib/api/types';

export type UserPresence = {
  presence: Presence;
  status?: string;
  active: boolean;
  lastActiveTs?: number;
};

export const getSyncPresence = (focused: boolean): Presence => (focused ? 'online' : 'unavailable');

export const readUserPresence = (
  content: StatusContent | undefined,
  receivedAt?: number
): UserPresence | undefined => {
  const presence = content?.presence;
  if (presence !== 'online' && presence !== 'unavailable' && presence !== 'offline') {
    return undefined;
  }

  const age = content?.last_active_ago;
  // The age is relative to when the server sent the update, not when the card opens.
  const ts = receivedAt !== undefined && typeof age === 'number' && age >= 0 ? receivedAt - age : 0;

  return {
    presence,
    status: typeof content?.status_msg === 'string' ? content.status_msg : undefined,
    active: content?.currently_active === true,
    lastActiveTs: Number.isFinite(ts) && ts > 0 ? ts : undefined,
  };
};
