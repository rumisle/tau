// The chat list's chrome, iOS's in Web A's left column (docs/web.md "The chat list's chrome"):
// - the button at the top of the list folds it away, the chat taking the whole window, and unfolds it again from the
//   chat's header (Web A's main menu is not there: what it held has a place below);
// - New Chat at the top right of the list, as iOS's compose button in its navigation bar (a right-click picks the
//   server, with several), and in the chat's header while the list is folded, as iOS's chat has it;
// - Accounts and Settings at the bottom of the list, iOS's other two tabs; Servers are in Settings, as iOS has them.
import { memo, useEffect, useState } from '../../lib/teact/teact';
import { getActions } from '../../global';

import { SettingsScreens } from '../../types';

import buildClassName from '../../util/buildClassName';
import { hostOf, openNewChat, servers } from '../api/session';
import { STRINGS } from '../strings';

import useAppLayout from '../../hooks/useAppLayout';

import Icon from '../../components/common/icons/Icon';
import Button from '../../components/ui/Button';
import Menu from '../../components/ui/Menu';
import MenuItem from '../../components/ui/MenuItem';
import { useAccountsAttention } from './AccountsSettings';

import styles from './ChatListChrome.module.scss';

const COLLAPSED_KEY = 'tau.chatListCollapsed';
const COLLAPSED_CLASS = 'tau-chat-list-collapsed';

let isCollapsed = localStorage.getItem(COLLAPSED_KEY) === '1';
const listeners = new Set<NoneToVoidFunction>();
document.body.classList.toggle(COLLAPSED_CLASS, isCollapsed);

/** Whether the list is folded away (on a window wide enough for both; a narrower one has Web A's own toggle) */
export function useIsChatListCollapsed() {
  const [value, setValue] = useState(isCollapsed);
  useEffect(() => {
    const listener = () => setValue(isCollapsed);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);
  return value;
}

function setCollapsed(value: boolean) {
  isCollapsed = value;
  localStorage.setItem(COLLAPSED_KEY, value ? '1' : '0');
  document.body.classList.toggle(COLLAPSED_CLASS, value);
  for (const listener of listeners) listener();
}

/** Folds the list away or back; on a narrow window, where Web A lays the list over the chat, its own toggle */
function useToggleList() {
  const { isDesktop } = useAppLayout();
  return () => {
    if (isDesktop) setCollapsed(!isCollapsed);
    else getActions().toggleLeftColumn();
  };
}

/** The button at the top left of the list: folds it away */
export const TauListButton = memo(() => {
  const toggle = useToggleList();
  return (
    <Button
      round
      size="smaller"
      color="translucent"
      className={styles.listButton}
      ariaLabel={STRINGS.HideChatList}
      onClick={toggle}
    >
      <Icon name="sidebar" />
    </Button>
  );
});

/** In the chat's header while the list is folded away: unfolds it */
export const TauShowListButton = memo(() => {
  const isListCollapsed = useIsChatListCollapsed();
  const { isDesktop } = useAppLayout();
  const toggle = useToggleList();
  if (!isListCollapsed || !isDesktop) return undefined;
  return (
    <Button
      round
      size="smaller"
      color="translucent"
      className={styles.showListButton}
      ariaLabel={STRINGS.ShowChatList}
      onClick={toggle}
    >
      <Icon name="sidebar" />
    </Button>
  );
});

type ComposeProps = {
  /** In the chat's header: only while the list is folded away, where the list's own is not to be seen */
  isInHeader?: boolean;
};

/** New Chat, on the server used last; a right-click, with several servers, picks one */
export const TauComposeButton = memo(({ isInHeader }: ComposeProps) => {
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const isListCollapsed = useIsChatListCollapsed();
  const { isDesktop } = useAppLayout();
  if (isInHeader && (!isListCollapsed || !isDesktop)) return undefined;
  return (
    <div className={styles.compose}>
      <Button
        round
        size="smaller"
        color="translucent"
        ariaLabel={STRINGS.NewChat}
        onClick={() => openNewChat()}
        onContextMenu={(e) => {
          e.preventDefault();
          if (servers().length > 1) setIsMenuOpen(true);
        }}
      >
        <Icon name="edit" />
      </Button>
      <Menu
        isOpen={isMenuOpen}
        positionX="right"
        positionY="top"
        autoClose
        onClose={() => setIsMenuOpen(false)}
      >
        {servers().map((server) => (
          <MenuItem key={server.slot} icon="edit" onClick={() => openNewChat(server.slot)}>
            {hostOf(server.origin)}
          </MenuItem>
        ))}
      </Menu>
    </div>
  );
});

// Accounts opened from the list goes back to it, as a tab of its own (iOS's), not to Settings
let isAccountsFromList = false;

export function takeAccountsFromList() {
  const value = isAccountsFromList;
  isAccountsFromList = false;
  return value;
}

/** Accounts and Settings, at the bottom of the list, as iOS's tabs beside Chats */
export const TauListFooter = memo(() => {
  const attention = useAccountsAttention();
  const openAccounts = () => {
    isAccountsFromList = true;
    getActions().openSettingsScreen({ screen: SettingsScreens.ActiveSessions });
  };
  const openSettings = () => getActions().openSettingsScreen({ screen: SettingsScreens.Main });
  return (
    <div className={styles.footer}>
      <button type="button" className={styles.tab} onClick={openAccounts}>
        <span className={styles.tabIcon}>
          <Icon name="user" />
          {attention > 0 && <span className={styles.badge}>{attention}</span>}
        </span>
        <span className={styles.tabTitle}>{STRINGS.Accounts}</span>
      </button>
      <button type="button" className={buildClassName(styles.tab)} onClick={openSettings}>
        <span className={styles.tabIcon}><Icon name="settings" /></span>
        <span className={styles.tabTitle}>{STRINGS.Settings}</span>
      </button>
    </div>
  );
});
