import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isLongText, runIcon, runMember, runSentence, runSpans, thoughtLabel, toolCategory } from '../runs.js';

const fmt = (ms) => `${Math.round(ms / 1000)}秒`;

test('toolCategory: Claude, Codex and MCP names', () => {
    assert.equal(toolCategory('Bash'), 'command');
    assert.equal(toolCategory('CodexBash'), 'command');
    assert.equal(toolCategory('Read'), 'read');
    assert.equal(toolCategory('MultiEdit'), 'edit');
    assert.equal(toolCategory('apply_patch'), 'edit');
    assert.equal(toolCategory('Grep'), 'search');
    assert.equal(toolCategory('Glob'), 'list');
    assert.equal(toolCategory('WebFetch'), 'web');
    assert.equal(toolCategory('Agent'), 'agent');
    assert.equal(toolCategory('TodoWrite'), 'todo');
    assert.equal(toolCategory('mcp__happy__change_title'), 'mcp');
    assert.equal(toolCategory('Whatever'), 'other');
    assert.equal(toolCategory(undefined), 'other');
});

test('runIcon: one category keeps its icon, a mix is a wrench', () => {
    assert.equal(runIcon(['read', 'read']), 'file');
    assert.equal(runIcon(['command']), 'terminal');
    assert.equal(runIcon(['read', 'command']), 'tool');
    assert.equal(runIcon(['mcp']), 'tool');
});

test('runMember: calls and finished thoughts join, the rest ends a run', () => {
    assert.equal(runMember({ kind: 'tool', name: 'Bash' }), 'tool');
    assert.equal(runMember({ kind: 'tool', name: 'Agent', subagent: true }), null);
    assert.equal(runMember({ kind: 'tool', name: 'AskUserQuestion' }), null);
    assert.equal(runMember({ kind: 'tool', name: 'ExitPlanMode' }), null);
    assert.equal(runMember({ kind: 'thinking' }), 'thought');
    assert.equal(runMember({ kind: 'thinking', live: true }), null);
    assert.equal(runMember({ kind: 'agent' }), null);
    assert.equal(runMember({ kind: 'meta' }), null);
});

test('runSpans: two or more members with a call, split by prose', () => {
    const rows = ['tool', 'tool', null, 'tool', null, 'thought', 'tool', 'thought', null, 'thought', 'thought'].map((member) => ({ member }));
    assert.deepEqual(runSpans(rows), [[0, 1], [5, 6, 7]]);
    assert.deepEqual(runSpans([]), []);
    assert.deepEqual(runSpans([{ member: 'tool' }]), []);
});

test('runSentence: settled, in first-use order', () => {
    const calls = [
        { name: 'Read', args: {} }, { name: 'Bash', args: { command: 'ls' } },
        { name: 'Read', args: {} }, { name: 'Edit', args: {} }, { name: 'Read', args: {} },
    ];
    assert.equal(runSentence(calls), '已读取 3 个文件，运行 1 条命令，编辑 1 个文件');
});

test('runSentence: live is present tense', () => {
    assert.equal(runSentence([{ name: 'Bash', args: {} }, { name: 'Bash', args: {} }], true), '正在运行 2 条命令');
    assert.equal(runSentence([{ name: 'Bash', args: { command: 'npm test' } }], true), '正在运行 1 条命令');
});

test('runSentence: a settled lone command shows the command', () => {
    assert.equal(runSentence([{ name: 'Bash', args: { command: 'npm test\necho done' } }]), 'npm test');
    assert.equal(runSentence([{ name: 'shell', args: { command: ['bash', '-lc', 'git status'] } }]), 'git status');
    assert.equal(runSentence([{ name: 'Bash', args: {} }]), '已运行 1 条命令');
});

test('runSentence: plan updates and empty runs', () => {
    assert.equal(runSentence([{ name: 'TodoWrite' }]), '已更新计划');
    assert.equal(runSentence([{ name: 'TodoWrite' }, { name: 'TodoWrite' }]), '已更新计划 2 次');
    assert.equal(runSentence([]), '');
});

test('thoughtLabel: duration when known, at least a second', () => {
    assert.equal(thoughtLabel(12000, fmt), '思考了 12秒');
    assert.equal(thoughtLabel(200, fmt), '思考了 1秒');
    assert.equal(thoughtLabel(null, fmt), '已思考');
    assert.equal(thoughtLabel(-5, fmt), '已思考');
});

test('isLongText: over 600 characters or 8 lines', () => {
    assert.equal(isLongText('short'), false);
    assert.equal(isLongText('x'.repeat(601)), true);
    assert.equal(isLongText('a\n'.repeat(8)), true);
    assert.equal(isLongText('a\n'.repeat(7)), false);
    assert.equal(isLongText(null), false);
});
