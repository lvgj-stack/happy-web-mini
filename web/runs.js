// How a turn's steps read, after Orca's native chat (stablyai/orca,
// src/shared/native-chat): back-to-back tool calls fold into one "work run"
// that reads as a sentence ("已读取 3 个文件，运行 2 条命令"), a thought shows
// as one line ("思考了 12秒"), and a long message folds.
// Orca's pieces this follows are named on each function.

const COMMAND = new Set(['bash', 'shell', 'local_shell', 'exec_command', 'execute', 'run_shell_command', 'codexbash']);
const READ = new Set(['read', 'notebookread', 'read_file', 'view']);
const EDIT = new Set(['write', 'edit', 'multiedit', 'notebookedit', 'write_file', 'replace', 'str_replace_based_edit_tool', 'delete', 'move', 'apply_patch', 'codexpatch']);
const SEARCH = new Set(['grep', 'search', 'search_file_content', 'toolsearch']);
const LIST = new Set(['glob', 'ls', 'list_directory', 'find']);
const WEB = new Set(['webfetch', 'web_fetch', 'fetch', 'websearch', 'web_search', 'google_web_search']);
const AGENT = new Set(['task', 'agent', 'codexsubagent']);
const TODO = new Set(['todowrite', 'update_plan']);
/** Calls that ask the person something: a card of their own, never folded into a run (Orca: isNativeChatAskCall). */
const ASKS = new Set(['askuserquestion', 'exitplanmode']);

/**
 * The kind of work a call does, for a run's sentence and icon
 * (Orca: nativeChatToolCategory in tools/native-chat-tool-icon.ts).
 */
export function toolCategory(name) {
    const key = String(name || '').toLowerCase();
    if (COMMAND.has(key)) return 'command';
    if (READ.has(key)) return 'read';
    if (EDIT.has(key)) return 'edit';
    if (SEARCH.has(key)) return 'search';
    if (LIST.has(key)) return 'list';
    if (WEB.has(key)) return 'web';
    if (AGENT.has(key)) return 'agent';
    if (TODO.has(key)) return 'todo';
    if (key.startsWith('mcp__')) return 'mcp';
    return 'other';
}

/** The icon (tools.js ICONS) a run of these categories shows: its own, or a wrench when mixed. */
export function runIcon(categories) {
    const kinds = new Set(categories);
    if (kinds.size !== 1) return 'tool';
    return { command: 'terminal', read: 'file', edit: 'edit', search: 'search', list: 'folder', web: 'globe', agent: 'agent', todo: 'todo' }[[...kinds][0]] ?? 'tool';
}

/** Whether a call stays on its own line instead of joining a run. */
export function standsAlone(name) {
    return ASKS.has(String(name || '').toLowerCase());
}

/**
 * What a row adds to a work run: 'tool' (a call), 'thought' (a finished
 * thought) or null, which ends a run (prose, a notice, a subagent's line, a
 * question). Orca: nativeChatWorkRunMember in transcript/folding/native-chat-work-run.ts.
 */
export function runMember({ kind, name, subagent = false, live = false }) {
    if (kind === 'thinking') return live ? null : 'thought';
    if (kind === 'tool') return subagent || standsAlone(name) ? null : 'tool';
    return null;
}

/**
 * The runs among rows (each `{ member }`), as lists of row indexes: at least
 * two members, at least one of them a call (a lone call keeps its own line).
 * Orca: nativeChatWorkRunSpans.
 */
export function runSpans(rows) {
    const spans = [];
    let open = [];
    let hasCall = false;
    const close = () => {
        if (open.length > 1 && hasCall) spans.push(open);
        open = [];
        hasCall = false;
    };
    rows.forEach((row, i) => {
        if (!row.member) { close(); return; }
        open.push(i);
        if (row.member === 'tool') hasCall = true;
    });
    close();
    return spans;
}

// [verb, what] per category; the first clause says 已 / 正在, the later ones
// only the verb (Orca lowercases its later clauses the same way).
const CLAUSES = {
    read: (n) => ['读取', `${n} 个文件`],
    search: (n) => ['搜索', `${n} 次`],
    list: (n) => ['列出', `${n} 个目录`],
    command: (n) => ['运行', `${n} 条命令`],
    edit: (n) => ['编辑', `${n} 个文件`],
    web: (n) => ['搜索网页', `${n} 次`],
    mcp: (n) => ['调用', `${n} 次 MCP 工具`],
    agent: (n) => ['运行', `${n} 个子 agent`],
    todo: (n) => ['更新计划', n > 1 ? `${n} 次` : ''],
    other: (n) => ['调用', `${n} 次工具`],
};

/** A shell command from Claude's string or Codex's argv, or ''. */
function commandOf(args) {
    const c = args?.command ?? args?.cmd;
    if (typeof c === 'string') return c;
    if (Array.isArray(c)) {
        if (c.length >= 3 && /^(ba|z)?sh$/.test(String(c[0]).split('/').pop()) && /^-l?c$/.test(c[1])) return String(c[2]);
        return c.map(String).join(' ');
    }
    return '';
}

/**
 * The one line a run reads as, from its calls (`{ name, args }`): categories
 * counted in the order they were first used, past tense once settled
 * ("已读取 3 个文件，运行 2 条命令"), present while it runs ("正在运行 2 条命令").
 * A settled run with a single shell call shows the command itself.
 * Orca: nativeChatToolRunSentence in tools/native-chat-tool-run-sentence.ts.
 */
export function runSentence(calls, live = false) {
    if (!calls.length) return '';
    if (calls.length === 1 && !live && toolCategory(calls[0].name) === 'command') {
        const command = commandOf(calls[0].args).split('\n')[0].trim();
        if (command) return command;
    }
    const counts = new Map();
    for (const call of calls) {
        const category = toolCategory(call.name);
        counts.set(category, (counts.get(category) ?? 0) + 1);
    }
    return [...counts].map(([category, n], i) => {
        const [verb, what] = CLAUSES[category](n);
        const words = what ? `${verb} ${what}` : verb;
        return i === 0 ? `${live ? '正在' : '已'}${words}` : words;
    }).join('，');
}

/**
 * A thought's one line: "思考了 12秒" when how long it took is known (at
 * least a second), else "已思考". Orca: nativeChatReasoningHeadline.
 */
export function thoughtLabel(ms, format) {
    if (ms == null || !Number.isFinite(ms) || ms < 0) return '已思考';
    return `思考了 ${format(Math.max(1000, ms))}`;
}

/** Whether a message is long enough to fold (Orca's user bubble: over 600 characters or 8 lines). */
export function isLongText(text) {
    const s = String(text ?? '');
    return s.length > 600 || s.split('\n').length > 8;
}
