// A timer's fire (server/src/timers.ts, docs/timers.md), in a quote as a channel's message this chat got: the timer's
// title in the accent, its schedule, which fire on the right, and the prompt the chat read
import { memo } from '../../lib/teact/teact';

import type { ApiMessage } from '../../api/types';
import type { ThemeKey } from '../../types';
import type { ApiTauPart } from '../api/types';

import buildClassName from '../../util/buildClassName';

import RichContent from '../../components/iv/RichContent';

import styles from './TauMessage.module.scss';

type OwnProps = {
  part: Extract<ApiTauPart, { type: 'timer' }>;
  theme: ThemeKey;
  message: ApiMessage;
};

const TEXT_FONT_ADJUST = 15 / 18;

const TimerCard = ({ part, theme, message }: OwnProps) => {
  return (
    <div className={buildClassName(styles.card, styles.subagent)} data-tau-part="timer">
      <div className={styles.quote}>
        <div className={styles.quoteHeader}>
          <span className={styles.channelSender}>{part.title}</span>
          <span className={styles.channelWhere}>{part.schedule}</span>
          <span className={styles.channelState}>{part.state}</span>
        </div>
      </div>
      <div className={styles.answer}>
        <RichContent
          blocks={part.prompt}
          theme={theme}
          fontSizeAdjust={TEXT_FONT_ADJUST}
          chatId={message.chatId}
          messageId={message.id}
        />
      </div>
    </div>
  );
};

export default memo(TimerCard);
