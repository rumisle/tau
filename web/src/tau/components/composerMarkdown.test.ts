import { describe, expect, it } from 'vitest';

import type { ApiInputRichMessage } from '../../api/types';

import { getRichInputAsFormatted } from '../../components/ui/textInput/richText';
import { toMarkdown } from '../api/outgoing';

const plain = (text: string) => ({ type: 'plain' as const, text });

/** The composer's content as it is sent: Web A's formatted text, then tau's Markdown */
function sent(value: ApiInputRichMessage) {
  const formatted = getRichInputAsFormatted(value)!;
  return toMarkdown(formatted.text, formatted.entities);
}

describe('the composer\'s blocks as Markdown', () => {
  it('sends a heading, a list, a divider and a formula as the Markdown they stand for, never "rich"', () => {
    expect(sent({
      blocks: [
        { type: 'heading2', text: { type: 'bold', text: plain('Plan') } },
        { type: 'list', items: [{ type: 'text', text: plain('one') }, { type: 'text', text: plain('two') }] },
        { type: 'orderedList', items: [{ type: 'text', text: plain('first') }] },
        { type: 'divider' },
        { type: 'math', source: 'e^{i\\pi}' },
      ],
    })).toBe('## **Plan**\n- one\n- two\n1. first\n---\n$$\ne^{i\\pi}\n$$');
  });

  it('sends a table as Markdown\'s, its first row the header', () => {
    expect(sent({
      blocks: [{
        type: 'table',
        title: { type: 'empty' },
        rows: [
          { cells: [{ text: plain('a') }, { text: plain('b|c') }] },
          { cells: [{ text: plain('1') }, { text: plain('2') }] },
        ],
      }],
    })).toBe('| a | b\\|c |\n| --- | --- |\n| 1 | 2 |');
  });
});
