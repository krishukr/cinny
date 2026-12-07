/*
Cinny Project
Copyright 2021-present Ajay Bura
SPDX-License-Identifier: AGPL-3.0-only
https://cinny.in

Please see LICENSE file in root of repository for full details.
*/

import React, { useState } from 'react';
import { Box, Text, IconButton, Icon, Icons, Scroll } from 'folds';
import { Page, PageContent, PageHeader } from '../../../components/page';
import { SystemNotification } from './SystemNotification';
import { AllMessagesNotifications } from './AllMessages';
import { SpecialMessagesNotifications } from './SpecialMessages';
import { KeywordMessagesNotifications } from './KeywordMessages';
import { SequenceCard } from '../../../components/sequence-card';
import { SequenceCardStyle } from '../styles.css';
import { SettingTile } from '../../../components/setting-tile';
import { useClientConfig } from '../../../hooks/useClientConfig';
import { supportsWebPush, useChangeWebPush, useWebPushStatus } from '../../../hooks/useWebPush';
import { parseWebPushConfig } from '../../../../push/webPush';
import { WebPushNotification } from './WebPushNotification';
import { DangerZone } from './DangerZone';

type NotificationsProps = {
  requestClose: () => void;
};
export function Notifications({ requestClose }: NotificationsProps) {
  const { pushNotificationDetails } = useClientConfig();
  const config = parseWebPushConfig(pushNotificationDetails);
  const supported = supportsWebPush();
  const status = useWebPushStatus(config, supported);
  const change = useChangeWebPush(config);
  const [emailRefresh, setEmailRefresh] = useState(0);
  const webPushControls = { supported, status, change };

  return (
    <Page>
      <PageHeader outlined={false}>
        <Box grow="Yes" gap="200">
          <Box grow="Yes" alignItems="Center" gap="200">
            <Text size="H3" truncate>
              Notifications
            </Text>
          </Box>
          <Box shrink="No">
            <IconButton onClick={requestClose} variant="Surface">
              <Icon src={Icons.Cross} />
            </IconButton>
          </Box>
        </Box>
      </PageHeader>
      <Box grow="Yes">
        <Scroll hideTrack visibility="Hover">
          <PageContent>
            <Box direction="Column" gap="700">
              <SystemNotification
                emailRefresh={emailRefresh}
                webPush={
                  pushNotificationDetails !== undefined && (
                    <WebPushNotification config={config} {...webPushControls} />
                  )
                }
              />
              <AllMessagesNotifications />
              <SpecialMessagesNotifications />
              <KeywordMessagesNotifications />
              <Box direction="Column" gap="100">
                <Text size="L400">Block Messages</Text>
                <SequenceCard
                  className={SequenceCardStyle}
                  variant="SurfaceVariant"
                  direction="Column"
                  gap="400"
                >
                  <SettingTile
                    description={'This option has been moved to "Account > Block Users" section.'}
                  />
                </SequenceCard>
              </Box>
              {config && (
                <DangerZone
                  {...webPushControls}
                  onReset={() => setEmailRefresh((previous) => previous + 1)}
                />
              )}
            </Box>
          </PageContent>
        </Scroll>
      </Box>
    </Page>
  );
}
