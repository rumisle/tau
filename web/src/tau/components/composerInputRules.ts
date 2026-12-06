// The small field types what is typed (docs/web.md "The composer"): Markdown a heading, a divider, a formula, a mark
// Telegram has and Markdown does not (spoiler, highlight, sub- and superscript) or a date stays the text it is, as iOS's
// field keeps it, and goes to the agent as typed. Web A turns them into blocks and marks as they are typed, which made
// a line starting with `# ` a heading with every later line in it. The large editor keeps them, as Web A has its lists.
import { type AnyExtension, InputRule } from '@tiptap/core';

import { IS_TAU } from '../config';

const LARGE_EDITOR_ONLY = new Set([
  'heading', 'horizontalRule', 'mathBlock', 'mathInline', 'math', 'marked', 'spoiler', 'formattedDate', 'date',
  'subscript', 'superscript',
]);

export function gateTauInputRules(extensions: AnyExtension[], getIsRichInputExpanded: () => boolean): AnyExtension[] {
  if (!IS_TAU) return extensions;
  return extensions.map((extension) => (LARGE_EDITOR_ONLY.has(extension.name) ? extension.extend({
    addInputRules() {
      return ((this.parent?.() ?? [])).map((rule) => new InputRule({
        find: rule.find,
        handler: (props) => (getIsRichInputExpanded() ? rule.handler(props) : undefined),
        undoable: rule.undoable,
      }));
    },
  }) : extension));
}
