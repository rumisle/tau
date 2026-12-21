// The cards of code mode scripts and the history tools, as the iOS app draws them (`codeCardBody` and HistoryCard in
// ios/Tau/Chat; docs/codemode.md and docs/history.md, In the app)
import type { ApiTauToolItem } from './types';

const HISTORY_SEARCH = 'history_search';

/** A tool's name as its own card's title says it, for the lines of a script's card and a read's */
export function toolCardTitle(name: string) {
  switch (name) {
    case 'bash': return 'Bash';
    case 'read': return 'Read';
    case 'write': return 'Write';
    case 'edit': return 'Edit';
    case 'send_file': return 'Send';
    case 'subagent': return 'Subagent';
    case 'history_search': return 'History search';
    case 'history_read': return 'History read';
    case 'timer': return 'Timer';
    default: return name;
  }
}

/** A daily timer's days as few words say them, as iOS's: "weekdays", "weekends", "mon, wed" */
function dayWords(days: string[]) {
  const words = days.map((day) => day.toLowerCase());
  if (words.includes('daily') || words.includes('everyday')) return 'daily';
  if (words.length === 1 && (words[0] === 'weekdays' || words[0] === 'weekends')) return words[0];
  const short = [...new Set(words.map((day) => day.slice(0, 3)))].sort();
  if (short.length === 7) return 'daily';
  if (short.join() === 'fri,mon,thu,tue,wed') return 'weekdays';
  if (short.join() === 'sat,sun') return 'weekends';
  return words.map((day) => day.slice(0, 3)).join(', ');
}

function monthlyText(day: number | undefined) {
  if (day === undefined) return '';
  return day === -1 ? 'monthly, last day' : `monthly on ${day}`;
}

/** A timer call's line, as the iOS app's (`TimerFireText.summary`): "Morning brief  daily 09:00", "Pause 3" */
export function timerCallSummary(args: Record<string, any>) {
  const id = typeof args.id === 'number' ? ` ${args.id}` : '';
  switch (args.action) {
    case 'set': {
      const days = Array.isArray(args.days) ? dayWords(args.days.map(String)) : '';
      const when = args.at ? `at ${args.at}` : args.after ? `in ${args.after}` : args.every ? `every ${args.every}`
        : args.daily ? `${days || 'daily'} ${args.daily}`
          : args.yearly ? `yearly ${args.yearly}` : args.repeat ? String(args.repeat) : monthlyText(args.monthly);
      return [args.title, when].filter(Boolean).join('  ');
    }
    case 'update': return `Update${id}`;
    case 'run': return `Run${id} now`;
    case 'pause': return `Pause${id}`;
    case 'resume': return `Resume${id}`;
    case 'cancel': return `Cancel${id}`;
    case 'list': return id ? `Timer${id}` : args.all ? 'Every chat\'s' : 'This chat\'s';
    case 'quiet': return 'Nothing to tell: no notification';
    default: return '';
  }
}

/** A script's output without the header the model reads, the markers between its texts and the console's tags; and on
 * failure its error, without the list of calls the card has (durable's codemode/output.ts) */
export function scriptOutput(text: string) {
  let output = text.replace(/^Script (completed|failed)\nWall time [0-9.]+ seconds\nOutput:\n\n?/, '');
  let error: string | undefined;
  const marker = output.lastIndexOf('Script error:\n');
  if (marker >= 0) {
    let rest = output.slice(marker + 'Script error:\n'.length);
    const calls = [...rest.matchAll(/\n\n(Tool calls made before the failure|No tool calls were made)/g)].at(-1);
    if (calls) rest = rest.slice(0, calls.index);
    error = rest.trim();
    output = output.slice(0, marker);
  }
  output = output.replace(/^==> text [0-9]+\/[0-9]+ <==\n/gm, '\n')
    .replace(/<console_output>\n/g, '\n').replace(/\n<\/console_output>/g, '');
  return { output: output.trim(), error };
}

/** The script without its `// @options:` line, which says how long it may run: nothing to read */
export function scriptSource(code: string) {
  const lines = code.split('\n');
  if (lines[0]?.startsWith('// @options:')) lines.shift();
  return lines.join('\n').trim();
}

/** "3 calls", as a script's card title counts them; nothing before the first */
export function callCount(count: number) {
  return count === 0 ? undefined : count === 1 ? '1 call' : `${count} calls`;
}

/** A script's call as its result lists it (`details.calls`): `args` is its arguments' JSON, cut at 200 characters */
export function nestedCall(call: any): ApiTauToolItem {
  const name = String(call.name ?? 'tool');
  let text = callSummary(name, callArguments(String(call.args ?? '')));
  if (['read', 'write', 'edit'].includes(name)) {
    // As a card's title shortens a path
    const parts = text.split('/');
    if (parts.length > 2) text = parts.slice(-2).join('/');
  }
  const state = call.status === 'ok' ? 'done' : call.status === 'error' ? 'failed'
    : call.status === 'cancelled' ? 'cancelled' : 'running';
  const durationMs = typeof call.durationMs === 'number' ? call.durationMs : undefined;
  return {
    name: toolCardTitle(name),
    text: text.replace(/\n/g, ' '),
    state,
    durationMs,
    error: state === 'failed' && typeof call.error === 'string' ? call.error.trim() : undefined,
  };
}

/** Arguments from their JSON, also when cut: then the first string as far as it goes (a command, a path) */
function callArguments(json: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(json);
    if (parsed && typeof parsed === 'object') return parsed;
  } catch {
    // Cut at 200 characters
  }
  const match = /^\{"([A-Za-z_]+)":"/.exec(json);
  if (!match) return {};
  let value = '';
  let escaped = false;
  for (const character of json.slice(match[0].length)) {
    if (escaped) {
      value += character === 'n' ? '\n' : character === 't' ? '\t' : character;
      escaped = false;
    } else if (character === '\\') {
      escaped = true;
    } else if (character === '"') {
      break;
    } else {
      value += character;
    }
  }
  if (value.endsWith('...')) value = `${value.slice(0, -3)}…`;
  return { [match[1]]: value };
}

/** What a call works on, as its line says it (iOS's ToolSummary.summary) */
function callSummary(name: string, args: Record<string, any>): string {
  const path = typeof args.path === 'string' ? args.path : '';
  switch (name) {
    case 'bash':
      return String(args.command ?? '').split('\n')[0];
    case 'read': {
      if (typeof args.offset !== 'number') return path;
      return `${path}:${args.offset}${typeof args.limit === 'number' ? `-${args.offset + args.limit}` : ''}`;
    }
    case 'write':
    case 'edit':
      return path;
    case 'history_search':
    case 'history_read': {
      const call = historyCall(name, args);
      return [call.code, call.words].filter(Boolean).join('  ');
    }
    case 'send_file':
      return (Array.isArray(args.paths) ? args.paths : []).map((each: string) => String(each).split('/').pop())
        .join(', ');
    case 'subagent': {
      if (typeof args.name !== 'string') return String(args.task ?? '');
      const message = String(args.message ?? '');
      if (args.action === 'send') return `${args.name} ← ${message}`;
      if (args.action === 'stop') return `Stop ${args.name}`;
      return message ? `${args.name}: ${message}` : args.name;
    }
    default:
      return JSON.stringify(args).slice(0, 200);
  }
}

const KIND_WORDS: Record<string, string> = {
  user: 'User', assistant: 'Answer', reasoning: 'Reasoning', tool_call: 'Tool call', tool_output: 'Tool output',
  title: 'Title',
};

/**
 * A history call as its card's first line says it: what it is about (a search's query and a link in monospace, or a
 * read's chat in words, `isPlain`), then the arguments that are not defaults, in words ("in subagents", "10 older")
 */
export function historyCall(name: string, args: Record<string, any>) {
  const code: string[] = [];
  let isPlain = false;
  const words: string[] = [];
  if (name === HISTORY_SEARCH) {
    if (typeof args.query === 'string' && args.query) code.push(args.query);
    if (args.in === 'this') words.push('in this chat');
    else if (args.in === 'owner') words.push('in its owner');
    else if (args.in === 'subagents') words.push('in subagents');
    else if (typeof args.in === 'string') code.push(args.in);
  } else if (args.link === undefined || args.link === 'this') {
    code.push('This chat');
    isPlain = true;
  } else if (args.link === 'owner') {
    code.push('Its owner');
    isPlain = true;
  } else {
    code.push(String(args.link));
  }
  const kinds: string[] = Array.isArray(args.kinds) ? args.kinds
    : typeof args.kinds === 'string' ? args.kinds.split(',').map((each: string) => each.trim()) : [];
  if (kinds.length) words.push(kinds.map((kind) => KIND_WORDS[kind] ?? kind).join(', '));
  if (typeof args.sort === 'string' && args.sort !== 'relevance') words.push(args.sort);
  if (args.exact === false) words.push('fuzzy');
  // Not "4 hits", which would read as the result's count
  if (typeof args.limit === 'number' && args.limit !== 20) {
    words.push(args.limit < 0 ? 'all hits' : `${args.limit} per page`);
  }
  if (args.cursor !== undefined) words.push('more');
  if (args.text === false) words.push('links only');
  if (args.older === 0 && args.newer === 0) {
    words.push('one entry');
  } else {
    if (typeof args.older === 'number') words.push(`${args.older} older`);
    if (typeof args.newer === 'number') words.push(`${args.newer} newer`);
  }
  if (args.truncate === false) words.push('whole');
  return { code: code.join(' '), isPlain, words: words.join('   ') };
}

const HIT_KIND: Record<string, string> = {
  user: 'User', assistant: 'Answer', reasoning: 'Reasoning', tool_call: 'Call', tool_output: 'Output', title: 'Title',
};

/**
 * A history result's lines: a search's hits (in one chat named by their kind, across chats by the chat) or a read's
 * parts, the newest last; and a read's chat title. Undefined when the output is not the result's JSON (an error).
 */
export function historyResult(name: string, output: string) {
  let result: any;
  try {
    result = JSON.parse(output);
  } catch {
    return undefined;
  }
  if (!result || typeof result !== 'object') return undefined;
  if (name === HISTORY_SEARCH) {
    const hits: any[] = Array.isArray(result.hits) ? result.hits : [];
    const chats = new Set(hits.map((hit) => hit.chat?.link));
    const items = hits.map((hit): ApiTauToolItem => ({
      name: chats.size <= 1 && hits.length > 1 ? HIT_KIND[hit.kind] ?? String(hit.kind ?? '')
        : hit.chat?.title || 'Untitled',
      text: String(hit.text ?? ''),
      time: typeof hit.time === 'string' ? Date.parse(hit.time) || undefined : undefined,
    }));
    return { items, title: undefined };
  }
  const items: ApiTauToolItem[] = [];
  for (const entry of Array.isArray(result.entries) ? result.entries : []) {
    for (const part of Array.isArray(entry.parts) ? entry.parts : []) {
      let text = String(part.text ?? '');
      // A call's text starts with its tool's name, which the line's name says already
      if (part.kind === 'tool_call' && typeof part.name === 'string') {
        if (text.startsWith(`${part.name}: `)) text = text.slice(part.name.length + 2);
        else if (text === part.name || text.startsWith(`${part.name}\n`)) text = text.slice(part.name.length).trim();
      }
      items.push({ name: partName(part), text });
    }
  }
  return { items, title: typeof result.chat?.title === 'string' && result.chat.title ? result.chat.title : undefined };
}

function partName(part: any) {
  switch (part.kind) {
    case 'user': return 'User';
    case 'reasoning': return 'Reasoning';
    case 'tool_call': return toolCardTitle(String(part.name ?? 'Tool'));
    case 'tool_output': return 'Output';
    case 'assistant': return part.summary ? 'Summary' : part.error ? 'Error' : 'Answer';
    default: return String(part.kind ?? '');
  }
}
