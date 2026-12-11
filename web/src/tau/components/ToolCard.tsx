// A tool call's card, as the iOS app draws it (`toolCardContent` in ios/Tau/Chat/ChatMessageItem.swift): the tool, what
// it works on, the command, the output's last lines; a click shows it all. While it runs, a spinner and its time.
import { memo, useRef, useState } from '../../lib/teact/teact';

import type { ApiTauPart, ApiTauToolItem } from '../api/types';

import buildClassName from '../../util/buildClassName';
import { formatCompactTimestamp } from '../../util/localization/dateFormat';
import { STRINGS } from '../strings';
import { clipLines, formatDuration, formatElapsed } from './format';

import useIntervalForceUpdate from '../../hooks/schedulers/useIntervalForceUpdate';
import useAsync from '../../hooks/useAsync';
import useLang from '../../hooks/useLang';
import useMedia from '../../hooks/useMedia';

import Spinner from '../../components/ui/Spinner';

import styles from './TauMessage.module.scss';

// A collapsed card shows a command's first lines and its output's last, as iOS does
const COMMAND_LINES = 3;
const OUTPUT_LINES = 6;
const DIFF_LINES = 10;
// Lines of a script's calls, a search's hits, a read's messages
const ITEMS = 3;
const EXPANDED_LINES = 200;
const TICK_MS = 1000;
// How far the mouse may move between press and release for a click
const DRAG_PX = 4;

const ToolCard = ({ part }: { part: Extract<ApiTauPart, { type: 'tool' }> }) => {
  const [isExpanded, setIsExpanded] = useState(false);
  const downAt = useRef<{ x: number; y: number }>();
  const isRunning = part.status === 'running';
  // A call at work has a spinner; a command its call left running runs in the background, its time saying so
  const isActive = isRunning && !part.isBackground;
  // While it runs, its time ticks; then how long it took
  useIntervalForceUpdate(isRunning ? TICK_MS : undefined);
  const command = part.command
    && clipLines(part.command, isExpanded ? EXPANDED_LINES : part.commandLines ?? COMMAND_LINES, true);
  const output = part.output && clipLines(
    part.output, isExpanded ? EXPANDED_LINES : part.outputLines ?? OUTPUT_LINES, Boolean(part.isOutputFromStart),
  );
  const diff = part.diff && clipLines(part.diff, isExpanded ? EXPANDED_LINES : DIFF_LINES, true);
  const elapsed = isRunning && part.startedAt ? Date.now() - part.startedAt : undefined;
  const time = elapsed !== undefined
    ? (part.isBackground ? `background ${formatElapsed(elapsed)}`
      : elapsed >= 1000 ? formatElapsed(elapsed) : undefined)
    : part.durationMs !== undefined && part.durationMs >= 1000 ? formatDuration(part.durationMs) : undefined;
  const { result: highlighted } = useAsync(() => highlight(command, part.language), [command, part.language]);
  const { result: highlightedOutput } = useAsync(
    () => highlight(output, part.outputLanguage), [output, part.outputLanguage],
  );
  const error = part.error && clipLines(part.error, isExpanded ? EXPANDED_LINES : COMMAND_LINES, true);
  // A card of sections (a script's): the command, its lines, what it wrote, its error, apart
  const hasSections = Boolean(part.items || part.itemsEmpty || part.error);

  return (
    <div
      className={buildClassName(styles.card, styles.tool, isExpanded && styles.expanded)}
      data-tau-part="tool"
      data-tau-tool={part.title}
      data-tau-status={part.status}
      data-tau-expanded={isExpanded || undefined}
      // A click opens or closes it; a drag that selects its text does not
      onMouseDown={(e) => {
        downAt.current = { x: e.clientX, y: e.clientY };
      }}
      onClick={(e) => {
        const from = downAt.current;
        if (from && Math.hypot(e.clientX - from.x, e.clientY - from.y) > DRAG_PX) return;
        setIsExpanded(!isExpanded);
      }}
    >
      <div className={styles.toolTitle}>
        <span className={buildClassName(styles.toolName, part.status === 'failed' && styles.failed)}>
          {part.title}
        </span>
        {part.summary && (
          <span className={buildClassName(styles.toolSummary, part.isSummaryPlain && styles.plain)}>
            {part.summary}
            {part.summaryWords && <span className={styles.toolWords}>{part.summaryWords}</span>}
          </span>
        )}
        {time && <span className={styles.toolTime}>{time}</span>}
        {isActive && <Spinner className={styles.spinner} color="gray" />}
      </div>
      {hasSections && (
        <>
          {command && (
            <pre className={styles.toolBody}><span className={styles.toolCommand}>{highlighted ?? command}</span></pre>
          )}
          {part.items && <ToolItems part={part} isExpanded={isExpanded} />}
          {part.itemsEmpty && <div className={styles.toolNote}>{part.itemsEmpty}</div>}
          {output && <pre className={styles.toolBody}>{output}</pre>}
          {error && <pre className={buildClassName(styles.toolBody, styles.toolError)}>{error}</pre>}
        </>
      )}
      {part.images && (
        <div className={styles.toolImages}>
          {part.images.map((image) => <ToolImage key={image.id} image={image} />)}
        </div>
      )}
      {!hasSections && (command || output || diff) && (
        <pre className={styles.toolBody}>
          {command && <span className={styles.toolCommand}>{highlighted ?? command}</span>}
          {diff && diff.split('\n').map((line, index) => (
            <span
              key={index}
              className={kindOf(line) && (kindOf(line) === 'added' ? styles.diffAdded : styles.toolError)}
              data-tau-diff={kindOf(line)}
            >
              {index > 0 && '\n'}
              {line}
            </span>
          ))}
          {(command || diff) && output && '\n'}
          {output && (
            <span className={part.status === 'failed' ? styles.toolError : undefined}>
              {highlightedOutput ?? output}
            </span>
          )}
        </pre>
      )}
    </div>
  );
};

/** The lines: folded, the first three and how many more (a search's hits), or how many earlier and the last three */
function ToolItems({ part, isExpanded }: { part: Extract<ApiTauPart, { type: 'tool' }>; isExpanded: boolean }) {
  const lang = useLang();
  const items = part.items!;
  const isFolded = !isExpanded && items.length > ITEMS;
  const hidden = items.length - ITEMS;
  const shown = !isFolded ? items : part.itemsFolded === 'more' ? items.slice(0, ITEMS) : items.slice(-ITEMS);
  const earlier = isFolded && part.itemsFolded !== 'more' && (
    <div className={styles.toolNote}>
      {part.itemsFolded === 'earlierCalls'
        ? (hidden === 1 ? STRINGS.ToolEarlierCall : STRINGS.ToolEarlierCalls.replace('{n}', String(hidden)))
        : STRINGS.ToolEarlier.replace('{n}', String(hidden))}
    </div>
  );
  return (
    <div className={styles.toolItems}>
      {earlier}
      {shown.map((item, index) => (
        <div key={index} className={styles.toolItem} data-tau-item={item.state}>
          <div className={buildClassName(styles.toolItemLine, isExpanded && styles.wraps)}>
            <span className={buildClassName(styles.toolItemName, item.state && styles[item.state])}>{item.name}</span>
            {' '}
            <span className={buildClassName(styles.toolItemText, item.state === 'running' && styles.running)}>
              {marked(item.text)}
            </span>
          </div>
          {itemSuffix(item, lang) && <span className={styles.toolItemTime}>{itemSuffix(item, lang)}</span>}
          {item.error && (
            <div className={buildClassName(styles.toolItemError, styles.toolError, isExpanded && styles.wraps)}>
              {item.error}
            </div>
          )}
        </div>
      ))}
      {isFolded && part.itemsFolded === 'more' && (
        <div className={styles.toolNote}>{STRINGS.ToolMore.replace('{n}', String(hidden))}</div>
      )}
    </div>
  );
}

/** At a line's right: a hit's time; a call's from a second up, or that it was cancelled */
function itemSuffix(item: ApiTauToolItem, lang: ReturnType<typeof useLang>) {
  if (item.time) return formatCompactTimestamp(lang, new Date(item.time));
  if (item.state === 'cancelled') return STRINGS.ToolCancelled;
  return item.durationMs !== undefined && item.durationMs >= 1000 ? formatDuration(item.durationMs) : undefined;
}

/** An excerpt's matched words, between « and », bright */
function marked(text: string) {
  const flat = text.replace(/[\n\t]/g, ' ');
  if (!flat.includes('«')) return flat;
  return flat.split(/(«[^»]*»)/).map((piece, index) => (
    piece.startsWith('«') && piece.endsWith('»')
      ? <span key={index} className={styles.toolMatch}>{piece.slice(1, -1)}</span>
      : piece
  ));
}

/** A result's image, as iOS shows a read image in its card */
function ToolImage({ image }: { image: { id: string; width?: number; height?: number } }) {
  const url = useMedia(`photo${image.id}?size=x`);
  return (
    <div
      className={styles.toolImage}
      style={image.width && image.height ? `aspect-ratio: ${image.width} / ${image.height}` : undefined}
    >
      {url && <img src={url} alt="" draggable={false} />}
    </div>
  );
}

function kindOf(line: string) {
  return line.startsWith('+') ? 'added' : line.startsWith('-') ? 'removed' : undefined;
}

function highlight(text: string | undefined, language: string | undefined) {
  if (!text || !language) return Promise.resolve(undefined);
  return import('../../util/highlightCode').then((lib) => lib.default(text, language));
}

export default memo(ToolCard);
