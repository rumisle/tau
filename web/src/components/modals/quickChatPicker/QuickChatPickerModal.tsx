import { memo } from '../../../lib/teact/teact';
import { getActions } from '../../../global';

import { IS_TAU } from '../../../tau/config'; // tau: see below

import useLang from '../../../hooks/useLang';
import useLastCallback from '../../../hooks/useLastCallback';

import ChatSwitcher from '../../../tau/components/ChatSwitcher'; // tau: see below
import RecipientPicker from '../../common/RecipientPicker';

export type OwnProps = {
  modal?: boolean;
};

const QuickChatPickerModal = ({
  modal,
}: OwnProps) => {
  const { closeQuickChatPicker, openChat } = getActions();

  const lang = useLang();
  const isOpen = Boolean(modal);

  const handleSelectRecipient = useLastCallback((peerId: string) => {
    openChat({ id: peerId, shouldReplaceHistory: true });
    closeQuickChatPicker();
  });

  if (IS_TAU) return <ChatSwitcher isOpen={isOpen} onClose={closeQuickChatPicker} />; // tau: tau's chats, New Chat
  return (
    <RecipientPicker
      isOpen={isOpen}
      title={lang('SelectChat')}
      searchPlaceholder={lang('Search')}
      onSelectRecipient={handleSelectRecipient}
      onClose={closeQuickChatPicker}
    />
  );
};

export default memo(QuickChatPickerModal);
