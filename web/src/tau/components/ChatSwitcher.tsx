// Cmd+K (Ctrl+K), in place of Web A's chat picker, whose list is Telegram's (Saved Messages, contacts, chats one can
// forward to): New Chat first while nothing is typed, as the app's New Chat starts one (on the server used last), then
// the chats, most recently active first; typing filters them by title, the archived ones too. Up and Down move, Enter
// opens the one marked (the first by default), Esc closes.
import {
  memo, useEffect, useLayoutEffect, useMemo, useRef, useState,
} from '../../lib/teact/teact';
import { getActions, getGlobal } from '../../global';

import buildClassName from '../../util/buildClassName';
import { openNewChat, switcherChatIds } from '../api/session';
import { STRINGS } from '../strings';

import useLang from '../../hooks/useLang';
import useLastCallback from '../../hooks/useLastCallback';

import Avatar from '../../components/common/Avatar';
import Icon from '../../components/common/icons/Icon';
import PickerItem from '../../components/common/pickers/PickerItem';
import PickerSearchField from '../../components/common/pickers/PickerSearchField';
import Modal from '../../components/ui/Modal';

import '../../components/common/pickers/ChatOrUserPicker.scss';
import styles from './ChatSwitcher.module.scss';

const NEW_CHAT = 'new';
const FOCUS_DELAY_MS = 50;

type OwnProps = {
  isOpen: boolean;
  onClose: NoneToVoidFunction;
};

const ChatSwitcher = ({ isOpen, onClose }: OwnProps) => {
  const lang = useLang();
  const [query, setQuery] = useState('');
  const [marked, setMarked] = useState(0);
  // Read by the keys at once: a key right after another comes before the render
  const markedRef = useRef(0);
  const mark = (index: number) => {
    markedRef.current = index;
    setMarked(index);
  };
  const inputRef = useRef<HTMLInputElement>();
  const listRef = useRef<HTMLDivElement>();

  // The rows: New Chat while nothing is typed, then the chats whose title has every word typed
  const rows = useMemo(() => {
    if (!isOpen) return [];
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const chats = getGlobal().chats.byId;
    const ids = switcherChatIds(words.length > 0).filter((id) => {
      const title = (chats[id]?.title ?? '').toLowerCase();
      return words.every((word) => title.includes(word));
    });
    return words.length ? ids : [NEW_CHAT, ...ids];
  }, [isOpen, query]);

  useEffect(() => {
    mark(0);
  }, [query, isOpen]);

  // The field takes the keys at once, once the modal is in the page
  useEffect(() => {
    if (!isOpen) {
      setQuery('');
      return undefined;
    }
    inputRef.current?.focus();
    const timer = window.setTimeout(() => inputRef.current?.focus(), FOCUS_DELAY_MS);
    return () => clearTimeout(timer);
  }, [isOpen]);

  // The marked row in view as it moves
  useEffect(() => {
    listRef.current?.children[marked]?.scrollIntoView({ block: 'nearest' });
  }, [marked]);

  const open = (row: string | undefined) => {
    if (!row) return;
    onClose();
    if (row === NEW_CHAT) openNewChat();
    else getActions().openChat({ id: row, shouldReplaceHistory: true });
  };

  // Up, Down and Enter wherever the focus is while it is open (a key pressed as it opens comes before the field's focus)
  const handleKeyDown = useLastCallback((e: KeyboardEvent) => {
    if (e.isComposing) return;
    // A character typed before the field took the focus goes into it
    if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && document.activeElement !== inputRef.current) {
      inputRef.current?.focus();
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      mark((rows.length + markedRef.current + step) % Math.max(rows.length, 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      open(rows[markedRef.current]);
    }
  });

  // As it renders, before a key can come
  useLayoutEffect(() => {
    if (!isOpen) return undefined;
    document.addEventListener('keydown', handleKeyDown, true);
    return () => document.removeEventListener('keydown', handleKeyDown, true);
  }, [isOpen, handleKeyDown]);

  const global = getGlobal();
  return (
    // No title nor close button, as a desktop's switcher: the field is the top, Esc or a click outside closes it
    <Modal
      isOpen={isOpen}
      className={buildClassName('ChatOrUserPicker', styles.root)}
      onClose={onClose}
    >
      <div className="picker-header">
        <PickerSearchField
          inputRef={inputRef}
          value={query}
          placeholder={lang('Search')}
          onChange={setQuery}
        />
      </div>
      <div ref={listRef} className="picker-list custom-scroll" role="listbox">
        {rows.map((row, index) => {
          const isMarked = index === marked;
          const className = buildClassName(styles.row, isMarked && styles.marked);
          if (row === NEW_CHAT) {
            return (
              <PickerItem
                key={row}
                className={className}
                title={STRINGS.NewChat}
                avatarElement={<span className={styles.newChat}><Icon name="edit" /></span>}
                ripple
                onClick={() => open(row)}
              />
            );
          }
          const chat = global.chats.byId[row];
          return (
            <PickerItem
              key={row}
              className={className}
              title={chat?.title ?? ''}
              avatarElement={<Avatar peer={global.users.byId[row] ?? chat} size="medium" />}
              ripple
              onClick={() => open(row)}
            />
          );
        })}
        {rows.length === 0 && <p className={styles.empty}>{lang('ChatListSearchNoResults')}</p>}
      </div>
    </Modal>
  );
};

export default memo(ChatSwitcher);
