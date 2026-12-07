/*
Cinny Project
Copyright 2021-present Ajay Bura
SPDX-License-Identifier: AGPL-3.0-only
https://cinny.in

Please see LICENSE file in root of repository for full details.
*/

import React, { useState } from 'react';
import { Box, Button, Header, Icon, IconButton, Icons, Spinner, Text, color, config } from 'folds';
import { Modal500 } from '../../../components/Modal500';
import { SequenceCard } from '../../../components/sequence-card';
import { SettingTile } from '../../../components/setting-tile';
import { SequenceCardStyle } from '../styles.css';
import type { WebPushControls } from './WebPushNotification';

export function DangerZone({
  supported,
  status,
  change,
  onReset,
}: WebPushControls & { onReset: () => void }) {
  const [confirmAction, setConfirmAction] = useState<'recreate' | 'reset'>();
  const canRecreate =
    supported &&
    ((status.data !== undefined && status.data !== 'disabled') || change.variables === 'enable');
  const isReset = confirmAction === 'reset';
  const recreateError = change.variables === 'recreate' ? change.error : null;
  const resetError = change.variables === 'reset' ? change.error : null;

  const close = () => setConfirmAction(undefined);
  const handleConfirm = () => {
    if (!confirmAction) return;
    change.mutate(confirmAction, { onSettled: isReset ? onReset : undefined });
    close();
  };

  return (
    <Box direction="Column" gap="100">
      <Text size="L400" style={{ color: color.Critical.Main }}>
        Danger Zone
      </Text>
      <SequenceCard className={SequenceCardStyle} variant="SurfaceVariant" direction="Column">
        <SettingTile
          title="Recreate Push Notification Subscription"
          description={
            <Box direction="Column" gap="100">
              <Text as="span" size="T200">
                Replace this browser’s subscription if repair does not work. Other local accounts
                may share it and prevent replacement.
              </Text>
              {recreateError && (
                <Text as="span" size="T200" style={{ color: color.Critical.Main }}>
                  {recreateError.message}
                </Text>
              )}
              {change.isSuccess && change.variables === 'recreate' && (
                <Text as="span" size="T200" style={{ color: color.Success.Main }}>
                  The browser subscription was recreated.
                </Text>
              )}
            </Box>
          }
          after={
            change.isPending && change.variables === 'recreate' ? (
              <Spinner variant="Secondary" />
            ) : (
              <Button
                size="300"
                radii="300"
                variant="Secondary"
                fill="Soft"
                outlined
                onClick={() => setConfirmAction('recreate')}
                disabled={!canRecreate || change.isPending}
              >
                <Text size="B300">Recreate</Text>
              </Button>
            )
          }
        />
      </SequenceCard>
      <SequenceCard className={SequenceCardStyle} variant="SurfaceVariant" direction="Column">
        <SettingTile
          title="Reset All Push Notifications"
          description={
            <Box direction="Column" gap="100">
              <Text as="span" size="T200">
                Remove all pushers for this account, including email and notifications on other
                devices. Other Matrix accounts are unaffected.
              </Text>
              {resetError && (
                <Text as="span" size="T200" style={{ color: color.Critical.Main }}>
                  {resetError.message}
                </Text>
              )}
              {change.isSuccess && change.variables === 'reset' && (
                <Text as="span" size="T200" style={{ color: color.Success.Main }}>
                  All pushers for this account were removed.
                </Text>
              )}
            </Box>
          }
          after={
            change.isPending && change.variables === 'reset' ? (
              <Spinner variant="Secondary" />
            ) : (
              <Button
                size="300"
                radii="300"
                variant="Critical"
                fill="Soft"
                outlined
                onClick={() => setConfirmAction('reset')}
                disabled={change.isPending}
              >
                <Text size="B300">Reset All</Text>
              </Button>
            )
          }
        />
      </SequenceCard>
      {confirmAction && (
        <Modal500 requestClose={close}>
          <Header style={{ padding: `0 ${config.space.S400}` }} variant="Surface" size="500">
            <Box grow="Yes">
              <Text size="H4">
                {isReset ? 'Reset All Push Notifications' : 'Recreate Subscription'}
              </Text>
            </Box>
            <IconButton size="300" radii="300" aria-label="Close" onClick={close}>
              <Icon size="100" src={Icons.Cross} />
            </IconButton>
          </Header>
          <Box style={{ padding: config.space.S400 }} direction="Column" gap="400">
            <Text>
              {isReset
                ? 'This removes all pushers for this account, including email and other devices. You will need to set them up again.'
                : 'This replaces the browser subscription. Other local accounts may share it and can prevent replacement.'}
            </Text>
            <Box direction="Column" gap="200" style={{ paddingTop: config.space.S200 }}>
              <Button variant="Critical" fill="Solid" onClick={handleConfirm}>
                <Text size="B400">{isReset ? 'Reset All' : 'Recreate'}</Text>
              </Button>
              <Button variant="Secondary" fill="Soft" onClick={close}>
                <Text size="B400">Cancel</Text>
              </Button>
            </Box>
          </Box>
        </Modal500>
      )}
    </Box>
  );
}
