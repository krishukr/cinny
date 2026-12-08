/*
Cinny Project
Copyright 2021-present Ajay Bura
SPDX-License-Identifier: AGPL-3.0-only
https://cinny.in

Please see LICENSE file in root of repository for full details.
*/

import {
  as,
  Badge,
  Box,
  color,
  ContainerColor,
  MainColor,
  Text,
  Tooltip,
  TooltipProvider,
  toRem,
} from 'folds';
import React, { ReactNode, useId } from 'react';
import { Presence } from 'neurone/lib/api/types';
import * as css from './styles.css';
import { usePresenceLabel } from '../../hooks/useUserPresence';
import { useSetting } from '../../state/hooks/settings';
import { Time } from '../message/Time';

const PresenceToColor: Record<Presence, MainColor> = {
  online: 'Success',
  unavailable: 'Critical',
  offline: 'Secondary',
};

function LastSeen({ ts }: { ts: number }) {
  const [hour24Clock] = useSetting('hour24Clock');
  const [dateFormatString] = useSetting('dateFormatString');

  return (
    <Box alignItems="Baseline" gap="100" wrap="Wrap">
      <Text size="T200">Last seen</Text>
      <Time ts={ts} hour24Clock={hour24Clock} dateFormatString={dateFormatString} />
    </Box>
  );
}

type PresenceBadgeProps = {
  presence: Presence;
  lastActiveTs?: number;
  size?: '200' | '300' | '400' | '500';
};
export function PresenceBadge({ presence, lastActiveTs, size }: PresenceBadgeProps) {
  const label = usePresenceLabel();
  const badgeLabelId = useId();

  return (
    <TooltipProvider
      position="Right"
      align="Center"
      offset={4}
      delay={200}
      tooltip={
        <Tooltip id={badgeLabelId}>
          <Box style={{ maxWidth: toRem(250) }} alignItems="Baseline" gap="100" wrap="Wrap">
            <Text size="L400">{label[presence]}</Text>
            {presence !== 'online' && lastActiveTs !== undefined && <LastSeen ts={lastActiveTs} />}
          </Box>
        </Tooltip>
      }
    >
      {(triggerRef) => (
        <Badge
          aria-labelledby={badgeLabelId}
          ref={triggerRef}
          size={size}
          variant={PresenceToColor[presence]}
          fill={presence === 'offline' ? 'Soft' : 'Solid'}
          radii="Pill"
        />
      )}
    </TooltipProvider>
  );
}

type AvatarPresenceProps = {
  badge: ReactNode;
  variant?: ContainerColor;
};
export const AvatarPresence = as<'div', AvatarPresenceProps>(
  ({ as: AsAvatarPresence, badge, variant = 'Surface', children, ...props }, ref) => (
    <Box as={AsAvatarPresence} className={css.AvatarPresence} {...props} ref={ref}>
      {badge && (
        <div
          className={css.AvatarPresenceBadge}
          style={{ backgroundColor: color[variant].Container }}
        >
          {badge}
        </div>
      )}
      {children}
    </Box>
  )
);
