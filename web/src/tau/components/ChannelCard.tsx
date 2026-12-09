// A channel's message (server/src/channels.ts, docs/channels.md), drawn by who it is from.
// - This chat's own call (say, join, leave): as its other calls, a card in the tool's colors that starts with what it
//   did, "Said in #tau", and what came of it on the right; what it said follows.
// - A message it got: in a quote, as a subagent's report is, that starts with who said it, "Fix the build in #tau",
//   and "mentioned you" on the right when it named this chat.
// A click opens the channel; a click on a name or a mention, that chat.
import { memo, useRef } from '../../lib/teact/teact';

import type { ApiMessage } from '../../api/types';
import type { ThemeKey } from '../../types';
import type { ApiTauPart } from '../api/types';

import buildClassName from '../../util/buildClassName';
import { openConversation } from '../api/session';
import { STRINGS } from '../strings';

import RichContent from '../../components/iv/RichContent';
import Spinner from '../../components/ui/Spinner';

import styles from './TauMessage.module.scss';

type OwnProps = {
  part: Extract<ApiTauPart, { type: 'channel' }>;
  theme: ThemeKey;
  message: ApiMessage;
};

const TEXT_FONT_ADJUST = 15 / 18;
const ACTION_TITLES = { say: STRINGS.ChannelSay, join: STRINGS.ChannelJoin, leave: STRINGS.ChannelLeave };
// How far the mouse may move between press and release for a click
const DRAG_PX = 4;

const ChannelCard = ({ part, theme, message }: OwnProps) => {
  const downAtRef = useRef<{ x: number; y: number }>();
  const {
    channelId, entryId, sender, action,
  } = part;

  function handleMouseDown(e: React.MouseEvent) {
    downAtRef.current = { x: e.clientX, y: e.clientY };
  }

  // A drag that selects text opens nothing, nor a click on a link or a mention in the text
  function shouldOpen(e: React.MouseEvent) {
    const from = downAtRef.current;
    const isDrag = from && Math.hypot(e.clientX - from.x, e.clientY - from.y) > DRAG_PX;
    return !isDrag && !(e.target as HTMLElement).closest('a');
  }

  function handleCardClick(e: React.MouseEvent) {
    if (channelId !== undefined && shouldOpen(e)) openConversation(channelId, entryId);
  }

  function handleSenderClick(e: React.MouseEvent) {
    if (sender?.conversationId === undefined || !shouldOpen(e)) return;
    e.stopPropagation();
    openConversation(sender.conversationId);
  }

  const senderName = sender && (
    <span
      className={buildClassName(
        styles.channelSender,
        sender.conversationId !== undefined && styles.clickable,
      )}
      onClick={handleSenderClick}
    >
      {sender.title}
    </span>
  );
  const text = part.text && (
    <RichContent
      blocks={part.text}
      theme={theme}
      fontSizeAdjust={TEXT_FONT_ADJUST}
      chatId={message.chatId}
      messageId={message.id}
    />
  );
  const state = part.state && (
    <span className={buildClassName(
      styles.channelState,
      part.isFailed && styles.failed,
      part.isMention && styles.channelMention,
    )}
    >
      {part.state}
    </span>
  );

  if (action) {
    return (
      <div
        className={buildClassName(styles.card, styles.tool, styles.channelCall)}
        data-tau-part="channel"
        data-tau-action={action}
        onMouseDown={handleMouseDown}
        onClick={handleCardClick}
      >
        <div className={styles.toolTitle}>
          <span className={buildClassName(styles.toolName, part.isFailed && styles.failed)}>
            {ACTION_TITLES[action]}
          </span>
          <span className={styles.channelName}>
            #
            {part.channel}
          </span>
          {state}
          {part.isWorking && <Spinner className={styles.spinner} color="gray" />}
        </div>
        {text && <div className={styles.channelCallText}>{text}</div>}
      </div>
    );
  }

  return (
    <div
      className={buildClassName(styles.card, styles.subagent, channelId !== undefined && styles.clickable)}
      data-tau-part="channel"
      onMouseDown={handleMouseDown}
      onClick={handleCardClick}
    >
      <div className={styles.quote}>
        <div className={styles.quoteHeader}>
          {senderName}
          <span className={styles.channelWhere}>
            {STRINGS.ChannelIn}
            {' '}
            <span className={styles.channelName}>
              #
              {part.channel}
            </span>
          </span>
          {state}
        </div>
      </div>
      {text && <div className={styles.answer}>{text}</div>}
    </div>
  );
};

export default memo(ChannelCard);
