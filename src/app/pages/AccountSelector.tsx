/*
Cinny Project
Copyright 2021-present Ajay Bura
SPDX-License-Identifier: AGPL-3.0-only
https://cinny.in

Please see LICENSE file in root of repository for full details.
*/

import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import { Avatar, Badge, Box, Button, config, Icon, Icons, Text } from 'folds';
import { Link, Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAtom, useAtomValue } from 'jotai';
import { AuthLayout, AuthLogo } from '../components/auth-layout';
import { SequenceCard } from '../components/sequence-card';
import { SettingTile } from '../components/setting-tile';
import {
  getAppPathFromHref,
  getHomePath,
  getLoginPath,
  getOriginBaseUrl,
  getRegisterPath,
  getRootPath,
} from './pathUtils';
import { getMxIdLocalPart, getMxIdServer } from '../utils/matrix';
import { UserAvatar } from '../components/user-avatar';
import { SessionContextProvider, useSessions } from '../hooks/useSessions';
import { useUnauthThemeManager } from './ThemeManager';
import { sessionUserIdAtom } from '../state/sessions';
import { useClientConfig } from '../hooks/useClientConfig';
import {
  deleteAfterLoginRedirectPath,
  getAfterLoginRedirectPath,
  setAfterLoginRedirectPath,
} from './afterLoginRedirectPath';
import { getLastActiveUserId, Session, setLastActiveUserId } from '../../client/sessions';
import { OrDivider } from '../components/OrDivider';
import { getAuthJSONRequest } from '../../client/request';
import { useUserProfileRequest } from '../hooks/useUserProfile';
import { mxcToHttp } from '../../client/mxcToHttp';
import { useSessionRequest } from '../hooks/sw/useSessionRequest';
import { useDocumentVisibilityChange } from '../hooks/useDocumentVisibilityChange';
import { useDocumentFocusChange } from '../hooks/useDocumentFocusChange';
import { useSingleSessionTab } from '../hooks/useSingleSessionTab';
import { useColdWebPushClick, useWarmWebPushClick } from '../hooks/useWebPushClick';
import { LegacyNotificationTarget, parseLegacyNotificationPath } from '../../push/clickRoute';

function AccountCard({
  session,
  onSelect,
}: {
  session: Session;
  onSelect?: (userId: string) => void;
}) {
  const { userId } = session;
  const navigate = useNavigate();
  const [sessionUserId, setSessionUserId] = useAtom(sessionUserIdAtom);
  const lastUserId = getLastActiveUserId();

  const request = useMemo(
    () => getAuthJSONRequest(session.baseUrl, session.accessToken),
    [session]
  );

  const profile = useUserProfileRequest(userId, request);

  const username = getMxIdLocalPart(userId) ?? userId;
  const server = getMxIdServer(userId) ?? userId;

  const displayName = profile?.displayName ?? username;
  const avatarUrl = profile?.avatarUrl
    ? mxcToHttp(session.baseUrl, profile.avatarUrl, true).thumbnail({
        width: 96,
        height: 96,
        method: 'crop',
      })
    : undefined;

  const handleClick = () => {
    if (onSelect) {
      onSelect(userId);
      return;
    }
    if (sessionUserId !== userId) {
      setSessionUserId(userId);
    }
    const path = getAfterLoginRedirectPath();
    if (path) deleteAfterLoginRedirectPath();
    navigate(path ?? getHomePath());
  };

  return (
    <SequenceCard
      direction="Column"
      style={{ padding: `${config.space.S300} ${config.space.S400}` }}
      variant="SurfaceVariant"
      alignItems="Stretch"
      as="button"
      type="button"
      onClick={handleClick}
    >
      <SettingTile
        before={
          <Avatar size="300" radii="400">
            <UserAvatar
              userId={userId}
              src={avatarUrl}
              alt={userId}
              renderFallback={() => <Icon size="200" src={Icons.User} filled />}
            />
          </Avatar>
        }
      >
        <Box grow="Yes" direction="Column">
          <Box gap="200" justifyContent="SpaceBetween" alignItems="Center">
            <Text truncate>
              <b>{displayName}</b>
            </Text>
            {lastUserId === userId && (
              <Badge variant="Primary" fill="Soft" outlined radii="300">
                <Text as="span" size="L400">
                  Last used
                </Text>
              </Badge>
            )}
          </Box>
          <Box gap="200" justifyContent="SpaceBetween">
            <Text size="T200" truncate>
              {username}
            </Text>
            <Text size="L400" truncate>
              {server}
            </Text>
          </Box>
        </Box>
      </SettingTile>
    </SequenceCard>
  );
}

export function AccountSelector({ legacy }: { legacy?: LegacyNotificationTarget }) {
  useUnauthThemeManager();
  const navigate = useNavigate();

  const sessions = useSessions();
  const pushChoice = useColdWebPushClick(sessions, legacy);
  useSessionRequest(sessions);

  if (sessions.length === 0) {
    return <Navigate to={getLoginPath()} replace />;
  }

  const choiceDescription = pushChoice?.legacy
    ? 'Choose an account to open this notification.'
    : 'Choose an account that received this notification.';
  const cancelChoice = () => {
    pushChoice?.cancel();
    if (legacy) navigate(getRootPath(), { replace: true });
  };

  return (
    <AuthLayout>
      <Box style={{ position: 'relative' }} direction="Column" gap="500">
        <span data-spacing-node />
        <Box direction="Column" gap="400" alignItems="Center">
          <AuthLogo large />
          <Box direction="Column" gap="100" alignItems="Center">
            <Text size="H3" priority="400" align="Center">
              {pushChoice ? 'Open Notification' : 'Welcome to Cinny'}
            </Text>
            <Text size="T300" priority="400" align="Center">
              {pushChoice ? choiceDescription : 'Choose an account to continue.'}
            </Text>
          </Box>
        </Box>
        <span data-spacing-node />
        <Box direction="Column" gap="100">
          <Text size="L400" priority="400">
            Accounts
          </Text>
          {(pushChoice?.accounts ?? sessions).map((session) => (
            <AccountCard key={session.userId} session={session} onSelect={pushChoice?.select} />
          ))}
        </Box>
        {pushChoice ? (
          <Button variant="Secondary" onClick={cancelChoice}>
            <Text size="B400">Show All Accounts</Text>
          </Button>
        ) : (
          <>
            <OrDivider />
            <Box direction="Column" gap="300">
              <Button
                type="button"
                variant="Primary"
                size="500"
                before={<Icon size="400" src={Icons.Plus} />}
                onClick={() => navigate(getLoginPath())}
              >
                <Text as="span" size="B500">
                  Add Account
                </Text>
              </Button>
            </Box>
            <span data-spacing-node />
            <Text size="T300" align="Center">
              Do not have an account? <Link to={getRegisterPath()}>Register</Link>
            </Text>
          </>
        )}
      </Box>
    </AuthLayout>
  );
}

export function LegacyNotificationEntry() {
  const { pathname } = useLocation();
  const legacy = useMemo(() => parseLegacyNotificationPath(pathname), [pathname]);
  if (!legacy) return <Navigate to={getRootPath()} replace />;
  return <AccountSelector key={pathname} legacy={legacy} />;
}

export function ClientAccountSelector() {
  const clientConfig = useClientConfig();

  const prevUserIdRef = useRef<string>();

  const userId = useAtomValue(sessionUserIdAtom);
  const prevUserId = prevUserIdRef.current;
  prevUserIdRef.current = userId;

  const sessions = useSessions();
  const session = useMemo(() => sessions.find((s) => userId === s.userId), [userId, sessions]);

  useSessionRequest(sessions, userId);
  useSingleSessionTab(session?.userId);
  useWarmWebPushClick(session?.userId);

  const handleVisibility = useCallback(
    (visible: boolean) => {
      if (visible && userId) {
        setLastActiveUserId(userId);
      }
    },
    [userId]
  );

  useDocumentVisibilityChange(handleVisibility);
  useDocumentFocusChange(handleVisibility);

  useEffect(() => {
    if (userId) {
      setLastActiveUserId(userId);
    }
  }, [userId]);

  if (!session) {
    return <AccountSelector />;
  }

  if (sessions.length === 0) {
    const afterLoginPath = getAppPathFromHref(
      getOriginBaseUrl(clientConfig.hashRouter),
      window.location.href
    );
    if (afterLoginPath) setAfterLoginRedirectPath(afterLoginPath);

    return <Navigate to={getLoginPath()} replace />;
  }

  return (
    <SessionContextProvider key={session.userId} value={session}>
      <Outlet />
      {/* reset url from previous account */}
      {prevUserId && prevUserId !== userId && <Navigate to={getHomePath()} />}
    </SessionContextProvider>
  );
}
