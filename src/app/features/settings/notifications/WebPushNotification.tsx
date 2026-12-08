/*
Cinny Project
Copyright 2021-present Ajay Bura
SPDX-License-Identifier: AGPL-3.0-only
https://cinny.in

Please see LICENSE file in root of repository for full details.
*/

import React from 'react';
import { Box, Button, Spinner, Switch, Text, color } from 'folds';
import type { WebPushConfig } from '../../../../push/webPush';
import { getWebPushRefs } from '../../../../client/webPushLifecycle';
import type { useChangeWebPush, useWebPushStatus } from '../../../hooks/useWebPush';
import { SettingTile } from '../../../components/setting-tile';
import { useSession } from '../../../hooks/useSessions';

const BACKGROUND_NOTIFICATIONS = 'Background Notifications';

export type WebPushControls = {
  supported: boolean;
  status: ReturnType<typeof useWebPushStatus>;
  change: ReturnType<typeof useChangeWebPush>;
};

function WebPushSwitch({
  config,
  supported,
  status,
  change,
}: WebPushControls & { config: WebPushConfig }) {
  const session = useSession();
  const canRepair = status.data === 'needs-repair' || status.data === 'needs-cleanup';
  const hasRegistration = status.data !== undefined && status.data !== 'disabled';

  let control: React.ReactNode;
  if (supported) {
    if (status.isPending || change.isPending) {
      control = <Spinner variant="Secondary" />;
    } else if (status.data === undefined) {
      control = (
        <Button size="300" radii="300" onClick={() => status.refetch()}>
          <Text size="B300">Retry</Text>
        </Button>
      );
    } else {
      control = (
        <Switch
          value={hasRegistration}
          onChange={(on) => change.mutate(on ? 'enable' : 'disable')}
        />
      );
    }
  }

  const canDisableWithoutStatus =
    status.data === undefined &&
    !change.isPending &&
    (!supported || status.isError) &&
    getWebPushRefs(session, config).length > 0;
  const maintenance = change.variables === 'reset' || change.variables === 'recreate';
  const error = (maintenance ? null : change.error) ?? status.error;
  return (
    <>
      <SettingTile
        title={BACKGROUND_NOTIFICATIONS}
        description={
          <Box direction="Column" gap="200">
            <Text as="span" size="T200">
              {!supported && 'Background notifications are unavailable in this browser.'}
              {supported &&
                status.data === 'needs-repair' &&
                'Reconnect this browser to receive background notifications.'}
              {supported &&
                status.data === 'needs-cleanup' &&
                'Use Repair to remove old subscriptions for this browser.'}
              {supported &&
                !canRepair &&
                'Receive notifications for this account even when Cinny is closed.'}
            </Text>
            {error && (
              <Text as="span" style={{ color: color.Critical.Main }} size="T200">
                {error.message}
              </Text>
            )}
          </Box>
        }
        after={control}
      />
      {canDisableWithoutStatus && (
        <SettingTile
          title="Disable Background Notifications"
          description="Turn off background notifications for this account in this browser."
          after={
            <Button size="300" variant="Critical" onClick={() => change.mutate('disable')}>
              <Text size="B300">Disable</Text>
            </Button>
          }
        />
      )}
      {canRepair && supported && (
        <SettingTile
          title="Repair Background Notifications"
          description="Reconnect this account without replacing a subscription shared by other accounts."
          after={
            <Button size="300" onClick={() => change.mutate('repair')} disabled={change.isPending}>
              <Text size="B300">Repair</Text>
            </Button>
          }
        />
      )}
    </>
  );
}

export function WebPushNotification({
  config,
  ...controls
}: WebPushControls & { config?: WebPushConfig }) {
  if (!config) {
    return (
      <SettingTile
        title={BACKGROUND_NOTIFICATIONS}
        description="Background notifications are not configured for this Cinny installation."
      />
    );
  }

  return <WebPushSwitch config={config} {...controls} />;
}
