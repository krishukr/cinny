/*
Cinny Project
Copyright 2021-present Ajay Bura
SPDX-License-Identifier: AGPL-3.0-only
https://cinny.in

Please see LICENSE file in root of repository for full details.
*/

import { WritableAtom } from 'jotai';
import { atomWithLocalStorage } from './utils/atomWithLocalStorage';
import { setLocalStorageItem } from '../../client/localStorage';
import { getSettingsStoreKey, readUserSettings } from './settingsStore';

export type DateFormat =
  | 'D MMM YYYY'
  | 'DD/MM/YYYY'
  | 'MM/DD/YYYY'
  | 'YYYY/MM/DD'
  | 'YYYY-MM-DD'
  | '';
export type MessageSpacing = '0' | '100' | '200' | '300' | '400' | '500';
export enum MessageLayout {
  Modern = 0,
  Compact = 1,
  Bubble = 2,
}

export interface Settings {
  themeId?: string;
  useSystemTheme: boolean;
  lightThemeId?: string;
  darkThemeId?: string;
  monochromeMode?: boolean;
  isMarkdown: boolean;
  editorToolbar: boolean;
  threadEditorToolbar: boolean;
  twitterEmoji: boolean;
  pageZoom: number;
  hideActivity: boolean;
  roomListShowAvatar: boolean;
  roomListByActivity: boolean;

  isPeopleDrawer: boolean;
  memberSortFilterIndex: number;
  enterForNewline: boolean;
  messageLayout: MessageLayout;
  bubbleOwnRight?: boolean;
  messageSpacing: MessageSpacing;
  mediaAutoLoad: boolean;
  urlPreview: boolean;
  encUrlPreview: boolean;
  showHiddenEvents: boolean;
  legacyUsernameColor: boolean;

  showNotifications: boolean;
  isNotificationSounds: boolean;

  hour24Clock: boolean;
  dateFormatString: string;

  developerTools: boolean;
}

const defaultSettings: Settings = {
  themeId: undefined,
  useSystemTheme: true,
  lightThemeId: undefined,
  darkThemeId: undefined,
  monochromeMode: false,
  isMarkdown: true,
  editorToolbar: false,
  threadEditorToolbar: false,
  twitterEmoji: false,
  pageZoom: 100,
  hideActivity: false,
  roomListShowAvatar: false,
  roomListByActivity: false,

  isPeopleDrawer: true,
  memberSortFilterIndex: 0,
  enterForNewline: false,
  messageLayout: 0,
  bubbleOwnRight: false,
  messageSpacing: '400',
  mediaAutoLoad: true,
  urlPreview: true,
  encUrlPreview: false,
  showHiddenEvents: false,
  legacyUsernameColor: false,

  showNotifications: true,
  isNotificationSounds: true,

  hour24Clock: false,
  dateFormatString: 'D MMM YYYY',

  developerTools: false,
};

export type SettingsAtom = WritableAtom<Settings, [Settings], void>;

export const makeSettingsAtom = (userId: string): SettingsAtom => {
  const settingsAtom = atomWithLocalStorage<Settings>(
    getSettingsStoreKey(userId),
    () => ({ ...defaultSettings, ...readUserSettings(window.localStorage, userId) }),
    (key, settings) => {
      setLocalStorageItem(key, settings);
    }
  );

  return settingsAtom;
};

export const clearSettingsStore = (userId: string) => {
  localStorage.removeItem(getSettingsStoreKey(userId));
};
