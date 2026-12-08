/*
Cinny Project
Copyright 2021-present Ajay Bura
SPDX-License-Identifier: AGPL-3.0-only
https://cinny.in

Please see LICENSE file in root of repository for full details.
*/

import type { PostPushersBody } from 'neurone/lib/api/matrix/client/v3/pushers';
import { parsePushRoute, PUSH_ROUTE_FIELD, readPushPayloadRoute } from './clickRoute.ts';

export type WebPushConfig = {
  pushNotifyUrl: string;
  vapidPublicKey: string;
  webPushAppID: string;
  clickRouting?: boolean;
};

const resolveClickRouting = (setting: unknown): boolean =>
  setting === undefined || setting === true;

export function parseWebPushConfig(config: unknown): WebPushConfig | undefined {
  if (typeof config !== 'object' || config === null) return undefined;
  const { pushNotifyUrl, vapidPublicKey, webPushAppID, clickRouting } =
    config as Partial<WebPushConfig>;
  if (
    typeof pushNotifyUrl !== 'string' ||
    typeof vapidPublicKey !== 'string' ||
    typeof webPushAppID !== 'string' ||
    !/^[\w.-]{1,64}$/.test(webPushAppID) ||
    !/^[A-Za-z0-9_-]{87}$/.test(vapidPublicKey)
  ) {
    return undefined;
  }

  try {
    const url = new URL(pushNotifyUrl);
    const key = atob(vapidPublicKey.replace(/-/g, '+').replace(/_/g, '/'));
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.hash ||
      key.charCodeAt(0) !== 4
    ) {
      return undefined;
    }
    return {
      pushNotifyUrl: url.href,
      vapidPublicKey,
      webPushAppID,
      clickRouting: resolveClickRouting(clickRouting),
    };
  } catch {
    return undefined;
  }
}

export type LegacyWebPush = { endpoint: string; pushkey: string };

export function readLegacyWebPush(
  settings: unknown,
  subscription: PushSubscriptionJSON | null
): LegacyWebPush | undefined {
  if (
    settings &&
    typeof settings === 'object' &&
    'usePushNotifications' in settings &&
    settings.usePushNotifications === true &&
    typeof subscription?.endpoint === 'string' &&
    subscription.endpoint &&
    typeof subscription.keys?.p256dh === 'string' &&
    subscription.keys.p256dh
  ) {
    return { endpoint: subscription.endpoint, pushkey: subscription.keys.p256dh };
  }
  return undefined;
}

export function matchesApplicationServerKey(
  applicationServerKey: ArrayBuffer | null,
  config: WebPushConfig
): boolean {
  if (!applicationServerKey || applicationServerKey.byteLength !== 65) return false;
  const encoded = btoa(String.fromCharCode(...new Uint8Array(applicationServerKey)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  return encoded === config.vapidPublicKey;
}

export function canRestoreLegacyWebPush(
  legacy: LegacyWebPush | null,
  subscription: PushSubscriptionJSON,
  applicationServerKey: ArrayBuffer | null,
  config: WebPushConfig,
  permission: NotificationPermission
): boolean {
  if (
    !legacy ||
    permission !== 'granted' ||
    subscription.endpoint !== legacy.endpoint ||
    subscription.keys?.p256dh !== legacy.pushkey ||
    !subscription.keys?.auth
  ) {
    return false;
  }
  return matchesApplicationServerKey(applicationServerKey, config);
}

export function createWebPusher(
  config: WebPushConfig,
  subscription: PushSubscriptionJSON,
  lang: string,
  recipient?: string
): PostPushersBody {
  const { endpoint, keys } = subscription;
  const { p256dh, auth } = keys ?? {};
  if (!endpoint || !p256dh || !auth) {
    throw new Error('The browser returned an incomplete push subscription.');
  }

  const route = resolveClickRouting(config.clickRouting) && parsePushRoute({ v: 1, recipient });
  const data = {
    url: config.pushNotifyUrl,
    endpoint,
    auth,
    events_only: true,
    ...(route && { default_payload: { [PUSH_ROUTE_FIELD]: route } }),
  };
  return {
    kind: 'http',
    app_id: config.webPushAppID,
    pushkey: p256dh,
    app_display_name: 'Cinny Web Push',
    device_display_name: 'This Browser',
    lang,
    data,
    // A browser subscription can be shared by multiple accounts on the same homeserver.
    append: true,
  };
}

const asPushObject = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

export function updateWebPusherRecipient(
  config: WebPushConfig,
  registered: Omit<PostPushersBody, 'append'>,
  subscription: PushSubscriptionJSON,
  recipient: string
): PostPushersBody | undefined {
  const route = resolveClickRouting(config.clickRouting) && parsePushRoute({ v: 1, recipient });
  if (!route || registered.kind !== 'http') return undefined;
  const data = asPushObject(registered.data);
  if (data.endpoint !== subscription.endpoint) return undefined;
  const defaultPayload = asPushObject(data.default_payload);
  if (readPushPayloadRoute(defaultPayload)?.recipient === recipient) return undefined;

  const updatedData = {
    ...registered.data,
    default_payload: { ...defaultPayload, [PUSH_ROUTE_FIELD]: route },
  };
  return { ...registered, append: true, data: updatedData };
}

export function isWebPusher(
  pusher: { kind: string; app_id: string; pushkey: string },
  config: WebPushConfig,
  subscription: PushSubscriptionJSON
): boolean {
  return (
    pusher.kind === 'http' &&
    pusher.app_id === config.webPushAppID &&
    pusher.pushkey === subscription.keys?.p256dh
  );
}

export const WEB_PUSH_NOTIFICATION = 'cinny-web-push';

const notificationText = (value: unknown): string | undefined =>
  typeof value === 'string' ? value.trim() || undefined : undefined;

export function getWebPushNotification(payload: unknown): { title: string; body?: string } {
  const push = asPushObject(payload);
  const content = asPushObject(push.content);
  const sender = notificationText(push.sender_display_name);
  const room = notificationText(push.room_name);

  switch (push.type) {
    case 'm.room.message':
    case 'm.sticker': {
      const sticker = push.type === 'm.sticker';
      const title = sender && room && sender !== room ? `${sender} in ${room}` : sender ?? room;
      const fallbackBody = sticker ? 'New sticker' : 'New message';
      return {
        title: title ?? (sticker ? 'New Cinny sticker' : 'New Cinny message'),
        body: notificationText(content.body) ?? (title ? fallbackBody : undefined),
      };
    }
    case 'm.room.encrypted':
      // Never display payload content for encrypted events, even if a gateway includes it.
      return { title: 'New encrypted Cinny message' };
    case 'm.room.member': {
      if (push.membership === 'invite' || content.membership === 'invite') {
        let body: string | undefined;
        if (sender && room) body = `${sender} invites you to ${room}`;
        else if (sender) body = `Invitation from ${sender}`;
        else if (room) body = `Invitation to ${room}`;
        return { title: 'New Cinny invitation', body };
      }
      return { title: 'New Cinny notification' };
    }
    default:
      return { title: 'New Cinny notification' };
  }
}
