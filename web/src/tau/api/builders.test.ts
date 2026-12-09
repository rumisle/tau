// Entries as Web A's messages: tau's content of each kind, the rich message beside it, and what the chat does not show
import type { Entry } from 'tau-client/protocol';
import { describe, expect, it } from 'vitest';

import type { MessageContext } from './builders';

import { buildMessage, compactionNotes, ME_ID, runSpeedOf } from './builders';

const at = 1_700_000_000_000;
const context = (
  results = new Map<string, any>(), busy = false, errorState: ReturnType<MessageContext['errorState']> = 'stands',
  retries = 0,
): MessageContext => ({
  results,
  runStartAt: () => at,
  subagentTask: () => 'count to three',
  isBusy: () => busy,
  chatTitle: () => undefined,
  errorState: () => errorState,
  retriesBefore: () => retries,
  runSpeed: () => ({}),
  compactionNote: () => undefined,
});
const entry = (id: number, kind: string, message: object): Entry => ({
  id, kind, conversationId: 7, model: [{ timestamp: at + 2500, ...message }],
});

describe('runSpeedOf', () => {
  const answer = (id: number, stopReason: string, durationMs?: number, output = 0, firstTokenMs?: number) => entry(id,
    'pi.assistant', { role: 'assistant', stopReason, durationMs, firstTokenMs, usage: { output } });

  it('takes the run\'s first wait for a token, and its answers\' output over their writing', () => {
    const entries = [
      answer(1, 'stop', 9000, 900, 500), // the run before
      entry(2, 'pi.user', { role: 'user', content: 'go' }),
      answer(3, 'toolUse', 2200, 100, 1200),
      answer(4, 'error', 100, 0, undefined),
      answer(5, 'stop', 3500, 200, 500),
    ];
    // 300 tokens over 1.0 s and 3.0 s of writing
    expect(runSpeedOf(entries, 5)).toEqual({ firstTokenMs: 1200, tokensPerSecond: 75 });
  });

  it('says nothing of the first token before the server timed it, nor of the speed under a second', () => {
    expect(runSpeedOf([answer(1, 'stop', 4000, 200)], 1)).toEqual({ firstTokenMs: undefined, tokensPerSecond: 50 });
    expect(runSpeedOf([answer(1, 'stop', 900, 20, 300)], 1)).toEqual({ firstTokenMs: 300, tokensPerSecond: undefined });
  });
});

describe('buildMessage', () => {
  it('makes the user\'s message an outgoing text message', () => {
    const message = buildMessage(entry(1, 'pi.user', { role: 'user', content: 'hello' }), context())!;
    expect(message).toMatchObject({
      id: 32, chatId: '7', isOutgoing: true, senderId: ME_ID, content: { text: { text: 'hello' } },
    });
    expect(message.tau).toBeUndefined();
  });

  it('makes an answer tau\'s row: thinking, Markdown, the run\'s end and its time; the preview is the answer', () => {
    const message = buildMessage(entry(2, 'pi.assistant', {
      role: 'assistant',
      stopReason: 'stop',
      content: [{ type: 'thinking', thinking: 'Hmm.' }, { type: 'text', text: '# Title\n\nSome **bold** text.' }],
    }), context())!;
    expect(message.isOutgoing).toBe(false);
    expect(message.tau!.parts.map((part) => part.type)).toEqual(['thinking', 'text']);
    const blocks = (message.tau!.parts[1] as { blocks: { type: string }[] }).blocks;
    expect(blocks.map((block) => block.type)).toEqual(['heading1', 'paragraph']);
    expect(message.tau!.runEnd).toEqual({ workedForMs: 2500 });
    // The rich message, for the chat list's preview and copy, is the answer; thinking only when there is nothing else
    expect(message.content.richMessage!.blocks.map((block) => block.type)).toEqual(['heading1', 'paragraph']);
    const thinking = buildMessage(entry(3, 'pi.assistant', {
      role: 'assistant', stopReason: 'stop', content: [{ type: 'thinking', thinking: 'Hmm.' }],
    }), context())!;
    expect(thinking.content.richMessage!.blocks[0].type).toBe('thinking');
  });

  it('makes a bash call a card with its command and, once it came, its result', () => {
    const call = entry(3, 'pi.assistant', {
      role: 'assistant',
      stopReason: 'toolUse',
      content: [{ type: 'toolCall', id: 'c1', name: 'bash', arguments: { command: 'echo hi' } }],
    });
    const running = buildMessage(call, context())!;
    expect(running.tau!.runEnd).toBeUndefined();
    expect(running.tau!.parts[0]).toMatchObject({
      type: 'tool', title: 'Bash', command: '$ echo hi', status: 'running', language: 'bash',
    });
    const results = new Map([['c1', { content: [{ type: 'text', text: 'hi\n' }], isError: false, durationMs: 1200 }]]);
    expect(buildMessage(call, context(results))!.tau!.parts[0]).toMatchObject({
      status: 'done', output: 'hi', durationMs: 1200,
    });
  });

  it('shows a model error only once the run ends on it, as a card; an answer after errors says it was retried', () => {
    const failed = entry(5, 'pi.assistant', {
      role: 'assistant',
      stopReason: 'error',
      errorMessage: '529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}',
      content: [{ type: 'text', text: 'Let me look' }],
    });
    expect(buildMessage(failed, context(undefined, false, 'retried'))).toBeUndefined();
    expect(buildMessage(failed, context(undefined, false, 'pending'))).toBeUndefined();
    const parts = buildMessage(failed, context())!.tau!.parts;
    expect(parts.map((part) => part.type)).toEqual(['text', 'error']);
    expect(parts[1]).toEqual({ type: 'error', text: '529: Overloaded' });
    const answer = buildMessage(entry(6, 'pi.assistant', {
      role: 'assistant', stopReason: 'stop', content: [{ type: 'text', text: 'Done.' }],
    }), context(undefined, false, 'stands', 2))!;
    expect(answer.tau!.runEnd).toEqual({ workedForMs: 2500, retries: 2 });
  });

  it('says what a spawned subagent runs on when not as its parent: the model, the effort, a fork', () => {
    const spawn = (args: object) => buildMessage(entry(4, 'pi.assistant', {
      role: 'assistant',
      stopReason: 'toolUse',
      content: [{
        type: 'toolCall',
        id: 's1',
        name: 'subagent',
        arguments: { action: 'spawn', name: 'scout', message: 'look', ...args },
      }],
    }), context())!.tau!.parts[0];
    expect(spawn({ model: 'anthropic/claude-haiku-4-5', thinking: 'low', fork: true })).toMatchObject({
      type: 'subagent', name: 'scout', state: 'working', meta: 'claude-haiku-4-5, thinking low, forked from this chat',
    });
    expect(spawn({})).toMatchObject({ meta: undefined });
  });

  it('shows a send that only switches a subagent\'s model as switched, under its task, and never as working', () => {
    const arguments_ = { action: 'send', name: 'helper', model: 'dev/parrot', thinking: 'high' };
    const card = (results?: Map<string, any>) => buildMessage(entry(4, 'pi.assistant', {
      role: 'assistant',
      stopReason: 'toolUse',
      content: [{ type: 'toolCall', id: 's2', name: 'subagent', arguments: arguments_ }],
    }), context(results, true))!.tau!.parts[0];
    expect(card()).toMatchObject({ state: 'switched', isWorking: true, meta: 'parrot, thinking high' });
    const result = {
      details: { name: 'helper', conversationId: 9, action: 'send', model: 'dev/parrot', thinking: 'high' },
    };
    expect(card(new Map([['s2', result]]))).toMatchObject({
      state: 'switched', isWorking: false, task: 'count to three', meta: 'parrot, thinking high',
    });
  });

  it('shows a subagent\'s report as its card, and leaves tool results and system entries out', () => {
    const report = buildMessage(entry(4, 'pi.user', {
      role: 'user', content: '<subagent name="helper" conversation="9" status="answered">Three.</subagent>',
    }), context())!;
    expect(report.isOutgoing).toBe(false);
    expect(report.tau!.parts[0]).toMatchObject({
      type: 'subagent', name: 'helper', state: 'answered', task: 'count to three',
    });
    expect(buildMessage(entry(5, 'pi.tool-result', { role: 'toolResult' }), context())).toBeUndefined();
    expect(buildMessage({ id: 6, kind: 'pi.system', conversationId: 7 }, context())).toBeUndefined();
  });

  it('makes a card per tool: a file read colored by its language, a write\'s content, an edit as a diff', () => {
    const call = (name: string, args: object) => entry(3, 'pi.assistant', {
      role: 'assistant', stopReason: 'toolUse', content: [{ type: 'toolCall', id: 'c1', name, arguments: args }],
    });
    const result = (text: string, details?: object) => new Map([['c1', {
      toolCallId: 'c1', content: [{ type: 'text', text }], isError: false, details,
    }]]);
    const read = buildMessage(call('read', { path: '/w/src/app.ts' }), context(result('a\nb\nc')))!.tau!.parts[0];
    expect(read).toMatchObject({
      title: 'Read', summary: '/w/src/app.ts  3 lines', outputLanguage: 'typescript', isOutputFromStart: true,
    });
    const writeCall = call('write', { path: '/w/x.py', content: 'def f():\n    pass' });
    const write = buildMessage(writeCall, context(result('ok')))!.tau!.parts[0];
    expect(write).toMatchObject({
      title: 'Write', summary: '/w/x.py  2 lines', command: 'def f():\n    pass', language: 'python',
    });
    const edits = { path: '/w/x.ts', edits: [{ oldText: 'a = 1', newText: 'a = 2\nb = 3' }] };
    // Until the result comes, from the call; then the result's diff
    expect(buildMessage(call('edit', edits), context())!.tau!.parts[0]).toMatchObject({
      title: 'Edit', summary: '/w/x.ts  +2 −1', diff: '-a = 1\n+a = 2\n+b = 3',
    });
    expect(buildMessage(call('edit', edits), context(result('done', { diff: ' 1 x\n-2 a = 1\n+2 a = 2' })))!
      .tau!.parts[0]).toMatchObject({ summary: '/w/x.ts  +1 −1', diff: ' 1 x\n-2 a = 1\n+2 a = 2' });
  });
});

describe('compactionNotes', () => {
  it('says what became of the compactions not used, after the entry where the chat was then', () => {
    const notes = compactionNotes([
      { taskId: 1, state: 'placed', entryId: 9 },
      { taskId: 2, state: 'stale', after: 12 },
      { taskId: 3, state: 'failed', after: 15, error: 'Summarization failed: 529 {"error":{"message":"Overloaded"}}' },
      { taskId: 4, state: 'empty', after: 20 },
      { taskId: 5, state: 'running' },
    ]);
    expect([...notes]).toEqual([
      [12, 'Compaction not used: the chat moved on'],
      [15, 'Compaction failed: 529: Overloaded'],
      [20, 'Nothing to compact'],
    ]);
  });
});
