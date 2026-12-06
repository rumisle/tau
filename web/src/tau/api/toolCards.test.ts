// The cards of scripts and the history tools, from their results as the server writes them
import { describe, expect, it } from 'vitest';

import { historyCall, historyResult, nestedCall, scriptOutput, scriptSource } from './toolCards';

describe('scriptOutput', () => {
  it('drops the header the model reads, the markers between texts and the console tags', () => {
    const text = 'Script completed\nWall time 0.1 seconds\nOutput:\n\n==> text 1/2 <==\none\n==> text 2/2 <==\ntwo\n'
      + '<console_output>\nlogged\n</console_output>';
    expect(scriptOutput(text)).toEqual({ output: 'one\n\ntwo\n\nlogged', error: undefined });
  });

  it('takes a failure\'s error, without the calls the card lists', () => {
    const text = 'Script failed\nWall time 0.2 seconds\nOutput:\n\npartial\nScript error:\nError: boom\n\n'
      + 'Tool calls made before the failure:\n- bash';
    expect(scriptOutput(text)).toEqual({ output: 'partial', error: 'Error: boom' });
  });
});

describe('the script\'s calls', () => {
  it('drops the options line', () => {
    expect(scriptSource('// @options: {"timeout_ms": 1000}\nreturn 1;')).toBe('return 1;');
  });

  it('a call as its line says it: its card\'s title, a short path, its state and time', () => {
    expect(nestedCall({
      name: 'read', args: '{"path":"/home/me/src/app.ts"}', status: 'ok', durationMs: 1500,
    })).toEqual({ name: 'Read', text: 'src/app.ts', state: 'done', durationMs: 1500, error: undefined });
    // Arguments cut at 200 characters: the first string as far as it goes
    expect(nestedCall({ name: 'bash', args: '{"command":"echo one...', status: 'error', error: 'exit 1' }))
      .toMatchObject({ name: 'Bash', text: 'echo one…', state: 'failed', error: 'exit 1' });
  });
});

describe('history cards', () => {
  it('the call: what it is about, then the arguments that are not defaults, in words', () => {
    expect(historyCall('history_search', { query: 'tau', in: 'subagents', kinds: ['user', 'assistant'], limit: 5 }))
      .toEqual({ code: 'tau', isPlain: false, words: 'in subagents   User, Answer   5 per page' });
    expect(historyCall('history_read', { older: 0, newer: 0 })).toEqual({
      code: 'This chat', isPlain: true, words: 'one entry',
    });
  });

  it('a search\'s hits by kind in one chat, by chat across chats; a read\'s parts and its chat', () => {
    const hit = (chat: string, kind: string) => ({
      chat: { link: chat, title: chat }, kind, text: '«tau» here', time: '2026-01-02T10:00:00Z',
    });
    expect(historyResult('history_search', JSON.stringify({ hits: [hit('a', 'user'), hit('a', 'assistant')] }))
      ?.items.map((item) => item.name)).toEqual(['User', 'Answer']);
    expect(historyResult('history_search', JSON.stringify({ hits: [hit('a', 'user'), hit('b', 'user')] }))
      ?.items.map((item) => item.name)).toEqual(['a', 'b']);
    const read = historyResult('history_read', JSON.stringify({
      chat: { title: 'Plans' },
      entries: [{
        parts: [{ kind: 'tool_call', name: 'bash', text: 'bash: ls' }, { kind: 'assistant', text: 'Done.' }],
      }],
    }));
    expect(read).toEqual({ title: 'Plans', items: [{ name: 'Bash', text: 'ls' }, { name: 'Answer', text: 'Done.' }] });
    expect(historyResult('history_read', 'Not found')).toBeUndefined();
  });
});
