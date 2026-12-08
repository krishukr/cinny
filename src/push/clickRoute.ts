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

export type LegacyNotificationTarget = {
  kind: 'legacy-notification';
  roomId: string;
  eventId?: string;
};

export type NotificationClickTarget = PushClickTarget | LegacyNotificationTarget;
// Include the room segment so this outranks the generic space/room/event route.
export const LEGACY_NOTIFICATION_PATH = '/to/:roomId/*';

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

function legacyTarget(room: unknown, event: unknown): LegacyNotificationTarget | undefined {
  const { roomId, eventId } = parseEventCoordinates(room, event);
  if (!roomId || (event !== undefined && !eventId)) return undefined;
  return { kind: 'legacy-notification', roomId, ...(eventId && { eventId }) };
}

export function parseLegacyNotificationPath(
  pathname: string
): LegacyNotificationTarget | undefined {
  const match = /^\/to\/([^/]+)(?:\/(.*))?$/.exec(pathname);
  if (!match) return undefined;
  // Old clients interpolated event IDs directly, including slashes in older IDs.
  try {
    return legacyTarget(
      decodeURIComponent(match[1]),
      match[2] ? decodeURIComponent(match[2]) : undefined
    );
  } catch {
    return undefined;
  }
}

export function normalizeLegacyHashEntry(
  url: URL,
  scopePath: string,
  basename: string
): URL | undefined {
  if (url.hash || !scopePath.endsWith('/') || !url.pathname.startsWith(scopePath)) return undefined;
  const target = parseLegacyNotificationPath(`/${url.pathname.slice(scopePath.length)}`);
  if (!target) return undefined;
  const event = target.eventId ? `/${encodeURIComponent(target.eventId)}` : '';
  const normalized = new URL(url);
  normalized.pathname = scopePath;
  normalized.hash = `/${basename ? `${basename}/` : ''}to/${encodeURIComponent(
    target.roomId
  )}${event}`;
  return normalized;
}

export function isLegacyMessageNotification(value: unknown): boolean {
  const { type } = record(value);
  return type === 'm.room.message' || type === 'm.room.encrypted' || type === 'm.sticker';
}

export function readLegacyNotificationTarget(value: unknown): LegacyNotificationTarget | undefined {
  if (!isLegacyMessageNotification(value)) return undefined;
  const { room_id: roomId, event_id: eventId } = record(value);
  return legacyTarget(roomId, eventId);
}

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

export function parseStoredNotificationTarget(value: unknown): NotificationClickTarget | undefined {
  const { kind, roomId, eventId } = record(value);
  return kind === 'legacy-notification'
    ? legacyTarget(roomId, eventId)
    : parsePushClickTarget(value);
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

export function getNotificationChoiceAccounts<T extends { userId: string }>(
  sessions: readonly T[],
  target: NotificationClickTarget,
  routingEnabled: boolean
): T[] {
  if ('kind' in target) {
    return sessions.filter(
      ({ userId }) => !!parseRecipient(userId) && !!matchPushRecipient(sessions, userId)
    );
  }
  return routingEnabled ? matchPushRecipients(sessions, target) : [];
}

export function getAutomaticNotificationRecipient(
  accounts: readonly { userId: string }[],
  target: NotificationClickTarget | undefined,
  sessionCount: number
): string | undefined {
  if (!target || accounts.length !== 1) return undefined;
  // Legacy links have no recipient. Only skip the picker for a truly single-account browser.
  return 'kind' in target && sessionCount !== 1 ? undefined : accounts[0].userId;
}

export const isPushClickId = (id: string | null): id is string => !!id && /^[0-9a-f]{32}$/.test(id);

export function getPushClickUrl(scope: string, id: string): string {
  const url = new URL(scope);
  url.searchParams.set(PUSH_CLICK_PARAM, id);
  return url.href;
}
