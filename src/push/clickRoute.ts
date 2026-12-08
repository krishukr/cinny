/*
Cinny Project
Copyright 2021-present Ajay Bura
SPDX-License-Identifier: AGPL-3.0-only
https://cinny.in

Please see LICENSE file in root of repository for full details.
*/

export const PUSH_ROUTE_FIELD = 'moe.krishu.cinny.route';
export const PUSH_CLICK_PARAM = 'cinny-push';
export const PUSH_CLICK_MESSAGE = 'cinny-web-push-click';
export const PUSH_CLICK_TTL = 5 * 60 * 1000;

export type PushRoute = {
  v: 1;
  recipient: string;
  roomId?: string;
  eventId?: string;
};

export type PushClickTarget = {
  v: 2;
  recipients: string[];
  roomId?: string;
  eventId?: string;
};

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

const matrixId = (value: unknown, pattern: RegExp): string | undefined =>
  typeof value === 'string' && value.length <= 255 && pattern.test(value) ? value : undefined;

const parseRecipient = (value: unknown) => matrixId(value, /^@[^\s\p{Cc}:/?#]+:[^\s\p{Cc}/?#]+$/u);

const parseEventCoordinates = (roomId: unknown, eventId: unknown) => {
  // Room IDs are opaque (newer room versions may omit the server name).
  const room = matrixId(roomId, /^![^\s\p{Cc}]+$/u);
  const event = room && matrixId(eventId, /^\$[^\s\p{Cc}]+$/u);
  return { ...(room && { roomId: room }), ...(event && { eventId: event }) };
};

export function parsePushRoute(value: unknown): PushRoute | undefined {
  const { v, recipient, roomId, eventId } = record(value);
  const userId = parseRecipient(recipient);
  if (v !== 1 || !userId) return undefined;
  return { v, recipient: userId, ...parseEventCoordinates(roomId, eventId) };
}

export function readPushPayloadRoute(payload: unknown): PushRoute | undefined {
  const push = record(payload);
  const { v, recipient } = record(push[PUSH_ROUTE_FIELD]);
  return parsePushRoute({ v, recipient, roomId: push.room_id, eventId: push.event_id });
}

export function toPushClickTarget(route: PushRoute): PushClickTarget {
  const { recipient, roomId, eventId } = route;
  return { v: 2, recipients: [recipient], ...parseEventCoordinates(roomId, eventId) };
}

export function parsePushClickTarget(value: unknown): PushClickTarget | undefined {
  const { v, recipients, roomId, eventId } = record(value);
  if (v === 1) {
    const route = parsePushRoute(value);
    return route && toPushClickTarget(route);
  }
  if (v !== 2 || !Array.isArray(recipients)) return undefined;
  const ids = [...new Set(recipients.map(parseRecipient))];
  const valid = ids.filter((id) => id !== undefined);
  const coordinates = parseEventCoordinates(roomId, eventId);
  if (
    valid.length === 0 ||
    valid.length !== ids.length ||
    (valid.length > 1 && !coordinates.eventId)
  ) {
    return undefined;
  }
  return { v, recipients: valid, ...coordinates };
}

export function matchPushRecipient<T extends { userId: string }>(
  sessions: readonly T[],
  recipient: string
): T | undefined {
  const matches = sessions.filter((session) => session.userId === recipient);
  return matches.length === 1 ? matches[0] : undefined;
}

export function matchPushRecipients<T extends { userId: string }>(
  sessions: readonly T[],
  target: PushClickTarget
): T[] {
  return target.recipients.flatMap((userId) => matchPushRecipient(sessions, userId) ?? []);
}

export const isPushClickId = (id: string | null): id is string => !!id && /^[0-9a-f]{32}$/.test(id);

export function getPushClickUrl(scope: string, id: string): string {
  const url = new URL(scope);
  url.searchParams.set(PUSH_CLICK_PARAM, id);
  return url.href;
}
