// How full the chat's context is, as a ring in its header in place of Web A's search button (docs/web.md "The chat's
// header"): the share of the model's window the latest response used, in the accent color, orange from 80% and red
// from 95%, as the context nears its end; a click shows the usage as the ⋯ menu's Usage submenu did (iOS's
// `usageItems`): the context, the spend, tokens in and out, the cache, and the spend by model.
import { memo, useEffect, useRef, useState } from '../../lib/teact/teact';

import type { IAnchorPosition } from '../../types';
import type { Usage } from '../api/agent';

import buildClassName from '../../util/buildClassName';
import {
  contextPercent, describeContext, formatCost, formatTokens, onAgentChange, usageOf,
} from '../api/agent';
import { onConversationChange } from '../api/session';
import { STRINGS } from '../strings';

import useLastCallback from '../../hooks/useLastCallback';

import Button from '../../components/ui/Button';
import Menu from '../../components/ui/Menu';
import MenuItem, { MenuItemSubtitle, MenuItemTitle } from '../../components/ui/MenuItem';
import MenuSeparator from '../../components/ui/MenuSeparator';

import styles from './UsageRing.module.scss';

const SIZE = 22;
const STROKE = 2.5;
const RADIUS = (SIZE - STROKE) / 2;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;
const WARN_PERCENT = 80;
const FULL_PERCENT = 95;
// A chat streaming changes many times a second; the ring needs no more than this
const THROTTLE_MS = 500;

/** The chat's usage, again as the chat changes (at most twice a second) and as its model does */
function useUsage(chatId: string) {
  const [usage, setUsage] = useState<Usage>(() => usageOf(chatId));
  useEffect(() => {
    setUsage(usageOf(chatId));
    let timer: number | undefined;
    const update = () => {
      if (timer !== undefined) return;
      timer = window.setTimeout(() => {
        timer = undefined;
        setUsage(usageOf(chatId));
      }, THROTTLE_MS);
    };
    const offConversation = onConversationChange((conversationId) => {
      if (conversationId === undefined || String(conversationId) === chatId) update();
    });
    const offAgent = onAgentChange(update);
    return () => {
      offConversation();
      offAgent();
      clearTimeout(timer);
    };
  }, [chatId]);
  return usage;
}

function UsageRow({ title, value }: { title: string; value: string }) {
  return (
    <MenuItem disabled className="tau-usage-row">
      <MenuItemTitle>{title}</MenuItemTitle>
      <MenuItemSubtitle>{value}</MenuItemSubtitle>
    </MenuItem>
  );
}

const UsageRing = ({ chatId }: { chatId: string }) => {
  const usage = useUsage(chatId);
  const [anchor, setAnchor] = useState<IAnchorPosition | undefined>();
  const [isOpen, setIsOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>();
  const percent = contextPercent(usage);
  const fill = Math.min(100, percent ?? 0) / 100;
  const label = percent !== undefined ? `${STRINGS.UsageContext} ${percent}% ${STRINGS.UsageFull}`
    : `${STRINGS.UsageContext}: ${describeContext(usage)}`;

  const open = useLastCallback(() => {
    const rect = buttonRef.current!.getBoundingClientRect();
    setAnchor({ x: rect.right, y: rect.bottom });
    setIsOpen(true);
  });

  return (
    <>
      <Button
        ref={buttonRef}
        round
        size="smaller"
        color="translucent"
        className={buildClassName(styles.button, isOpen && 'active')}
        ariaLabel={label}
        onClick={open}
      >
        <svg
          className={buildClassName(
            styles.ring,
            percent !== undefined && percent >= WARN_PERCENT && styles.warn,
            percent !== undefined && percent >= FULL_PERCENT && styles.full,
          )}
          width={SIZE}
          height={SIZE}
          viewBox={`0 0 ${SIZE} ${SIZE}`}
          data-percent={percent}
        >
          <circle className={styles.track} cx={SIZE / 2} cy={SIZE / 2} r={RADIUS} stroke-width={STROKE} />
          <circle
            className={styles.value}
            cx={SIZE / 2}
            cy={SIZE / 2}
            r={RADIUS}
            stroke-width={STROKE}
            stroke-dasharray={`${CIRCUMFERENCE * fill} ${CIRCUMFERENCE}`}
            transform={`rotate(-90 ${SIZE / 2} ${SIZE / 2})`}
          />
        </svg>
      </Button>
      {anchor && (
        <Menu
          isOpen={isOpen}
          className={buildClassName('tau-usage-menu', styles.menu)}
          positionX="right"
          style={`left: ${anchor.x}px;top: ${anchor.y}px;`}
          withPortal
          onClose={() => setIsOpen(false)}
          onCloseAnimationEnd={() => setAnchor(undefined)}
        >
          <UsageRow title={STRINGS.UsageContext} value={describeContext(usage)} />
          <UsageRow title={STRINGS.UsageCost} value={formatCost(usage.cost)} />
          <MenuSeparator />
          <UsageRow
            title={STRINGS.UsageTokens}
            value={`${formatTokens(usage.total.input)} in, ${formatTokens(usage.total.output)} out`}
          />
          <UsageRow
            title={STRINGS.UsageCached}
            value={`${formatTokens(usage.total.cacheRead)} read, ${formatTokens(usage.total.cacheWrite)} written`}
          />
          {usage.models.length > 1 && <MenuSeparator />}
          {usage.models.length > 1 && usage.models.map(({ model, usage: each }) => (
            <UsageRow key={model} title={model.split('/').at(-1)!} value={formatCost(each.cost)} />
          ))}
        </Menu>
      )}
    </>
  );
};

export default memo(UsageRing);
