// What Web A's composer holds that Telegram's entities cannot (a heading, a list, a table, a divider, a formula: typed
// as Markdown, which the editor turns into blocks, or pasted), as the Markdown it stands for: the agent reads Markdown
// (outgoing.ts `toMarkdown`). Without it Web A calls such a message "rich" and wants Telegram Premium to send it, opens
// the large editor by itself, and shows the field as a preview to click rather than text to edit.
import type {
  ApiFormattedText, ApiPageBlock, ApiPageBlockTable, ApiRichText,
} from '../../api/types';

import { getRichTextPlainText } from '../../global/helpers/richMessage';

const HEADING_LEVELS: Partial<Record<ApiPageBlock['type'], number>> = {
  title: 1, header: 1, heading1: 1, subtitle: 2, subheader: 2, heading2: 2, heading3: 3, heading4: 4, heading5: 5,
  heading6: 6,
};

/**
 * A block as Markdown; `asApproximate` is Web A's own text for it (lists with their markers, quotes, details), used for
 * what Markdown says the same way
 */
export function tauBlockAsFormatted(
  block: ApiPageBlock, asApproximate: (block: ApiPageBlock) => ApiFormattedText | undefined,
): ApiFormattedText | undefined {
  const level = HEADING_LEVELS[block.type];
  if (level !== undefined && 'text' in block) {
    const inline = asApproximate({ type: 'paragraph', text: block.text });
    return inline && prefixed(inline, `${'#'.repeat(level)} `);
  }
  switch (block.type) {
    case 'divider':
      return { text: '---' };
    case 'math':
      return { text: `$$\n${block.source}\n$$` };
    case 'table':
      return { text: markdownTable(block) };
    default:
      return asApproximate(block);
  }
}

function prefixed(formatted: ApiFormattedText, prefix: string): ApiFormattedText {
  return {
    text: prefix + formatted.text,
    entities: formatted.entities?.map((entity) => ({ ...entity, offset: entity.offset + prefix.length })),
  };
}

/** A table as Markdown's: its title above, its first row the header */
function markdownTable(block: ApiPageBlockTable) {
  const cell = (text: ApiRichText | undefined) => (text ? getRichTextPlainText(text) : '')
    .replace(/\|/g, '\\|').replace(/\n/g, ' ');
  const rows = block.rows.map((row) => `| ${row.cells.map((each) => cell(each.text)).join(' | ')} |`);
  const columns = Math.max(1, ...block.rows.map((row) => row.cells.length));
  if (rows.length) rows.splice(1, 0, `|${' --- |'.repeat(columns)}`);
  const title = cell(block.title);
  return [title, ...rows].filter(Boolean).join('\n');
}
