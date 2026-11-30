import {
    accountKeys, authChallenge, b64, b64url, decryptJSON, encryptJSON,
    openAnonymous, parseSecretKey, unb64, unwrapDataKey, uuid,
} from './crypto.js';
import { io } from './node_modules/socket.io-client/dist/socket.io.esm.min.js';
import { DEFAULT_AGENTS, agentModelOptions, currentEffort, currentModelKey, cursorModelSession, effortName, effortOptions, isRig, modelMeta, modelOptions } from './models.js';
import { defaultsFor, loadDefaults, saveDefault } from './defaults.js';
import { codexModelLoader } from './codexModels.js';
import { renderInlineMarkdown, renderMarkdown } from './markdown.js';
import { splitOptions } from './options.js';
import { addCopyButtons, copyText, handleCopyClicks } from './clipboard.js';
import { openMenu } from './contextmenu.js';
import { createFinder } from './find.js';
import { answerCall, canSubmit, declineCall, pendingQuestions, toggle } from './questions.js';
import { approvalCall, canApproveForSession, describeApproval, pendingApprovals } from './approvals.js';
import { agentPermissionOptions, permissionOptions } from './permissions.js';
import { fileEvent, imageUrl, prepareImage, rememberImage, uploadImage } from './attachments.js';
import { desktop, notificationsOn, notificationsSupported, notifySoundOn, setNotifications, setNotifySound, testNotification } from './desktop.js';
import { describeTool, formatDuration, iconSvg } from './tools.js';
import { isLongText, runIcon, runMember, runSentence, runSpans, thoughtLabel, toolCategory } from './runs.js';
import { AGENT_NAMES, agentFlavor, agentIconSvg } from './agentIcons.js';
import { loadBuildInfo, versionText } from './version.js';
import { commandText, parseLocalCommand } from './localCommand.js';
import { backgroundStops, backgroundText, backgroundTracker } from './background.js';
import { addBreak, isBreak, isCut, segmentFor } from './turns.js';
import { isThinking as sessionThinking, noteTurnActivity, setActivity, THINKING_MUTE } from './activity.js';
import { launchedSubagents, stepsText, subagentStore } from './subagents.js';
import { resumeAvailability, resumeDirectoryGone, resumeFailure, resumeFallback } from './resume.js';
import { forkAvailability, forkCopyRequest, forkSpawnParams } from './fork.js';
import { localDay, messageTime } from './time.js';
import { onServerScheme } from './serverUrl.js';
import { onFirstLine, onLastLine, promptHistory, stepHistory } from './history.js';
import { createWorktree, listWorktrees, readWorktreeDefault, removeWorktree, repoOf, restoreWorktree, setWorktreeDefault, worktreeNameError, worktreeOf, worktreeSelection } from './worktree.js';
import { activeSlash, applyCommand, searchCommands } from './commands.js';
import { capturedText, rowText, usageRows, usageTooltip } from './usage.js';
import { contextLine, contextUsage } from './context.js';
import { linkLabel, linkTracker, readLinkNames, scanHistory, setLinkName, writeLinkNames } from './links.js';
import { compactCount, lineStats, syncLines } from './lines.js';
import { replayEnd, replaysHistory, tokenStats } from './tokens.js';
import { formatTokens, heatmapWeeks, summarize } from './heatmap.js';
import { fitToViewport } from './viewport.js';
import { moveHost, readHostOrder, sortHosts, writeHostOrder } from './hostOrder.js';
import { SCALES, readChatScale, setChatScale } from './fontscale.js';
import { SKINS, hexRgb, paletteFor, readSkin, setGun, setMotion, setSkin, timeOfDay } from './skins.js';
import { createEffects } from './effects.js';
import { SLOTS, prepareSticker, readStickers, removeSticker, setSticker } from './stickers.js';
import { PRESETS, prepareWallpaper, readWallpaper, removeWallpaperImage, setWallpaperColor, setWallpaperFade, setWallpaperImage, wallpaperStyle } from './wallpaper.js';
import {
    archivedBefore, canDeleteSession, clearSessionStorage, deleteSessionsOnServer,
    deleteSummary, orphanedWorktrees, probeWorktrees, removeOrphanedWorktrees,
} from './deleteSession.js';

fitToViewport();

const nacl = window.nacl;
const $ = (id) => document.getElementById(id);
const DEFAULT_SERVER = 'https://api.cluster-fluster.com';
const WORKTREE_MARKER = '/.dev/worktree/';
const ARCHIVED_PAGE = 30;
const codexModels = codexModelLoader();

const state = {
    server: localStorage.getItem('happy.server') || DEFAULT_SERVER,
    token: localStorage.getItem('happy.token'),
    keys: null,
    doneShown: new Map(), // session id → when its "done" show last played (effects.js)
    sessions: new Map(),     // id -> { id, dataKey, meta, metadataVersion, active, activeAt, updatedAt }
    syncedAt: 0,             // highest server updatedAt seen, for changedSince
    current: null,
    threads: new Map(),      // session id -> { el, afterSeq, seen, scrollTop }: opened chats, kept rendered
    messageTimer: null,
    listTimer: null,
    collapsed: new Set(JSON.parse(localStorage.getItem('happy.collapsed') || '[]')),
    hostOrder: readHostOrder(localStorage.getItem('happy.hostOrder')), // computers as the person dragged them
    linkNames: readLinkNames(localStorage.getItem('happy.linkNames')), // url -> custom display name in the links panel
    dragHost: null,          // the computer being dragged; the list holds still meanwhile
    archivedOpen: localStorage.getItem('happy.archivedOpen') === '1', // the 已归档 group; closed by default
    archivedShown: ARCHIVED_PAGE, // how many archived rows the open group lists
    machines: null,          // the account's computers, for 恢复会话 (see refreshMachines)
    machinesAt: 0,
    machinesLoading: null,
    listSignature: null,
    seen: JSON.parse(localStorage.getItem('happy.seen') || '{}'), // session id -> newest seq seen in this browser
    bgDismissed: JSON.parse(localStorage.getItem('happy.bgDismissed') || '{}'), // session id -> [[launch call, seq]]: background tasks cleared by hand
    drafts: new Map(),       // session id -> unsent composer text
    pendingImages: new Map(), // session id -> [{ id, image | null, error? , promise }]: picked, not sent yet
    askDrafts: new Map(),    // "sessionId:questionSetId" -> { questionId: { options, custom } }
    askSent: new Set(),      // question sets answered here, hidden until agentState catches up
    askSignature: null,
    thinkingNode: null,
    browse: null,            // ↑ history in the composer: { sessionId, index, draft, text } while walking it
    lines: new Map(),        // session id -> lines changed, see linesOf
    linesQueue: [],          // sessions waiting for their counts to catch up, one at a time
    linesRunning: false,
    linesGen: 0,             // bumped on logout: a run still going stops
    linesFirst: null,        // the session just opened: the others step aside for it
    linesRender: null,
    usage: new Map(),        // session id -> token usage, see usageOf; kept after the session is deleted
    usageQueue: [],          // sessions waiting for their usage to catch up, one at a time, while the 用量 page is open
    usageRunning: false,
    usageGen: 0,             // bumped on logout: a run still going stops
    usageRender: null,
    usageDay: null,          // the day picked on the 用量 page; null: today
    usageHover: null,        // the day under the pointer or keyboard focus, shown instead of the picked one
    usageSummary: null,      // what the page shows now (heatmap.js summarize)
    usageStick: false,       // the heatmap scrolls to the newest week at the next render
    usageSaidStart: false,   // the screen-reader status already said the count started on this visit
    deletingIds: new Set(),  // session ids being deleted by this tab, so our own delete-session push is ignored
    deletingBatch: false,
};

// ---------- HTTP ----------

async function api(method, path, body, auth = true) {
    const headers = {};
    if (body) headers['Content-Type'] = 'application/json';
    if (auth) headers.Authorization = `Bearer ${state.token}`;
    const res = await fetch(state.server + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
    if (res.status === 401 && auth) { logout(); throw new Error('登录已失效，请重新登录'); }
    if (!res.ok) {
        const err = new Error(`服务器返回 ${res.status}`);
        err.status = res.status;
        throw err;
    }
    return res.json();
}
/** The bearer token, only for URLs on the Happy server itself (never a presigned third party). */
api.authHeaderFor = (url) => (new URL(url).origin === new URL(state.server).origin ? { Authorization: `Bearer ${state.token}` } : {});
/** A URL the server built for itself, on our https when it says http (see serverUrl.js). */
api.ownUrl = (url) => onServerScheme(url, state.server);

function notice(text) {
    const el = $('notice');
    el.textContent = text;
    clearTimeout(notice.timer);
    notice.timer = setTimeout(() => { el.textContent = ''; }, 6000);
}

// ---------- Login ----------

function readServer() {
    state.server = $('server').value.trim().replace(/\/$/, '') || DEFAULT_SERVER;
}

async function finishLogin(secret, token) {
    state.keys = await accountKeys(secret);
    state.token = token;
    localStorage.setItem('happy.secret', b64(secret));
    localStorage.setItem('happy.token', token);
    localStorage.setItem('happy.server', state.server);
    showApp();
}

async function loginWithSecret() {
    $('login-error').textContent = '';
    try {
        readServer();
        const secret = parseSecretKey($('secret').value);
        const keys = await accountKeys(secret);
        const { token } = await api('POST', '/v1/auth', authChallenge(keys), false);
        await finishLogin(secret, token);
    } catch (e) {
        $('login-error').textContent = e.message;
    }
}

let qrAbort = null;
async function loginWithQR() {
    $('login-error').textContent = '';
    readServer();
    qrAbort?.abort();
    const abort = (qrAbort = new AbortController());
    const kp = nacl.box.keyPair();
    const publicKey = b64(kp.publicKey);
    try {
        await api('POST', '/v1/auth/account/request', { publicKey }, false);
    } catch (e) {
        $('login-error').textContent = e.message;
        return;
    }
    const qr = window.qrcode(0, 'M');
    qr.addData('happy:///account?' + b64url(kp.publicKey));
    qr.make();
    $('qr').innerHTML = qr.createSvgTag({ cellSize: 5, margin: 0 }) +
        '<p>在手机上打开已登录的 Happy，选择关联新设备，扫描这个二维码。</p>';
    $('login-qr').hidden = true;
    while (!abort.signal.aborted) {
        await new Promise((r) => setTimeout(r, 1000));
        try {
            const r = await api('POST', '/v1/auth/account/request', { publicKey }, false);
            if (r.state !== 'authorized') continue;
            const secret = openAnonymous(unb64(r.response), kp.secretKey);
            if (!secret || secret.length !== 32) throw new Error('手机返回的密钥无法解开，请重新扫码');
            $('qr').innerHTML = '';
            $('login-qr').hidden = false;
            await finishLogin(secret, r.token);
            return;
        } catch (e) {
            $('login-error').textContent = e.message;
            $('login-qr').hidden = false;
            return;
        }
    }
}

function logout() {
    codexModels.clear();
    localStorage.removeItem('happy.secret');
    localStorage.removeItem('happy.token');
    // Decrypted links stay with the account, not on a shared machine.
    localStorage.removeItem('happy.linkNames');
    for (const key of Object.keys(localStorage)) if (key.startsWith('happy.links.') || key.startsWith('happy.lines.') || key.startsWith(USAGE_PREFIX)) localStorage.removeItem(key);
    clearInterval(state.messageTimer);
    clearInterval(state.listTimer);
    clearTimeout(state.linesRender);
    clearTimeout(state.usageRender);
    state.linesGen++;
    state.usageGen++;
    document.body.classList.remove('in-usage');
    socket?.disconnect();
    socket = null;
    Object.assign(state, { keys: null, token: null, current: null, sessions: new Map(), threads: new Map(), lines: new Map(), linesQueue: [], linesRunning: false, linesFirst: null, linesRender: null, usage: new Map(), usageQueue: [], usageRunning: false, usageRender: null, usageDay: null, usageHover: null, usageSummary: null, usageStick: false, usageSaidStart: false, syncedAt: 0, listSignature: null, askSignature: null, drafts: new Map(), linkNames: {}, deletingIds: new Set(), deletingBatch: false });
    $('app').hidden = true;
    $('login').hidden = false;
    desktop.reset();
    state.badge = 0;
    applyBrand();
}

// ---------- Sessions ----------

async function ingest(raw) {
    const known = state.sessions.get(raw.id);
    const dataKey = known?.dataKey ?? unwrapDataKey(state.keys, raw.dataEncryptionKey);
    if (!dataKey) return; // legacy secret-box sessions are not supported
    const meta = (raw.metadata && (await decryptJSON(dataKey, raw.metadata))) || {};
    const agentState = raw.agentState ? await decryptJSON(dataKey, raw.agentState) : null;
    const next = {
        id: raw.id, dataKey, meta, agentState,
        metadataVersion: raw.metadataVersion,
        agentStateVersion: raw.agentStateVersion ?? 0,
        active: raw.active,
        activeAt: raw.activeAt ?? raw.updatedAt,
        updatedAt: raw.updatedAt,
        createdAt: raw.createdAt ?? 0,
        seq: Math.max(raw.seq ?? 0, known?.seq ?? 0),
    };
    // Keep the object identity so an open chat follows its updates.
    const grew = known && next.seq > (known.seq ?? 0);
    if (known) Object.assign(known, next); else state.sessions.set(raw.id, next);
    const s = known ?? next;
    if (!s.active) setActivity(s, { active: false });
    if (grew) sessionChanged(s);
    // Just loaded: whether it is working is only known at its first keepalive (≤2s).
    else if (!known) { s.changedAt = Date.now() - UNREAD_SETTLE + THINKING_MUTE; setTimeout(() => renderList(), THINKING_MUTE + 50); }
    if (!(raw.id in state.seen)) { state.seen[raw.id] = next.seq; saveSeen(); } // first sight: nothing to flag yet
}

async function syncSessions() {
    const since = state.syncedAt;
    let cursor = null;
    do {
        const q = new URLSearchParams({ limit: '200' });
        if (cursor) q.set('cursor', cursor);
        if (since) q.set('changedSince', String(since));
        const page = await api('GET', `/v2/sessions?${q}`);
        for (const raw of page.sessions) {
            state.syncedAt = Math.max(state.syncedAt, raw.updatedAt);
            await ingest(raw);
        }
        cursor = page.hasNext ? page.nextCursor : null;
    } while (cursor);
    // Reconnects can miss turn-end pushes for chats other than the one on screen.
    await Promise.all([...state.sessions.values()].filter((s) => s.turnActivity?.running).map(syncActivity));
    queueAllLines();
    renderList();
    renderHead();
    renderAsk();
    renderUsage();
    if (document.body.classList.contains('in-settings')) renderSettings();
    if (usagePageOpen()) queueAllUsage();
}

const isArchived = (s) => s.meta.lifecycleState === 'archived';

function sessionTitle(s) {
    const kind = kindOf(s);
    if (kind === 'bot' && s.meta.bot.name) return s.meta.bot.name;
    if (kind === 'task' && s.meta.task.name) return s.meta.task.name;
    return s.meta.summary?.text || s.meta.name || s.meta.path?.split('/').filter(Boolean).pop() || '未命名会话';
}

function place(s) {
    const path = (s.meta.path || '').trim();
    const at = path.indexOf(WORKTREE_MARKER);
    const projectPath = at >= 0 ? path.slice(0, at) : path;
    const worktree = at >= 0 ? path.slice(at + WORKTREE_MARKER.length).split('/')[0] : null;
    const project = projectPath.split('/').filter(Boolean).pop() || '';
    const home = s.meta.homeDir;
    const shortPath = home && path.startsWith(home) ? '~' + path.slice(home.length) : path;
    return { projectPath, project, worktree, shortPath };
}

const machineKey = (s) => s.meta.machineId || s.meta.host || 'unknown';
const ONLINE_WINDOW = 15 * 60 * 1000; // same as GET /v2/sessions/active
const isOnline = (s) => s.active && !isArchived(s) && Date.now() - s.activeAt < ONLINE_WINDOW;
const byName = (a, b) => a.name.localeCompare(b.name, 'zh');

/**
 * What a session is, as the official apps read it: a bot (`metadata.bot`,
 * Happy Agent), a task (`metadata.task`; a session naming both is a bot),
 * or a chat in a project's checkout.
 */
function kindOf(s) {
    if (s.meta.bot && typeof s.meta.bot === 'object') return 'bot';
    if (s.meta.task && typeof s.meta.task === 'object') return 'task';
    return 'chat';
}

/**
 * The project and checkout a chat runs in: Happy Agent's own project and
 * workspace when it reports them, else the directory, with `.dev/worktree/*`
 * under the repository it belongs to. `workspaceId` is '' for the project's own checkout.
 */
function checkout(s) {
    const project = s.meta.project;
    if (project?.id) {
        const ws = s.meta.workspace;
        return {
            projectId: 'rig:' + project.id, projectName: project.name || project.id, projectTitle: project.name || project.id,
            workspaceId: ws?.id || '', workspaceName: ws?.id ? ws.name || ws.id : null,
        };
    }
    const p = place(s);
    const home = s.meta.homeDir?.replace(/\/+$/, '');
    const isHome = !p.projectPath || p.projectPath.replace(/\/+$/, '') === home;
    const shortProject = home && p.projectPath.startsWith(home) ? '~' + p.projectPath.slice(home.length) : p.projectPath;
    return {
        projectId: 'path:' + p.projectPath, projectName: isHome ? '~' : p.project || p.projectPath, projectTitle: shortProject || '~',
        workspaceId: p.worktree ? p.projectPath + WORKTREE_MARKER + p.worktree : '', workspaceName: p.worktree,
    };
}

const newestFirst = (a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id);
/** By a stored order key (the person's own order in the apps), then newest first. */
const byOrderKey = (key) => (a, b) => {
    const x = key(a) ?? '￿', y = key(b) ?? '￿';
    return x < y ? -1 : x > y ? 1 : newestFirst(a, b);
};

/**
 * Online sessions: computer › bots, tasks, then chats in a tree of
 * project › (its own chats, then worktree › chats). Computers go in the order
 * the person dragged them into, then by name. Ordered by things that do
 * not change while a session runs (names, order keys, creation time), so
 * heartbeats never reshuffle the list. `sessions` is the order rows show in.
 */
function groupLive(sessions) {
    const machines = new Map();
    for (const s of sessions) {
        const key = machineKey(s);
        if (!machines.has(key)) machines.set(key, { key, name: s.meta.host || '未知电脑', bots: [], tasks: [], projects: new Map() });
        const m = machines.get(key);
        const kind = kindOf(s);
        if (kind === 'bot') { m.bots.push(s); continue; }
        if (kind === 'task') { m.tasks.push(s); continue; }
        const c = checkout(s);
        if (!m.projects.has(c.projectId)) m.projects.set(c.projectId, { id: c.projectId, name: c.projectName, title: c.projectTitle, own: [], worktrees: new Map() });
        const p = m.projects.get(c.projectId);
        if (!c.workspaceId) { p.own.push(s); continue; }
        if (!p.worktrees.has(c.workspaceId)) p.worktrees.set(c.workspaceId, { id: c.workspaceId, name: c.workspaceName, sessions: [] });
        p.worktrees.get(c.workspaceId).sessions.push(s);
    }
    return sortHosts([...machines.values()], state.hostOrder)
        .map((m) => {
            const bots = m.bots.sort(byOrderKey((s) => s.meta.bot.orderKey));
            const tasks = m.tasks.sort(byOrderKey((s) => s.meta.task.orderKey));
            const projects = [...m.projects.values()]
                .sort((a, b) => byName(a, b) || a.id.localeCompare(b.id))
                .map((p) => {
                    const own = p.own.sort(newestFirst);
                    const worktrees = [...p.worktrees.values()]
                        .sort((a, b) => byName(a, b) || a.id.localeCompare(b.id))
                        .map((w) => ({ ...w, sessions: w.sessions.sort(newestFirst) }));
                    return { ...p, own, worktrees, sessions: [...own, ...worktrees.flatMap((w) => w.sessions)] };
                });
            const all = [...bots, ...tasks, ...projects.flatMap((p) => p.sessions)];
            return { key: m.key, name: m.name, bots, tasks, projects, sessions: all, count: all.length };
        });
}

/** The online sessions in the order the list shows them. */
function liveSessions() {
    return groupLive([...state.sessions.values()].filter((s) => s.meta.isSideChat !== true && isOnline(s)))
        .flatMap((m) => m.sessions);
}

const archivedAt = (s) => s.meta.lifecycleStateSince || s.updatedAt || 0;

/** Archived sessions, most recently archived first. */
function archivedSessions() {
    return [...state.sessions.values()]
        .filter((s) => s.meta.isSideChat !== true && isArchived(s))
        .sort((a, b) => archivedAt(b) - archivedAt(a) || a.id.localeCompare(b.id));
}

/** 今天 14:05 / 昨天 / 3月2日 / 2025年3月2日 */
function shortDate(ms) {
    if (!ms) return '';
    const d = new Date(ms);
    const now = new Date();
    const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const diff = Math.round((day(now) - day(d)) / 86400000);
    if (diff === 0) return d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
    if (diff === 1) return '昨天';
    if (d.getFullYear() === now.getFullYear()) return `${d.getMonth() + 1}月${d.getDate()}日`;
    return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
}

function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
}

/** Icon + label on a button; `busy` swaps the icon for a spinner. */
function setButton(button, icon, text, busy = false) {
    button.replaceChildren();
    if (busy) button.append(el('span', 'spin'));
    else if (icon) button.insertAdjacentHTML('beforeend', iconSvg(icon));
    if (text) button.append(el('span', 'label', text));
}

/** A waiting line: spinner + text. */
function waitingNode(className, text) {
    const node = el('p', className);
    node.append(el('span', 'spin'), el('span', 'label', text));
    return node;
}

function groupHead(name, count, collapsed, onToggle, icon = 'computer', sessions = []) {
    const head = el('button', 'group-head');
    head.setAttribute('aria-expanded', String(!collapsed));
    // Folded, a dot says a session inside waits for an answer or is unread (as on a project).
    if (sessions.some((s) => waitingSets(s).length)) head.classList.add('asking');
    else if (sessions.some(isUnread)) head.classList.add('unread');
    head.insertAdjacentHTML('beforeend', iconSvg(icon));
    head.append(el('span', 'name', name), el('span', 'count', String(count)), el('span', 'mark'), el('span', 'chev'));
    head.onclick = onToggle;
    return head;
}

/** 等你批准 when all it waits on are tool approvals, else 等你回答. */
const waitingLabel = (s) => (waitingSets(s).every((set) => set.via === 'approval') ? '等你批准' : '等你回答');

/** Between turns, but a subagent or command it started in the background still runs (known once opened here). */
function inBackground(s) {
    return !isThinking(s) && !!s.active && !isArchived(s) && (state.threads.get(s.id)?.background?.tasks().length ?? 0) > 0;
}

/** The row and chat share heartbeat plus main-turn evidence, while the CLI is online. */
const isThinking = (s) => isOnline(s) && sessionThinking(s);

/** In a turn, or something it started still runs in the background: the row spins. */
const isWorking = (s) => isThinking(s) || inBackground(s);

/** 等你回答 > 正在工作 / 后台运行中 > 闲置: what the row's icon says. */
function rowStatus(s) {
    if (waitingSets(s).length) return waitingLabel(s);
    if (isThinking(s)) return '正在工作';
    if (inBackground(s)) return '后台运行中';
    return isUnread(s) ? '已完成，还没看' : '闲置';
}

// ---------- Read / unread ----------
// A session is unread when it is idle and has messages newer than the newest
// one seen here. Kept per browser (like the phone app, it is not synced).

let seenTimer = null;
function saveSeen() {
    clearTimeout(seenTimer);
    seenTimer = setTimeout(() => {
        const known = {};
        for (const [id, seq] of Object.entries(state.seen)) if (state.sessions.has(id)) known[id] = seq;
        state.seen = known;
        localStorage.setItem('happy.seen', JSON.stringify(known));
    }, 300);
}

/** How long a session must sit still before it counts as done: longer than the
 *  gap between two turns or a message and the agent picking it up (keepalives come every 2s). */
const UNREAD_SETTLE = 6000;

/** Has messages newer than the newest one seen in this browser. */
function hasUnseen(s) {
    return !isArchived(s) && !waitingSets(s).length && (s.seq ?? 0) > (state.seen[s.id] ?? Infinity);
}

/** The "done, unread" mark: unseen, not working, and settled (no flashes between turns). */
function isUnread(s) {
    return hasUnseen(s) && !isWorking(s) && Date.now() - (s.changedAt ?? 0) >= UNREAD_SETTLE;
}

/** A message arrived or work started/stopped: look again once it has settled. */
function sessionChanged(s) {
    s.changedAt = Date.now();
    clearTimeout(s.settleTimer);
    s.settleTimer = setTimeout(() => renderList(), UNREAD_SETTLE + 50);
}

/** Flip a row's status without rebuilding it on every heartbeat or turn step. */
function refreshActivityRow(s) {
    const r = $('list').querySelector(`.row[data-id="${CSS.escape(s.id)}"]`);
    if (r) { r.classList.toggle('busy', isWorking(s)); r.title = rowStatus(s); }
    effects.wake();
}

/**
 * Track decrypted turn evidence even before this session's thread has been opened.
 * `live`: a message pushed just now; a page of history celebrates once for the whole page (decodePage).
 */
function trackActivity(s, raw, seq, sentAt, live = true) {
    const before = isThinking(s);
    noteTurnActivity(s, raw, seq, Date.now(), sentAt);
    if (before === isThinking(s)) return;
    if (before && live) celebrateDone(s);
    sessionChanged(s);
    renderList();
    refreshActivityRow(s);
    const thread = state.threads.get(s.id);
    if (thread?.newest) refreshTurn(thread, thread.newest);
    if (s === state.current) renderThinking();
}

/** The settings or 用量 page is over the chat. */
function coveredByPage() {
    return document.body.classList.contains('in-settings') || document.body.classList.contains('in-usage');
}

/** The person is looking at this session right now. */
function viewing(s) {
    // A window can be visible behind other apps (browser or Mac app): only one in front counts as looked at.
    return s === state.current && document.visibilityState === 'visible' && !coveredByPage()
        && document.hasFocus();
}

function markRead(s) {
    if (!s || !viewing(s)) return;
    const thread = state.threads.get(s.id);
    s.seq = Math.max(s.seq ?? 0, thread?.afterSeq ?? 0);
    if (state.seen[s.id] === s.seq) return;
    state.seen[s.id] = s.seq;
    saveSeen();
    renderList();
}

/** The logo of the agent a session runs on, leading the row. */
function agentIcon(s) {
    const flavor = agentFlavor(s.meta);
    const icon = el('span', 'agent-icon');
    icon.dataset.agent = flavor;
    icon.title = AGENT_NAMES[flavor] ?? flavor;
    icon.innerHTML = agentIconSvg(flavor, 14);
    return icon;
}

function row(s, sub) {
    const r = el('button', 'row');
    r.dataset.id = s.id;
    if (isWorking(s)) r.classList.add('busy');
    if (waitingSets(s).length) r.classList.add('asking');
    if (isUnread(s)) r.classList.add('unread');
    r.title = rowStatus(s);
    if (s === state.current) { r.classList.add('selected'); r.setAttribute('aria-current', 'true'); }
    const title = el('span', 'title');
    // All three icons are there; CSS shows the one for the row's state, so
    // the busy class can flip on a heartbeat without rebuilding the row.
    const status = el('span', 'status');
    status.innerHTML = iconSvg('idle', 14) + iconSvg('working', 14) + iconSvg('waiting', 14) + iconSvg('unread', 14);
    status.firstElementChild.classList.add('st-idle');
    status.children[1].classList.add('st-working');
    status.children[2].classList.add('st-waiting');
    status.children[3].classList.add('st-unread');
    title.append(agentIcon(s), status, el('span', 'name', sessionTitle(s)));
    if (waitingSets(s).length) title.append(el('em', 'asking', waitingLabel(s)));
    const lines = linesNode(s);
    if (lines) title.append(lines);
    r.append(title);
    const parts = [].concat(sub ?? []).filter(Boolean);
    if (parts.length) {
        const line = el('span', 'sub');
        line.append(...parts.map((t) => el('span', null, t)));
        r.append(line);
    }
    r.onclick = () => openSession(s);
    return r;
}

function renderList() {
    const list = $('list');
    const groups = groupLive([...state.sessions.values()].filter((s) => s.meta.isSideChat !== true && isOnline(s)));
    const { badge } = desktop.update(groups.flatMap((m) => m.sessions), {
        isUnread, isAsking: (s) => waitingSets(s).length > 0, title: sessionTitle, focused: document.hasFocus(),
    });
    if (badge !== state.badge) { state.badge = badge; applyBrand(); }
    const archived = archivedSessions();
    const archivedRows = state.archivedOpen ? archived.slice(0, state.archivedShown) : [];

    // Rebuild only when what the list shows changed; heartbeats alone do not.
    const signature = JSON.stringify([[...state.collapsed], groups.map((m) =>
        [m.key, m.name, m.sessions.map((s) => [s.id, sessionTitle(s), kindOf(s), JSON.stringify(checkout(s)), s.meta.task?.folderName, waitingSets(s).length, isUnread(s), inBackground(s), linesKey(s)])]),
        archived.length, archived.some(canDeleteSession), state.archivedOpen, archived.length > archivedRows.length,
        archivedRows.map((s) => [s.id, sessionTitle(s), s.meta.path, s.meta.host, archivedAt(s), linesKey(s)])]);
    if (signature === state.listSignature) return;
    if (state.dragHost) return; // rebuilt when the drag ends; removing the dragged head would cancel it
    state.listSignature = signature;

    const keepScroll = list.scrollTop;
    list.replaceChildren();
    if (groups.length === 0) list.append(el('p', 'empty-list', '没有在线的会话。在电脑上运行 happy 开始一个。'));
    for (const m of groups) {
        const collapsed = state.collapsed.has(m.key);
        const section = el('section', 'machine' + (collapsed ? ' collapsed' : ''));
        section.dataset.key = m.key;
        const head = groupHead(m.name, m.count, collapsed, () => toggleCollapsed(m.key), 'computer', m.sessions);
        section.append(head);
        dragHost(section, head, m.key);
        const rows = el('div', 'rows');
        if (m.bots.length) rows.append(kindBlock('Bot', 'agent', m.bots.map((s) => row(s))));
        if (m.tasks.length) rows.append(kindBlock('任务', 'todo', m.tasks.map((s) => row(s, taskPath(s)))));
        if (m.projects.length) rows.append(kindBlock(null, null, m.projects.map((p) => {
            const key = `${m.key}\u0000${p.id}`;
            const worktrees = p.worktrees.map((w) => treeNode(`${key}\u0000${w.id}`, 'worktree', 'branch', w.name, w.id, w.sessions,
                w.sessions.map((s) => row(s))));
            return treeNode(key, 'project', 'folder', p.name, p.title, p.sessions, [...p.own.map((s) => row(s)), ...worktrees]);
        })));
        section.append(rows);
        list.append(section);
    }
    if (archived.length) list.append(archivedSection(archived, archivedRows));
    list.scrollTop = keepScroll;
    effects.wake(); // a row may be waiting for you now
}

/** The computers' keys in the order the list shows them. */
const shownHosts = () => [...$('list').querySelectorAll('section.machine[data-key]')].map((x) => x.dataset.key);

/** Put computer `key` before (or `after`) `target`; remembered in this browser. */
function placeHost(key, target, after = false) {
    const order = moveHost(state.hostOrder, shownHosts(), key, target, after);
    if (order === state.hostOrder) return;
    state.hostOrder = order;
    try { localStorage.setItem('happy.hostOrder', writeHostOrder(order)); } catch { /* full: this tab still has it */ }
    renderList();
}

/** Drop marks off every computer. */
const clearHostMarks = () => $('list').querySelectorAll('.drop-before, .drop-after, .dragging')
    .forEach((x) => x.classList.remove('drop-before', 'drop-after', 'dragging'));

/** Over the lower half of a computer, a drop goes below it. */
const dropsAfter = (section, e) => { const r = section.getBoundingClientRect(); return e.clientY > r.top + r.height / 2; };

/** Drag a computer by its head onto another one to reorder them. */
function dragHost(section, head, key) {
    head.draggable = true;
    head.addEventListener('dragstart', (e) => {
        state.dragHost = key;
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', key); // Firefox starts no drag without data
        section.classList.add('dragging');
    });
    head.addEventListener('dragend', () => {
        state.dragHost = null;
        clearHostMarks();
        renderList(); // catch up on what changed meanwhile
    });
    section.addEventListener('dragover', (e) => {
        if (!state.dragHost) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        const after = dropsAfter(section, e);
        section.classList.toggle('drop-before', state.dragHost !== key && !after);
        section.classList.toggle('drop-after', state.dragHost !== key && after);
    });
    section.addEventListener('dragleave', (e) => {
        if (!section.contains(e.relatedTarget)) section.classList.remove('drop-before', 'drop-after');
    });
    section.addEventListener('drop', (e) => {
        if (!state.dragHost) return;
        e.preventDefault();
        const from = state.dragHost;
        state.dragHost = null;
        clearHostMarks();
        placeHost(from, key, dropsAfter(section, e));
    });
}

/** Fold or unfold a computer, project or worktree; remembered in this browser. */
function toggleCollapsed(key) {
    if (state.collapsed.has(key)) state.collapsed.delete(key); else state.collapsed.add(key);
    localStorage.setItem('happy.collapsed', JSON.stringify([...state.collapsed]));
    renderList();
}

/** Happy Desktop's place for a task: its folder under ~/Tasks. */
const taskPath = (s) => (s.meta.task.folderName ? `~/Tasks/${s.meta.task.folderName}` : '~/Tasks');

/** One kind of session inside a computer: Bot / 任务 under a small label; the project tree goes without one. */
function kindBlock(label, icon, children) {
    const block = el('div', 'kind');
    if (label) {
        const head = el('div', 'kind-head');
        head.insertAdjacentHTML('beforeend', iconSvg(icon, 13));
        head.append(el('span', null, label));
        block.append(head);
    }
    block.append(...children);
    return block;
}

/**
 * A foldable project or worktree in the chat tree. Open by default; folded,
 * its head carries a dot when a chat inside waits for an answer or is unread.
 */
function treeNode(key, kind, icon, name, title, sessions, children) {
    const collapsed = state.collapsed.has(key);
    const node = el('div', `tree ${kind}` + (collapsed ? ' collapsed' : ''));
    const head = el('button', 'tree-head');
    head.setAttribute('aria-expanded', String(!collapsed));
    if (title) head.title = title;
    if (sessions.some((s) => waitingSets(s).length)) head.classList.add('asking');
    else if (sessions.some(isUnread)) head.classList.add('unread');
    head.insertAdjacentHTML('beforeend', iconSvg(icon, 14));
    head.append(el('span', 'name', name), el('span', 'count', String(sessions.length)), el('span', 'mark'));
    const here = newSessionTarget(sessions, kind === 'worktree');
    if (here) {
        // A span, not a button: it sits inside the head's button, which opens or folds the group.
        const add = el('span', 'tree-new');
        add.setAttribute('role', 'button');
        add.tabIndex = 0;
        add.title = add.ariaLabel = '在这里新建会话';
        add.innerHTML = iconSvg('plus', 14);
        const open = (e) => { e.stopPropagation(); e.preventDefault(); openNewSession(here.machineId, here.dir); };
        add.onclick = open;
        add.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') open(e); };
        head.append(add);
    }
    head.append(el('span', 'chev'));
    head.onclick = () => toggleCollapsed(key);
    const rows = el('div', 'rows');
    rows.append(...children);
    node.append(head, rows);
    return node;
}

/** The 已归档 group under the computers: newest first, a page at a time. */
function archivedSection(archived, shown) {
    const collapsed = !state.archivedOpen;
    const section = el('section', 'machine archived' + (collapsed ? ' collapsed' : ''));
    const head = groupHead('已归档', archived.length, collapsed, () => {
        state.archivedOpen = !state.archivedOpen;
        state.archivedShown = ARCHIVED_PAGE;
        if (state.archivedOpen) localStorage.setItem('happy.archivedOpen', '1'); else localStorage.removeItem('happy.archivedOpen');
        renderList();
    }, 'archive');
    if (archived.some(canDeleteSession)) {
        // A span, not a button: it sits inside the head's button, which opens or folds the group.
        const del = el('span', 'group-action');
        del.setAttribute('role', 'button');
        del.tabIndex = 0;
        del.title = del.ariaLabel = '批量删除已归档会话';
        del.innerHTML = iconSvg('trash', 14);
        const open = (e) => { e.stopPropagation(); e.preventDefault(); openBatchDelete(); };
        del.onclick = open;
        del.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') open(e); };
        head.insertBefore(del, head.querySelector('.chev'));
    }
    section.append(head);
    const rows = el('div', 'rows');
    for (const s of shown) {
        const { project, worktree } = place(s);
        const kind = kindOf(s);
        const where = kind === 'bot' ? 'Bot' : kind === 'task' ? taskPath(s) : worktree ? `${project} / ${worktree}` : project;
        rows.append(row(s, [s.meta.host, where, shortDate(archivedAt(s))]));
    }
    if (archived.length > shown.length) {
        const more = el('button', 'more', `再显示 ${Math.min(ARCHIVED_PAGE, archived.length - shown.length)} 个`);
        more.onclick = () => { state.archivedShown += ARCHIVED_PAGE; renderList(); };
        rows.append(more);
    }
    section.append(rows);
    return section;
}

/** Move the highlight without touching the rest of the list. */
function markSelected() {
    for (const r of $('list').querySelectorAll('.row')) {
        const on = r.dataset.id === state.current?.id;
        r.classList.toggle('selected', on);
        if (on) r.setAttribute('aria-current', 'true'); else r.removeAttribute('aria-current');
    }
}

function renderHead() {
    const s = state.current;
    $('archive').hidden = !s || isArchived(s);
    renderArchiveButton();
    $('delete-session').hidden = !s || !canDeleteSession(s);
    renderDeleteButton();
    // Archived, or its CLI is gone: nothing would pick a message up, so offer to bring it back instead.
    $('composer').hidden = !s || isDisconnected(s);
    $('readonly').hidden = !s || !isDisconnected(s);
    renderResume();
    renderLinks();
    if (!s) {
        $('chat-title').textContent = '';
        $('chat-sub').replaceChildren();
        return;
    }
    $('chat-title').textContent = sessionTitle(s);
    const { shortPath } = place(s);
    const status = isArchived(s) ? '已归档' : s.active ? '在线' : '离线';
    $('chat-sub').replaceChildren(...[s.meta.host, shortPath, status].filter(Boolean).map((t) => el('span', null, t)));
    const lines = linesNode(s);
    if (lines) $('chat-sub').append(lines);
}

// ---------- Lines changed: +120 −34 in the list and the title (see lines.js) ----------

const LINES_RETRY_MS = 60_000;
const LINES_PAGE = 200; // the server allows 500
const linesStoreKey = (id) => `happy.lines.${id}`;

/** What a message decrypts to, or null. */
async function decryptMessage(s, m) {
    return m?.content?.t === 'encrypted' ? decryptJSON(s.dataKey, m.content.c) : null;
}

/** A session's counts: { stats, cover, busy, dirty, failedAt }, read from this browser on first use. */
function linesOf(s) {
    let idx = state.lines.get(s.id);
    if (idx) return idx;
    let cached = null;
    try {
        const c = JSON.parse(localStorage.getItem(linesStoreKey(s.id)) || 'null');
        if (c?.v === 1 && Number.isFinite(c.from) && Number.isFinite(c.to)) cached = c;
    } catch {
        // unreadable: count again
    }
    idx = {
        stats: lineStats(cached),
        cover: cached && { from: cached.from, to: cached.to, complete: !!cached.complete }, // the seqs counted (see syncLines)
        busy: false,  // a sync is running
        dirty: false, // a message came in during it
        failedAt: 0,
    };
    state.lines.set(s.id, idx);
    return idx;
}

function saveLines(s, idx) {
    if (!idx.cover) return;
    try {
        localStorage.setItem(linesStoreKey(s.id), JSON.stringify({ v: 1, ...idx.cover, ...idx.stats.toJSON() }));
    } catch (e) {
        console.error(e);
    }
}

/** Kept up to date: the online sessions, and whichever is open. */
const linesTracked = (s) => s === state.current || (s.meta.isSideChat !== true && isOnline(s));

function needsLines(s) {
    const idx = linesOf(s);
    if (idx.busy || Date.now() - idx.failedAt < LINES_RETRY_MS) return false;
    return !idx.cover || !idx.cover.complete || idx.cover.to < (s.seq ?? 0);
}

/** Line up one session; `first`: before the rest (the one just opened). */
function wantLines(s, first = false) {
    const queue = state.linesQueue;
    const at = queue.indexOf(s);
    if (at >= 0 && first) queue.splice(at, 1);
    if (at < 0 || first) {
        if (!needsLines(s)) return;
        if (first) { queue.unshift(s); state.linesFirst = s; } else queue.push(s);
    }
    runLines();
}

/** Every tracked session that is behind, in list order. */
function queueAllLines() {
    if (state.current) wantLines(state.current);
    for (const s of liveSessions()) wantLines(s);
}

async function runLines() {
    if (state.linesRunning) return;
    state.linesRunning = true;
    const gen = state.linesGen;
    try {
        while (state.linesGen === gen && state.linesQueue.length) {
            const s = state.linesQueue.shift();
            if (state.linesFirst === s) state.linesFirst = null;
            if (needsLines(s)) await syncSessionLines(s);
        }
    } finally {
        if (state.linesGen === gen) state.linesRunning = false;
    }
}

/** Decrypt a page of raw messages, in seq order: [{ seq, raw, createdAt }] (createdAt: server time, ms). */
async function messageRows(s, messages) {
    return Promise.all(messages.map(async (m) => ({ seq: m.seq, raw: await decryptMessage(s, m), createdAt: m.createdAt })));
}

async function syncSessionLines(s) {
    const idx = linesOf(s);
    const alive = () => state.lines.get(s.id) === idx; // gone on logout
    const url = (q) => `/v3/sessions/${encodeURIComponent(s.id)}/messages?${q}`;
    idx.busy = true;
    idx.dirty = false;
    try {
        await syncLines({
            stats: idx.stats,
            cover: idx.cover,
            target: () => s.seq ?? 0,
            fetchOlder: async (before) => {
                const page = await api('GET', url(`before_seq=${before}&limit=${LINES_PAGE}`));
                return { rows: await messageRows(s, page.messages.slice().reverse()), hasMore: page.hasMore }; // DESC -> ASC
            },
            fetchNewer: async (after) => {
                const page = await api('GET', url(`after_seq=${after}&limit=${LINES_PAGE}`));
                return { rows: await messageRows(s, page.messages), hasMore: page.hasMore };
            },
            save: (cover) => {
                if (!alive()) return;
                idx.cover = cover;
                saveLines(s, idx);
                linesChanged(s);
            },
            alive,
            pause: () => state.linesFirst !== null && state.linesFirst !== s,
        });
    } catch (e) {
        console.error(e);
        idx.failedAt = Date.now(); // the next list sync after a minute tries again
    } finally {
        idx.busy = false;
    }
    if (alive() && (idx.dirty || state.linesFirst)) wantLines(s); // what came in while it ran, or the rest after stepping aside
}

/** A pushed message: counted at once when it continues what is counted, else fetched. */
function pushLines(s, m, raw) {
    const idx = linesOf(s);
    if (idx.busy) { idx.dirty = true; return; }
    if (idx.cover && m.seq === idx.cover.to + 1) {
        const changed = idx.stats.see(raw);
        idx.cover = { ...idx.cover, to: m.seq };
        saveLines(s, idx);
        if (changed) linesChanged(s);
        return;
    }
    if (!idx.cover || m.seq > idx.cover.to) wantLines(s);
}

/** Redraw what shows the counts, at most a few times a second. */
function linesChanged() {
    if (state.linesRender) return;
    state.linesRender = setTimeout(() => {
        state.linesRender = null;
        renderList();
        const s = state.current;
        const sub = $('chat-sub');
        sub.querySelector('.lines')?.remove();
        const node = s && linesNode(s);
        if (node) sub.append(node);
    }, 250);
}

/** What the counts look like now, for the list's change check. */
function linesKey(s) {
    const { stats, cover } = linesOf(s);
    return `${stats.add}/${stats.del}/${stats.files}/${cover?.complete ? 1 : 0}`;
}

/** "+120 −34", or null while the session has changed nothing. */
function linesNode(s) {
    const { stats, cover } = linesOf(s);
    if (!stats.add && !stats.del) return null;
    const node = el('span', 'lines');
    node.append(el('span', 'add', `+${compactCount(stats.add)}`), el('span', 'del', `−${compactCount(stats.del)}`));
    node.title = `改了 ${stats.files} 个文件：新增 ${stats.add} 行，删除 ${stats.del} 行`
        + (cover?.complete ? '' : '（更早的消息还在统计）')
        + '\n按改文件的工具调用统计，在命令行里改的不算';
    return node;
}

// ---------- Token usage: the 用量 page (see tokens.js, heatmap.js) ----------
// Every session's history, one session at a time, only while the page is open:
// the same newer-then-older walk as the line counts (syncLines), cached per
// session in happy.usage.<id>. The totals read every cached session, so a
// session deleted from the server keeps counting; logout clears them all.

const USAGE_RETRY_MS = 60_000;
const USAGE_PAGE = 500; // the server's limit
const USAGE_PREFIX = 'happy.usage.';
const WEEKDAYS = '日一二三四五六';

/** The 用量 page is showing. */
function usagePageOpen() {
    return document.body.classList.contains('in-usage');
}

/**
 * What this browser saved for a session, or null: { v, agent, days, edge } plus the seqs counted
 * (from, to, complete; absent while a fork is still looking for its first message) and the optional
 * checkedTo (the session's seq when a sync last reached its end), replayEnd / replayScan (forks).
 */
function readUsageCache(id) {
    try {
        const c = JSON.parse(localStorage.getItem(USAGE_PREFIX + id) || 'null');
        const daysOk = c?.days !== null && typeof c?.days === 'object' && !Array.isArray(c.days);
        return c?.v === 1 && daysOk ? c : null;
    } catch {
        return null; // unreadable: count again
    }
}

/** The seqs a cache counted (see syncLines), or null. */
const usageCover = (c) => (c && Number.isFinite(c.from) && Number.isFinite(c.to) ? { from: c.from, to: c.to, complete: !!c.complete } : null);
const seqOr = (v, d) => (Number.isFinite(v) ? v : d);

/** A session's usage: { stats, cover, agent, busy, dirty, failedAt, ... }, read from this browser on first use. */
function usageOf(s) {
    let u = state.usage.get(s.id);
    if (u) return u;
    const cached = readUsageCache(s.id);
    const cover = usageCover(cached);
    u = {
        stats: tokenStats(cover ? cached : null),
        cover, // the seqs counted (see syncLines)
        checkedTo: cover ? seqOr(cached.checkedTo, 0) : 0, // s.seq when a sync last found nothing newer (it can run ahead of the last message)
        // A fork's replay of its parent ends where the first app message starts (tokens.js replayEnd); until
        // one is found, replayScan is how far the search got.
        replayEnd: seqOr(cached?.replayEnd, null),
        replayScan: seqOr(cached?.replayScan, 0),
        agent: agentFlavor(s.meta),
        busy: false,  // a sync is running
        dirty: false, // a message came in during it
        failedAt: 0,
    };
    state.usage.set(s.id, u);
    return u;
}

function saveUsage(s, u) {
    const replay = replaysHistory(s.meta) ? (u.replayEnd !== null ? { replayEnd: u.replayEnd } : { replayScan: u.replayScan }) : {};
    if (!u.cover && !replaysHistory(s.meta)) return;
    const counted = u.cover ? { ...u.cover, ...u.stats.toJSON(), checkedTo: u.checkedTo } : { days: {} };
    try {
        localStorage.setItem(USAGE_PREFIX + s.id, JSON.stringify({ v: 1, agent: u.agent, ...counted, ...replay }));
    } catch (e) {
        console.error(e);
    }
}

/** A fork that has no message from an app yet: all of it is the parent's replay, nothing to count. */
const usageAllReplay = (s, u) => replaysHistory(s.meta) && u.replayEnd === null;

/** Counted up to the session's newest message, back to its first. */
function usageDone(s) {
    const u = usageOf(s);
    const seq = s.seq ?? 0;
    if (usageAllReplay(s, u)) return u.replayScan >= seq;
    return !!u.cover?.complete && Math.max(u.cover.to, u.checkedTo) >= seq;
}

function needsUsage(s) {
    const u = usageOf(s);
    if (u.busy || Date.now() - u.failedAt < USAGE_RETRY_MS) return false;
    return !usageDone(s);
}

/** Line up one session, while the page is open. */
function wantUsage(s) {
    if (!usagePageOpen()) return;
    if (!state.usageQueue.includes(s) && needsUsage(s)) state.usageQueue.push(s);
    runUsage();
}

/** Every session that is behind, the most recently active first (their days fill in first). */
function queueAllUsage() {
    const sessions = [...state.sessions.values()].sort((a, b) => (b.activeAt ?? 0) - (a.activeAt ?? 0));
    for (const s of sessions) wantUsage(s);
    usageChanged();
}

async function runUsage() {
    if (state.usageRunning) return;
    state.usageRunning = true;
    const gen = state.usageGen;
    try {
        while (state.usageGen === gen && usagePageOpen() && state.usageQueue.length) {
            const s = state.usageQueue.shift();
            if (state.sessions.get(s.id) === s && needsUsage(s)) await syncSessionUsage(s); // deleted meanwhile: skip
        }
    } finally {
        if (state.usageGen === gen) {
            state.usageRunning = false;
            usageChanged();
        }
    }
}

/**
 * A fork's first message from an app, searched from the start (after_seq pages) and remembered:
 * happy-cli claude/runClaude.ts replays the parent's JSONL, usage and all, before the CLI takes any
 * message, so whatever comes before that message is the parent's and was counted there.
 */
async function findReplayEnd(s, u, alive, url) {
    while (alive() && u.replayEnd === null) {
        const want = s.seq ?? 0;
        const page = await api('GET', url(`after_seq=${u.replayScan}&limit=${USAGE_PAGE}`));
        if (!alive()) return;
        const rows = await messageRows(s, page.messages);
        if (!alive()) return;
        u.replayEnd = replayEnd(rows);
        if (rows.length) u.replayScan = Math.max(u.replayScan, rows.at(-1).seq);
        const end = !page.hasMore || !rows.length;
        if (end && u.replayEnd === null) u.replayScan = Math.max(u.replayScan, want); // s.seq can run ahead of the last message
        saveUsage(s, u);
        usageChanged();
        if (end) return;
    }
}

async function syncSessionUsage(s) {
    const u = usageOf(s);
    // Gone on logout; closing the page stops it after the page in flight (what came before is saved).
    const alive = () => state.usage.get(s.id) === u && usagePageOpen();
    const url = (q) => `/v3/sessions/${encodeURIComponent(s.id)}/messages?${q}`;
    u.busy = true;
    u.dirty = false;
    try {
        if (replaysHistory(s.meta) && u.replayEnd === null) await findReplayEnd(s, u, alive, url);
        if (alive() && !usageAllReplay(s, u)) await syncUsagePages(s, u, alive, url);
    } catch (e) {
        console.error(e);
        u.failedAt = Date.now(); // the next list sync after a minute tries again
    } finally {
        // Forget the keys this sync saw, keeping the edges (all a later sync needs), or they pile up all session long.
        u.stats = tokenStats(u.stats.toJSON());
        u.busy = false;
    }
    if (u.dirty && state.usage.get(s.id) === u) wantUsage(s); // what came in while it ran
}

/** The newer-then-older walk (syncLines) over a session's messages, a fork's replay left out. */
async function syncUsagePages(s, u, alive, url) {
    // A fork's replay was read while looking for its end: start right at the first message.
    if (u.replayEnd !== null) u.cover ??= { from: 0, to: u.replayEnd - 1, complete: true };
    const skip = u.replayEnd ?? 0;
    const stats = u.stats;
    let caughtUp = 0; // s.seq when a page came back with nothing after it
    await syncLines({
        stats: { see: (raw, row) => (row.seq < skip ? false : stats.see(raw, row)) },
        cover: u.cover,
        target: () => s.seq ?? 0,
        fetchOlder: async (before) => {
            const want = s.seq ?? 0;
            const page = await api('GET', url(`before_seq=${before}&limit=${USAGE_PAGE}`));
            if (before === LATEST) caughtUp = Math.max(caughtUp, want); // the newest page
            return { rows: await messageRows(s, page.messages.slice().reverse()), hasMore: page.hasMore }; // DESC -> ASC
        },
        fetchNewer: async (after) => {
            const want = s.seq ?? 0;
            const page = await api('GET', url(`after_seq=${after}&limit=${USAGE_PAGE}`));
            if (!page.hasMore || !page.messages.length) caughtUp = Math.max(caughtUp, want);
            return { rows: await messageRows(s, page.messages), hasMore: page.hasMore };
        },
        save: (cover) => {
            if (!alive()) return;
            u.cover = cover;
            saveUsage(s, u);
            usageChanged();
        },
        alive,
    });
    // The server hands out a seq before it turns a duplicate away, so s.seq can stay ahead of
    // the last message for good; a walk that reached the end counts as caught up to it.
    if (alive() && u.cover && caughtUp > u.checkedTo) {
        u.checkedTo = caughtUp;
        saveUsage(s, u);
    }
}

/** A pushed message while the page is open: fetched with the rest of its session's new messages. */
function pushUsage(s) {
    const u = usageOf(s);
    if (u.busy) u.dirty = true;
    else wantUsage(s);
}

/** Redraw the page, at most a few times a second. */
function usageChanged() {
    if (state.usageRender || !usagePageOpen()) return;
    state.usageRender = setTimeout(() => {
        state.usageRender = null;
        if (usagePageOpen()) renderUsagePage();
    }, 250);
}

/** Every session counted in this browser: the ones loaded this run from memory, deleted ones from their cache. */
function usageEntries() {
    const entries = new Map();
    for (const key of Object.keys(localStorage)) {
        if (!key.startsWith(USAGE_PREFIX)) continue;
        const id = key.slice(USAGE_PREFIX.length);
        if (state.usage.has(id)) continue;
        const c = readUsageCache(id);
        if (usageCover(c)) entries.set(id, { agent: typeof c.agent === 'string' ? c.agent : 'claude', days: tokenStats(c).days });
    }
    for (const [id, u] of state.usage) if (u.cover) entries.set(id, { agent: u.agent, days: u.stats.days });
    return entries;
}

/** "11 月 3 日 周一" for "2026-11-03". */
function usageDayName(day) {
    const [y, m, d] = day.split('-').map(Number);
    return `${m} 月 ${d} 日 周${WEEKDAYS[new Date(y, m - 1, d).getDay()]}`;
}

function openUsage() {
    document.body.classList.remove('in-settings');
    document.body.classList.add('in-usage', 'in-chat');
    state.usageStick = true;
    state.usageHover = null;
    state.usageSaidStart = false;
    queueAllUsage(); // first, so the first render already knows it is syncing (no stale "done" for screen readers)
    renderUsagePage();
}

function closeUsage() {
    document.body.classList.remove('in-usage');
    if (!state.current) document.body.classList.remove('in-chat');
    markRead(state.current);
}

/** The totals, the heatmap, the picked day's detail and how far the sync got. */
function renderUsagePage() {
    const entries = usageEntries();
    const today = new Date();
    const sum = summarize([...entries.values()], today);
    state.usageSummary = sum;

    const sessions = [...state.sessions.values()];
    const syncing = state.usageRunning || state.usageQueue.length > 0;
    const behind = sessions.filter((s) => !usageDone(s)).length;
    const progress = syncing
        ? `统计中 ${sessions.length - behind} / ${sessions.length} 个会话…`
        : `已统计 ${entries.size} 个会话` + (behind ? `，${behind} 个没统计完，稍后重试` : '');
    if ($('usage-progress').textContent !== progress) $('usage-progress').textContent = progress;
    // Screen readers hear when the count starts (once per visit) and where it ends, not every step of the counter.
    const said = syncing ? (state.usageSaidStart ? null : '正在统计用量…') : progress;
    if (syncing) state.usageSaidStart = true;
    if (said !== null && $('usage-status').textContent !== said) $('usage-status').textContent = said;

    const stat = (label, value, when) => {
        const node = el('div', 'usage-stat');
        const line = el('div', 'value', value);
        if (when) line.append(el('span', 'when', when));
        node.append(el('span', 'label', label), line);
        return node;
    };
    $('usage-stats').replaceChildren(
        stat('累计', formatTokens(sum.total)),
        stat('最近 30 天', formatTokens(sum.last30)),
        stat('最多的一天', sum.best ? formatTokens(sum.best.total) : '—', sum.best ? sum.best.day.slice(5) : ''),
    );

    renderUsageGrid(heatmapWeeks(sum.byDay, today));
    renderUsageDay(state.usageHover ?? usagePicked());
}

/** The picked day: clicked or reached with the arrow keys, else today. */
const usagePicked = () => state.usageDay ?? localDay(Date.now());

/**
 * The heatmap. The cells are built once per run of days (again when a day or week begins) and
 * otherwise updated in place, so a click is not lost to a redraw while the sync runs.
 */
function renderUsageGrid(weeks) {
    const box = $('usage-heatmap');
    const days = weeks.flatMap((w) => w.days).filter(Boolean);
    const key = `${days[0]?.day}|${days.at(-1)?.day}`;
    let grid = box.querySelector('.usage-grid');
    if (grid?.dataset.key !== key) {
        const scrollLeft = box.scrollLeft;
        const focused = document.activeElement?.closest?.('#usage-heatmap') ? document.activeElement.dataset.day : null;
        grid = el('div', 'usage-grid');
        grid.dataset.key = key;
        for (const week of weeks) {
            grid.append(el('span', 'usage-month'));
            for (const d of week.days) {
                if (!d) { grid.append(el('span', 'usage-blank')); continue; }
                const cell = el('button', 'usage-cell');
                cell.type = 'button';
                cell.dataset.day = d.day;
                grid.append(cell);
            }
        }
        box.replaceChildren(grid);
        box.scrollLeft = scrollLeft;
        if (focused) box.querySelector(`[data-day="${focused}"]`)?.focus({ preventScroll: true });
    }
    const months = grid.querySelectorAll('.usage-month');
    const cells = new Map([...grid.querySelectorAll('.usage-cell')].map((c) => [c.dataset.day, c]));
    weeks.forEach((week, i) => {
        // The first column's month is there to name the start; drop it when the next label would sit on top of it.
        const crowded = i === 0 && weeks.slice(1, 4).some((w) => w.month);
        const month = (crowded ? null : week.month) ?? '';
        if (months[i].textContent !== month) months[i].textContent = month;
        for (const d of week.days) {
            const cell = d && cells.get(d.day);
            if (!cell) continue;
            const level = String(d.level);
            const label = `${usageDayName(d.day)} · ${formatTokens(d.total)}`;
            if (cell.dataset.level !== level) cell.dataset.level = level;
            if (cell.title !== label) { cell.title = label; cell.setAttribute('aria-label', label); }
        }
    });
    markUsagePicked();
    if (state.usageStick) { box.scrollLeft = box.scrollWidth; state.usageStick = false; } // the newest week in view
}

/** Ring the picked day; it is the heatmap's one Tab stop (the arrow keys move from there). */
function markUsagePicked() {
    const cells = $('usage-heatmap').querySelectorAll('.usage-cell');
    const picked = usagePicked();
    const stop = [...cells].find((c) => c.dataset.day === picked) ?? cells[cells.length - 1];
    for (const cell of cells) {
        cell.classList.toggle('selected', cell.dataset.day === picked);
        const tab = cell === stop ? 0 : -1;
        if (cell.tabIndex !== tab) cell.tabIndex = tab;
    }
}

/** 用量 › one day: the total, its four parts and each agent's share. Rewritten only when it changes (aria-live). */
function renderUsageDay(day) {
    const d = state.usageSummary?.byDay.get(day);
    const lines = [usageDayName(day), d?.total ? formatTokens(d.total) : '没有用量'];
    if (d?.total) {
        const [input, output, cacheWrite, cacheRead] = d.parts;
        lines.push(`读缓存 ${formatTokens(cacheRead)} · 写缓存 ${formatTokens(cacheWrite)} · 输入 ${formatTokens(input)} · 输出 ${formatTokens(output)}`);
        const agents = Object.entries(d.agents).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
        lines.push(agents.map(([a, n]) => `${AGENT_NAMES[a] ?? a} ${formatTokens(n)}`).join(' · '));
    }
    const box = $('usage-day');
    const text = lines.join('\n');
    if (box.dataset.text === text) return;
    box.dataset.text = text;
    const head = el('div', 'head');
    head.append(el('span', 'date', lines[0]), el('span', 'total', lines[1]));
    box.replaceChildren(head);
    if (lines[2]) box.append(el('div', 'parts', lines[2]));
    if (lines[3]) box.append(el('div', 'agents', lines[3]));
}

/** "2026-11-03" moved by n days. */
function shiftDay(day, n) {
    const [y, m, d] = day.split('-').map(Number);
    return localDay(new Date(y, m - 1, d + n).getTime());
}

/**
 * Pointing at a day or focusing it shows it; clicking (or Enter) picks it, and leaving the map goes
 * back to the picked one. ←/→ move a week, ↑/↓ a day, picking where they land.
 */
function bindUsageHeatmap() {
    const box = $('usage-heatmap');
    const dayOf = (e) => e.target.closest?.('.usage-cell[data-day]')?.dataset.day;
    const show = (day) => { state.usageHover = day; renderUsageDay(day); };
    const pick = (day) => {
        state.usageDay = day;
        markUsagePicked();
        renderUsageDay(day);
    };
    box.addEventListener('mouseover', (e) => { const day = dayOf(e); if (day) show(day); });
    box.addEventListener('focusin', (e) => { const day = dayOf(e); if (day) show(day); });
    box.addEventListener('mouseleave', () => {
        state.usageHover = null;
        renderUsageDay(usagePicked());
    });
    box.addEventListener('click', (e) => { const day = dayOf(e); if (day) pick(day); });
    const STEPS = { ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1 };
    box.addEventListener('keydown', (e) => {
        const day = dayOf(e);
        if (!day || !(e.key in STEPS) || e.altKey || e.ctrlKey || e.metaKey) return;
        e.preventDefault();
        const next = shiftDay(day, STEPS[e.key]);
        const cell = box.querySelector(`.usage-cell[data-day="${next}"]`);
        if (!cell) return; // past either end
        pick(next);
        cell.focus();
        state.usageHover = next;
    });
}

// ---------- Links: the side panel (see links.js) ----------

const LINK_GROUPS = { mr: 'MR / PR', doc: '飞书文档', meego: 'Meego', bits: 'Bits', other: '其他链接' };
const FLASH_MS = 1600;
const linksKey = (s) => `happy.links.${s.id}`;

/** What an earlier visit saved: { v, from, to, complete, links }, or null. */
function readLinkCache(s) {
    try {
        const c = JSON.parse(localStorage.getItem(linksKey(s)) || 'null');
        return c?.v === 1 && Number.isFinite(c.from) && Number.isFinite(c.to) ? c : null;
    } catch {
        return null;
    }
}

function saveLinks(thread) {
    if (!thread.linkCover) return;
    try {
        localStorage.setItem(linksKey(thread.session), JSON.stringify({ v: 1, ...thread.linkCover, links: thread.links.toJSON() }));
    } catch (e) {
        console.error(e);
    }
}

/** Feed one message to the panel; `live`: it just arrived, so a new link flashes. */
function trackLinks(thread, view, seq, live = false) {
    if ((view?.kind !== 'user' && view?.kind !== 'agent') || !/https?:\/\//i.test(view.text ?? '')) return;
    const fresh = thread.links.see(view, seq);
    if (live) for (const url of fresh) thread.linksFresh.set(url, Date.now());
    if (thread.session === state.current) renderLinks();
}

/** Read the whole history once for links, in the background (see scanHistory). */
function startLinkScan(s, thread) {
    if (thread.linkScan === 'running' || thread.linkScan === 'done') return;
    if (thread.hasOlder && thread.oldestSeq === LATEST) return; // the first page never came: try on the next open
    thread.linkScan = 'running';
    const rerender = () => { if (state.current === s) renderLinks(); };
    const alive = () => state.threads.get(s.id) === thread; // gone on logout
    scanHistory({
        tracker: thread.links,
        loaded: { from: thread.oldestSeq, to: thread.afterSeq, hasOlder: thread.hasOlder },
        cache: thread.linkCover ?? thread.linkCache, // a retry joins what the last run saved
        fetchPage: async (before) => {
            const page = await api('GET', `/v3/sessions/${encodeURIComponent(s.id)}/messages?before_seq=${before}&limit=${PAGE}`);
            const decoded = await decodePage(s, page.messages.slice().reverse()); // DESC -> ASC
            return { rows: decoded.map(({ m, view }) => ({ seq: m.seq, view })), hasMore: page.hasMore };
        },
        save: (cover) => {
            if (!alive()) return;
            thread.linkCache = null; // joined: the saved range is ours now
            thread.linkCover = { ...cover, to: Math.max(cover.to, thread.linkCover?.to ?? 0, thread.afterSeq) };
            saveLinks(thread);
            rerender();
        },
        alive, // switching away does not stop it
    }).then(({ complete }) => {
        thread.linkScan = complete ? 'done' : null;
    }, (e) => {
        console.error(e);
        thread.linkScan = 'failed';
    }).finally(rerender);
}

function saveLinkNames() {
    try {
        if (Object.keys(state.linkNames).length) localStorage.setItem('happy.linkNames', writeLinkNames(state.linkNames));
        else localStorage.removeItem('happy.linkNames');
    } catch (e) {
        console.error(e);
    }
}

/** Inline-rename one link in the right-hand panel; blank restores the automatic name. */
function startLinkRename(row, item) {
    const head = row.querySelector('.link-head');
    if (!head || head.querySelector('.link-input')) return;
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'link-input';
    input.dataset.sessionId = state.current?.id || '';
    input.maxLength = 120;
    input.value = linkLabel(item, state.linkNames);
    input.placeholder = `留空恢复「${item.label}」`;
    input.setAttribute('aria-label', '修改链接名称');
    let done = false;
    const finish = (save) => {
        if (done) return;
        done = true;
        if (save) {
            state.linkNames = setLinkName(state.linkNames, item.url, input.value, item.label);
            saveLinkNames();
        }
        renderLinks();
    };
    input.addEventListener('keydown', (e) => {
        if (e.isComposing || e.keyCode === 229) return;
        if (e.key === 'Enter') { e.preventDefault(); finish(true); }
        else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); }
    });
    input.addEventListener('blur', () => finish(true));
    head.replaceChildren(input);
    input.focus();
    input.select();
}

/** The panel for the open chat: hidden while it has no links. */
function renderLinks() {
    const box = $('links');
    const s = state.current;
    // Don't tear down an active inline rename in this session while messages arrive in the background.
    if (box.contains(document.activeElement) && document.activeElement.classList.contains('link-input')
        && document.activeElement.dataset.sessionId === (s?.id || '')) return;
    const thread = s && state.threads.get(s.id);
    const groups = thread?.links ? thread.links.list() : [];
    const total = groups.reduce((n, g) => n + g.items.length, 0);
    box.hidden = total === 0;
    const toggle = $('links-toggle');
    toggle.hidden = total === 0;
    toggle.innerHTML = iconSvg('link');
    toggle.append(el('span', 'label', String(total)));
    if (!total) { box.replaceChildren(); closeLinksPopover(); return; }

    const head = el('div', 'links-head');
    const close = el('button', 'icon-btn links-close');
    close.type = 'button';
    close.setAttribute('aria-label', '收起');
    close.title = '收起';
    close.innerHTML = iconSvg('close');
    close.onclick = () => (box.classList.contains('open') ? closeLinksPopover() : setLinksHidden(true));
    const title = el('h3', null, '链接');
    title.append(el('span', 'total', String(total)));
    head.append(title, close);

    const now = Date.now();
    for (const [url, at] of thread.linksFresh) if (now - at >= FLASH_MS) thread.linksFresh.delete(url);
    const nodes = [head];
    for (const g of groups) {
        const key = `links:${g.kind}`;
        // "Other" starts folded, so its key marks it open.
        const open = g.kind === 'other' ? state.collapsed.has(key) : !state.collapsed.has(key);
        const section = el('section', `links-group${open ? '' : ' collapsed'}`);
        const gh = el('button', 'links-group-head');
        gh.type = 'button';
        gh.setAttribute('aria-expanded', String(open));
        gh.append(el('span', 'chev'), el('span', 'name', LINK_GROUPS[g.kind]), el('span', 'count', String(g.items.length)));
        gh.onclick = () => toggleLinkGroup(key);
        const list = el('ul', 'links-list');
        for (const item of g.items) list.append(linkRow(item, thread.linksFresh.get(item.url), now, thread.linkLoading === item.seq));
        section.append(gh, list);
        nodes.push(section);
    }
    if (thread.linkScan === 'running') nodes.push(el('p', 'links-status', '正在查找更早的消息…'));
    if (thread.linkScan === 'failed') {
        const line = el('p', 'links-status', '更早的消息未扫完 · ');
        const retry = el('button', null, '重试');
        retry.type = 'button';
        retry.onclick = () => { thread.linkScan = null; startLinkScan(s, thread); renderLinks(); };
        line.append(retry);
        nodes.push(line);
    }
    const top = box.scrollTop;
    box.replaceChildren(...nodes);
    box.scrollTop = top;
}

/** One link: its name opens it, the line under it goes back to where it came from. */
function linkRow(item, freshAt, now, loading) {
    const row = el('li', 'link-row');
    if (freshAt) {
        // Rebuilt rows keep flashing from where they were.
        row.classList.add('flash');
        row.style.animationDelay = `-${now - freshAt}ms`;
    }
    const head = el('div', 'link-head');
    const a = el('a', 'link-name');
    a.href = item.url;
    a.target = '_blank';
    a.rel = 'noopener';
    a.title = item.url;
    a.append(el('span', 'label', linkLabel(item, state.linkNames)), el('span', 'ext', '↗'));
    const edit = el('button', 'link-edit');
    edit.type = 'button';
    edit.title = '重命名';
    edit.setAttribute('aria-label', '重命名');
    edit.innerHTML = iconSvg('edit', 13);
    edit.onclick = (e) => { e.stopPropagation(); startLinkRename(row, item); };
    head.append(a, edit);
    const src = el('button', 'link-src');
    src.type = 'button';
    src.dataset.seq = String(item.seq);
    src.title = '跳到原文';
    src.textContent = loading ? '正在载入…'
        : [item.who === 'user' ? '你' : 'agent', item.at ? messageTime(item.at) : null, item.count > 1 ? `提到 ${item.count} 次` : null]
            .filter(Boolean).join(' · ');
    row.append(head, src);
    return row;
}

/** Bring the message a link came from into view: older pages load until it is there, its turn unfolds. */
async function revealSeq(s, thread, seq) {
    const find = () => thread.el.querySelector(`.msg[data-seq="${seq}"]`);
    let node = find();
    if (!node && thread.hasOlder) {
        thread.linkLoading = seq;
        renderLinks();
        try {
            while (!(node = find()) && thread.hasOlder && state.current === s) {
                if (thread.loadingOlder) await new Promise((r) => setTimeout(r, 100)); // a scroll is loading one already
                else await loadOlder(s, thread);
            }
        } catch (e) {
            console.error(e);
        } finally {
            thread.linkLoading = null;
            if (state.current === s) renderLinks();
        }
    }
    if (!node || state.current !== s) return;
    const turn = node.closest('.turn');
    const block = turn && turnBlocks(thread).find((b) => b.el === turn);
    if (block?.collapsed && block.body.contains(node)) {
        block.userToggled = true;
        setCollapsed(block, false);
    }
    openRunOf(node);
    node.scrollIntoView({ block: 'center', behavior: 'smooth' });
    node.classList.remove('flash');
    void node.offsetWidth; // restart the animation
    node.classList.add('flash');
}

$('links').addEventListener('click', (e) => {
    const src = e.target.closest('.link-src');
    const s = state.current;
    const thread = s && state.threads.get(s.id);
    if (src && thread) revealSeq(s, thread, Number(src.dataset.seq));
    if (src || e.target.closest('.link-name')) closeLinksPopover();
});

// Docked on the right when the main area has room (CSS decides), else a popover from the title's toggle.
const LINKS_WIDE = 1168; // the container query in index.html: 860 + (260 + 2 × 24), the column moving left
const wideMain = () => document.querySelector('main').clientWidth >= LINKS_WIDE;

/** Put the docked panel away (or back); remembered in this browser. */
function setLinksHidden(hidden) {
    document.body.classList.toggle('links-hidden', hidden);
    if (hidden) localStorage.setItem('happy.linksHidden', '1'); else localStorage.removeItem('happy.linksHidden');
}

function openLinksPopover() {
    const box = $('links');
    const t = $('links-toggle').getBoundingClientRect();
    const m = document.querySelector('main').getBoundingClientRect();
    box.classList.add('open');
    box.style.top = `${t.bottom - m.top + 6}px`;
    // Under the toggle, but never past either edge.
    box.style.right = `${Math.max(8, Math.min(m.right - t.right, m.width - box.offsetWidth - 8))}px`;
}

function closeLinksPopover() {
    const box = $('links');
    if (!box.classList.contains('open')) return;
    box.classList.remove('open');
    box.style.top = box.style.right = '';
}

$('links-toggle').onclick = () => {
    if (document.body.classList.contains('links-hidden') && wideMain()) { setLinksHidden(false); return; }
    if ($('links').classList.contains('open')) closeLinksPopover(); else openLinksPopover();
};
document.addEventListener('pointerdown', (e) => {
    if (!e.target.closest('#links, #links-toggle')) closeLinksPopover();
});
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && $('links').classList.contains('open')) closeLinksPopover();
});
new ResizeObserver(closeLinksPopover).observe(document.querySelector('main')); // the window, or the sidebar folding
document.body.classList.toggle('links-hidden', localStorage.getItem('happy.linksHidden') === '1');

/** Fold or unfold a group of links; remembered with the sidebar's folds. */
function toggleLinkGroup(key) {
    if (state.collapsed.has(key)) state.collapsed.delete(key); else state.collapsed.add(key);
    localStorage.setItem('happy.collapsed', JSON.stringify([...state.collapsed]));
    renderLinks();
}

// ---------- Resume ----------

const isDisconnected = (s) => isArchived(s) || !s.active;
const MACHINES_FRESH = 15000;

/** The account's computers, cached briefly: whether one is online decides if a session can come back. */
function refreshMachines(force = false) {
    if (!force && state.machines && Date.now() - state.machinesAt < MACHINES_FRESH) return Promise.resolve(state.machines);
    state.machinesLoading ??= loadMachines()
        .then((list) => { state.machines = list; state.machinesAt = Date.now(); return list; })
        .finally(() => { state.machinesLoading = null; });
    return state.machinesLoading;
}

const machineOf = (s) => state.machines?.find((m) => m.id === s.meta.machineId) ?? null;

/** The bar in place of the composer: 已归档 / 离线, and 恢复会话 when it can be offered. */
function renderResume() {
    const s = state.current;
    if (!s || !isDisconnected(s)) return;
    $('readonly-text').textContent = isArchived(s) ? '已归档' : '离线';
    const a = resumeAvailability(s, machineOf(s));
    const known = !!state.machines;
    const button = $('resume');
    button.hidden = !a.show;
    button.disabled = !!s.resuming || !a.ok || !known;
    setButton(button, 'resume', s.resuming ? '正在恢复…' : '恢复会话', !!s.resuming);
    $('resume-why').textContent = a.show && known && !a.ok ? a.reason : '';
    if (!known || Date.now() - state.machinesAt >= MACHINES_FRESH) {
        refreshMachines().then(() => { if (state.current === s) renderResume(); }).catch((e) => console.error(e));
    }
}

/** Bring an archived or offline session back on its computer, in the same session (history kept). */
async function resumeSession(s) {
    if (!s || s.resuming || !isDisconnected(s)) return;
    s.resuming = true;
    renderResume();
    try {
        const m = (await refreshMachines(true)).find((x) => x.id === s.meta.machineId) ?? null;
        const a = resumeAvailability(s, m);
        if (!a.ok) throw new Error(a.reason || '现在无法恢复');
        const params = { sessionId: s.id, fallback: resumeFallback(s, b64(s.dataKey)), fallbackReason: 'ok' };
        try {
            const mode = chosenModeMeta(s);
            if (typeof mode.model === 'string') params.model = mode.model;
            if (typeof mode.permissionMode === 'string') params.permissionMode = mode.permissionMode;
        } catch { /* the daemon falls back to the session's own */ }
        let r = await machineRpc(m, 'resume-happy-session', params);
        let rebuilt = null;
        if (resumeDirectoryGone(r) && worktreeOf(s.meta.path || '')) {
            // Its directory is gone, usually a worktree deleted on archiving: put it back, then try again.
            rebuilt = await bringBackWorktree(m, s.meta.path);
            r = await machineRpc(m, 'resume-happy-session', params);
        }
        const failed = resumeFailure(r);
        if (failed) throw new Error(failed);
        if (!(await waitUntilBack(s))) throw new Error('电脑已经在恢复，但会话还没有连上，稍后再看看');
        notice(rebuilt ? `已重建 worktree「${rebuilt.branch}」并恢复会话` + (rebuilt.branchCreated ? '（原分支已经删了，从主分支新建）' : '') : '');
    } catch (e) {
        notice(`恢复失败：${e.message}`);
    } finally {
        s.resuming = false;
        renderList();
        if (s === state.current) renderHead();
    }
}

/**
 * A session's directory is gone: when it was a `.dev/worktree/*` checkout, make
 * it again at the same path on its computer (see worktree.js restoreWorktree).
 * Resolves to { path, branch, branchCreated }; throws for any other directory.
 */
async function bringBackWorktree(m, path) {
    if (!worktreeOf(path || '')) throw new Error(`会话所在的目录已经不在了：${shortHome(path || '', m.meta.homeDir)}`);
    const name = worktreeOf(path).split('/').pop();
    notice(`worktree「${name}」已经删了，正在重建…`);
    try {
        return await restoreWorktree(path, (command, cwd) => machineBash(m, command, cwd), { windows: m.meta.platform === 'win32' });
    } catch (e) {
        throw new Error(`worktree「${name}」已经删了，重建失败：${e.message}`);
    }
}

// ---------- Fork ----------

/** A new session starting from a copy of this one's conversation, on the same computer and directory; then open it. */
async function forkSession(s) {
    if (!s || s.forking) return;
    s.forking = true;
    try {
        const m = (await refreshMachines(true)).find((x) => x.id === s.meta.machineId) ?? null;
        const a = forkAvailability(s, m);
        if (!a.ok) throw new Error(a.reason || '现在无法 fork');
        notice('正在 fork…');
        const copy = forkCopyRequest(s);
        const c = await machineRpc(m, copy.method, copy.params).catch((e) => {
            throw new Error(/daemon 没有响应/.test(e.message) ? '这台电脑上的 happy 版本太旧（不支持 fork），或者 daemon 没有响应' : e.message);
        });
        // A daemon handler that throws answers { error } (happy-cli RpcHandlerManager), e.g. no JSONL on that computer.
        if (typeof c?.error === 'string') throw new Error(/session file not found/i.test(c.error) ? '这台电脑上找不到这个会话的对话记录' : c.error);
        const newId = c?.[copy.resultKey];
        if (c?.type !== 'success' || !newId) throw new Error(c?.errorMessage || '复制对话失败');
        const params = forkSpawnParams(s, newId);
        let r = await machineRpc(m, 'spawn-happy-session', params);
        if (r?.type === 'requestToApproveDirectoryCreation') {
            // An archived session's worktree may be gone: the fork runs where it ran, so put it back.
            await bringBackWorktree(m, s.meta.path);
            r = await machineRpc(m, 'spawn-happy-session', params);
        }
        if (r?.type === 'requestToApproveDirectoryCreation') throw new Error('会话所在的目录已经不在了');
        if (r?.type === 'error' || typeof r?.error === 'string') throw new Error(r.errorMessage || r.message || r.error || '启动失败');
        if (r?.type !== 'success' || !r.sessionId) throw new Error('电脑返回了无法识别的结果');
        const forked = await waitForSession(r.sessionId);
        notice(forked ? '' : 'fork 出来的会话已经启动，稍后会出现在列表里。');
        if (forked && !coveredByPage()) openSession(forked);
    } catch (e) {
        notice(`fork 失败：${/webhook timeout/i.test(e.message) ? '电脑上的 happy 15 秒内没有启动好，再试一次' : e.message}`);
    } finally {
        s.forking = false;
    }
}

/** Waits for the reattached CLI to report in (it marks the session running again). */
async function waitUntilBack(s) {
    for (let i = 0; i < 30; i++) {
        if (s.active && !isArchived(s)) return true;
        await new Promise((r) => setTimeout(r, 1000));
        await syncSessions().catch((e) => console.error(e));
    }
    return s.active && !isArchived(s);
}

// ---------- Messages ----------

const PAGE = 100;
const LATEST = 2147483647; // seq is a Postgres int; before_seq=LATEST means "newest first"

async function openSession(s) {
    const previous = state.current;
    if (previous && previous !== s) {
        const old = state.threads.get(previous.id);
        if (old) old.scrollTop = $('scroll').scrollTop;
    }
    if (previous && previous !== s) {
        const text = $('input').value;
        if (text) state.drafts.set(previous.id, text); else state.drafts.delete(previous.id);
    }
    state.current = s;
    closeLinksPopover();
    document.body.classList.remove('in-settings', 'in-usage');
    document.body.classList.add('in-chat');
    markSelected();
    if (previous !== s) {
        $('input').value = state.drafts.get(s.id) ?? '';
        autosize();
        renderSlash();
        renderActions();
    }
    renderHead();
    renderModelPicker();
    refreshCodexModels(s);
    renderAsk();
    renderTray();
    hideSlash();
    clearInterval(state.messageTimer);

    let thread = state.threads.get(s.id);
    if (!thread) {
        thread = {
            el: el('div', 'thread'),
            session: s,
            turns: new Map(),   // turn id -> its blocks (see createTurn): one, or more when the person wrote mid-turn
            breaks: [],         // seqs of what the person sent, sorted (see turns.js)
            newest: null,       // the latest turn: the only one that can still be running
            afterSeq: 0,        // newest seq received: forward sync starts here
            oldestSeq: LATEST,  // oldest seq loaded: scrolling up pages back from here
            hasOlder: true,
            loadingOlder: false,
            lastSeq: 0,         // newest seq rendered: later messages simply append
            seen: new Set(),
            placeholder: null,
            scrollTop: null,
        };
        const linkCache = readLinkCache(s);
        thread.links = linkTracker(linkCache);
        thread.linkCache = linkCache && { from: linkCache.from, to: linkCache.to, complete: !!linkCache.complete };
        thread.linkCover = null;    // what the saved links cover, once the scan has joined the cache
        thread.linkScan = null;     // running | done | failed
        thread.linksFresh = new Map(); // url -> when it arrived live: flashes in the panel
        state.threads.set(s.id, thread);
        // Only the newest page is fetched before showing; older ones load on
        // scroll. A slow load still gets a placeholder; a fast one never blinks.
        const slow = setTimeout(() => {
            if (state.current === s) $('messages').replaceChildren(waitingNode('placeholder', '正在载入…'));
        }, 300);
        try {
            await loadOlder(s, thread);
        } catch (e) {
            console.error(e);
        }
        clearTimeout(slow);
        if (state.current !== s) return;
        if (thread.el.childElementCount === 0) {
            thread.placeholder = el('p', 'placeholder', '这个会话还没有消息。');
            thread.el.append(thread.placeholder);
        }
    }
    showThread(s, thread);
    markRead(s);
    startLinkScan(s, thread);
    wantLines(s, true);
    pollMessages(s); // whatever arrived after the newest page, or while cached
    // Socket pushes new messages; polling only covers a dropped connection.
    state.messageTimer = setInterval(() => { if (!socket?.connected) pollMessages(state.current); }, 3000);
}

function showThread(s, thread) {
    $('messages').replaceChildren(thread.el);
    const box = $('scroll');
    box.scrollTop = thread.scrollTop ?? box.scrollHeight;
    renderThinking();
    renderLinks();
    fillViewport(s, thread);
}

/** A page of mostly hidden records can leave nothing to scroll; keep paging back until there is. */
async function fillViewport(s, thread) {
    const box = $('scroll');
    for (let i = 0; i < 5 && thread.hasOlder && state.current === s && box.scrollHeight <= box.clientHeight + 300; i++) {
        await loadOlder(s, thread).catch((e) => console.error(e));
    }
}

/** Decrypt a page in parallel; views come back in the page's order. */
async function decodePage(s, messages) {
    const rows = await Promise.all(messages.map(async (m) => {
        const raw = await decryptMessage(s, m);
        return { m, raw, view: decoded(raw, m) };
    }));
    // A page replays turns that started and ended long ago: only a session that was working
    // before the page and is not after it has just finished (opening an idle chat is not news).
    const was = isThinking(s);
    for (const { m, raw } of rows) trackActivity(s, raw, m.seq, m.createdAt, false);
    if (was && !isThinking(s)) celebrateDone(s);
    return rows;
}

/** A record as shown, with when it was sent and the context usage it reports. */
function decoded(raw, m) {
    const view = withSentAt(toView(raw), m);
    const context = view && contextUsage(raw);
    return context ? { ...view, context } : view;
}

/** The server's record time rides along: when a person's message was sent. */
function withSentAt(view, m) {
    return view && m.createdAt ? { ...view, at: m.createdAt } : view;
}

/** One page further back in history, prepended without moving what is on screen. */
async function loadOlder(s, thread) {
    if (!thread.hasOlder || thread.loadingOlder) return;
    thread.loadingOlder = true;
    try {
        const page = await api('GET', `/v3/sessions/${encodeURIComponent(s.id)}/messages?before_seq=${thread.oldestSeq}&limit=${PAGE}`);
        const rows = page.messages.slice().reverse(); // DESC -> ASC
        thread.hasOlder = page.hasMore;
        if (rows.length === 0) return;
        thread.oldestSeq = Math.min(thread.oldestSeq, rows[0].seq);
        thread.afterSeq = Math.max(thread.afterSeq, rows[rows.length - 1].seq);
        const decoded = await decodePage(s, rows.filter((r) => !thread.seen.has(r.id)));
        const box = $('scroll');
        const shown = thread.el.isConnected;
        const before = box.scrollHeight; // older parts of an on-screen turn grow it too
        const fragment = document.createDocumentFragment();
        noteBreaks(thread, decoded); // the whole page first: a turn's steps are placed around them
        for (const { m, view } of decoded) {
            thread.seen.add(m.id);
            trackBackground(thread, view, m.seq);
            trackContext(thread, view, m.seq);
            trackLinks(thread, view, m.seq);
            const node = placeView(thread, view, m.seq);
            thread.lastSeq = Math.max(thread.lastSeq, m.seq);
            if (node) fragment.append(node);
        }
        if (fragment.childElementCount) {
            thread.placeholder?.remove();
            thread.placeholder = null;
            thread.el.prepend(fragment);
        }
        if (shown) box.scrollTop += box.scrollHeight - before;
    } finally {
        thread.loadingOlder = false;
    }
}

async function pollMessages(s = state.current) {
    const thread = s && state.threads.get(s.id);
    if (!thread) return;
    try {
        let more = true;
        while (more) {
            const page = await api('GET', `/v3/sessions/${encodeURIComponent(s.id)}/messages?after_seq=${thread.afterSeq}&limit=200`);
            for (const m of page.messages) thread.afterSeq = Math.max(thread.afterSeq, m.seq);
            const fresh = page.messages.filter((m) => !thread.seen.has(m.id));
            fresh.forEach((m) => thread.seen.add(m.id));
            const decoded = await decodePage(s, fresh);
            noteBreaks(thread, decoded);
            for (const { m, view } of decoded) renderMessage(thread, view, m.seq);
            more = page.hasMore;
        }
    } catch (e) {
        console.error(e);
    }
}

/** Catch up known running sessions so a missed turn-end cannot leave their rows spinning. */
async function syncActivity(s) {
    if (!isOnline(s)) return;
    const thread = state.threads.get(s.id);
    // thread.afterSeq is only the largest received seq: a later push can leap
    // over a missing turn-end. This cursor instead covers the activity catch-up.
    let afterSeq = Math.max(s.turnActivity.seq, s.activitySyncedSeq ?? 0);
    if (s.seq <= afterSeq) return;
    try {
        let more = true;
        while (more) {
            const page = await api('GET', `/v3/sessions/${encodeURIComponent(s.id)}/messages?after_seq=${afterSeq}&limit=200`);
            if (!page.messages.length) break;
            const rows = await decodePage(s, page.messages);
            if (thread) for (const { m, raw } of rows) await acceptMessage(s, m, raw);
            for (const m of page.messages) afterSeq = Math.max(afterSeq, m.seq);
            s.activitySyncedSeq = afterSeq;
            more = page.hasMore;
        }
    } catch (e) {
        console.error(e);
    }
}

/** One pushed message. Renders it once, in seq order. */
async function acceptMessage(s, m, raw) {
    const thread = state.threads.get(s.id);
    if (!thread) return; // never opened: it loads when it is
    thread.afterSeq = Math.max(thread.afterSeq, m.seq);
    if (thread.seen.has(m.id)) return;
    thread.seen.add(m.id);
    renderMessage(thread, decoded(raw, m), m.seq);
}

const EVENT_TEXT = {
    'Context was reset': '上下文已清空',
    'Compaction started': '正在压缩对话历史',
    'Compaction completed': '对话历史已压缩',
    'Aborted by user': '已中止',
    'Process exited unexpectedly': '进程意外退出',
};

/** Plaintext record -> { kind: 'user'|'agent'|'tool'|'meta'|'ack', text } or null to hide. */
function toView(raw) {
    if (!raw) return { kind: 'meta', text: '这条消息无法解密。' };
    const content = raw.content ?? {};
    if (raw.role === 'user' && content.type === 'text') return userView(content.text);

    if (raw.role === 'session') {
        const env = content.type === 'session' ? content.data : content;
        const ev = env?.ev ?? {};
        // `subagent`: a child agent's step (see subagents.js), shown under its launch, not in the turn.
        const at = { turn: env?.role === 'agent' ? env.turn ?? null : null, time: env?.time ?? 0, subagent: env?.subagent ?? null };
        switch (ev.t) {
            case 'text':
                if (env.role === 'user') return userView(ev.text);
                return { kind: ev.thinking ? 'thinking' : 'agent', text: ev.text, ...at };
            case 'service': return { kind: 'meta', text: ev.text, ...at };
            case 'tool-call-start': return { kind: 'tool', call: ev.call, name: ev.name, title: ev.title, args: ev.args, text: ev.title || ev.name, ...at };
            case 'tool-call-end': return at.turn ? { kind: 'tool-end', call: ev.call, ...at } : null;
            case 'turn-start': return at.turn ? { kind: 'turn-start', ...at } : null;
            case 'turn-end': return at.turn ? { kind: 'turn-end', status: ev.status, ...at } : null;
            case 'start': return at.subagent ? { kind: 'subagent-start', title: ev.title ?? null, ...at } : null;
            case 'stop': return at.subagent ? { kind: 'subagent-stop', ...at } : null;
            case 'file':
                if (ev.image || String(ev.mimeType ?? '').startsWith('image/')) {
                    return { kind: 'image', mine: env.role === 'user', ref: ev.ref, name: ev.name, mimeType: ev.mimeType, image: ev.image };
                }
                return { kind: 'tool', text: `附件 ${ev.name}` };
            default: return null; // turn-start/end, tool-call-end, start/stop, receipts
        }
    }

    // CLI status events: { role: agent, content: { type: event, data: { type: message, message } } }.
    // /clear only ever answers with "Context was reset", so this is its sole sign of life.
    if (raw.role === 'agent' && content.type === 'event') {
        const ev = content.data ?? {};
        if (ev.type !== 'message' || !ev.message || ev.message === 'Turn started') return { kind: 'ack' };
        return { kind: 'meta', text: EVENT_TEXT[ev.message] ?? ev.message, ack: true };
    }

    // Legacy Claude output: { role: agent, content: { type: output, data: { type: assistant, message } } }
    if (raw.role === 'agent' && content.type === 'output' && content.data?.type === 'assistant') {
        const blocks = content.data.message?.content ?? [];
        const text = blocks.filter((b) => b.type === 'text').map((b) => b.text).join('\n');
        if (text) return { kind: 'agent', text };
        const tool = blocks.find((b) => b.type === 'tool_use');
        return tool ? { kind: 'tool', text: tool.name } : null;
    }
    return null;
}

const renderable = (view) => !!view && (view.kind === 'image' ? !!view.ref : !!view.text?.trim());

/**
 * A person's message, with the SDK's slash-command records read (see localCommand.js).
 * `stops`: the background tasks its <task-notification>s report as finished.
 */
function userView(text) {
    const view = parseUserText(text);
    const stops = backgroundStops(text);
    if (!stops.length) return view;
    return view ? { ...view, stops } : { kind: 'stops', stops };
}

function parseUserText(text) {
    const c = parseLocalCommand(text);
    switch (c.kind) {
        case 'hidden':
        case 'caveat': return null;
        case 'output': return c.text ? { kind: 'output', text: c.text } : null;
        case 'command': return { kind: 'user', text: commandText(c), command: c };
        default: return { kind: 'user', text: c.text };
    }
}

/** Keeps `thread.background` in step with what the agent left running (see background.js). */
function trackBackground(thread, view, seq) {
    thread.background ??= backgroundTracker({ dismissed: new Map(state.bgDismissed[thread.session.id] ?? []) });
    thread.background.see(view, seq);
}

/** Clear background tasks by hand (their end never reached us); remembered in this browser. */
function dismissBackground(thread, ids) {
    for (const id of ids) thread.background.dismiss(id);
    const kept = {};
    for (const [sid, list] of Object.entries(state.bgDismissed)) if (state.sessions.has(sid)) kept[sid] = list;
    kept[thread.session.id] = [...thread.background.dismissed()];
    state.bgDismissed = kept;
    localStorage.setItem('happy.bgDismissed', JSON.stringify(kept));
    renderThinking();
    renderList();
}

/** The newest context usage a reply reported (see context.js); older pages never replace it. */
function trackContext(thread, view, seq) {
    if (!view?.context || seq <= (thread.context?.seq ?? -Infinity)) return;
    thread.context = { ...view.context, seq };
    if (thread.session === state.current) renderContext();
}

function messageNode(view, s) {
    if (view.kind === 'output') return el('pre', 'msg output', view.text);
    if (view.kind === 'image') {
        const node = el('figure', `msg image${view.mine ? ' mine' : ''}`);
        if (view.mine && view.at) node.dataset.time = messageTime(view.at);
        const link = el('a');
        link.target = '_blank';
        link.rel = 'noopener';
        const img = el('img');
        img.alt = view.name || '图片';
        // Reserve the space up front so the chat does not jump when it loads.
        if (view.image?.width && view.image?.height) {
            img.style.aspectRatio = `${view.image.width} / ${view.image.height}`;
            img.style.width = `min(320px, ${view.image.width}px)`; // never upscale a small picture
        }
        link.append(img);
        node.append(link);
        imageUrl(api, s, view.ref, view.mimeType).then((url) => {
            if (url) { img.src = url; link.href = url; } else { node.classList.add('failed'); node.title = '图片加载失败'; }
        });
        return node;
    }
    if (view.kind === 'thinking') return thoughtNode(view);
    if (view.kind === 'agent') {
        const node = el('div', `msg ${view.kind} md markdown-body`);
        const { text, options } = splitOptions(view.text);
        node.innerHTML = renderMarkdown(text);
        if (options.length) {
            // Pressing a choice sends it as the next message (Happy's `<options>`).
            const list = el('div', 'md-options');
            for (const choice of options) {
                const button = el('button', 'md-option', choice);
                button.type = 'button';
                button.dataset.option = choice;
                list.append(button);
            }
            node.append(list);
        }
        addCopyButtons(node, view.text);
        return node;
    }
    if (view.kind === 'tool') {
        const node = el('div', 'msg tool');
        node.innerHTML = renderInlineMarkdown(view.text);
        return node;
    }
    if (view.kind === 'user' && isLongText(view.text)) return longUserNode(view);
    const node = el('div', `msg ${view.kind}`, view.text);
    if (view.kind === 'user' && view.at) node.dataset.time = messageTime(view.at);
    return node;
}

/**
 * A thought as one quiet line, "思考了 12秒" (set by groupRuns), opening to
 * what it thought. After Orca's NativeChatReasoningRow.
 */
function thoughtNode(view) {
    const node = el('div', 'msg thinking');
    if (view.time) node.dataset.time = String(view.time);
    const head = el('button', 'thought-head');
    head.type = 'button';
    head.setAttribute('aria-expanded', 'false');
    head.innerHTML = iconSvg('thought');
    head.append(el('span', 'thought-label', thoughtLabel(null, formatDuration)), el('span', 'chev'));
    const body = el('div', 'thought-body md markdown-body');
    body.innerHTML = renderMarkdown(view.text);
    addCopyButtons(body, null);
    head.onclick = () => head.setAttribute('aria-expanded', String(node.classList.toggle('open')));
    node.append(head, body);
    return node;
}

/** A long message folds to a few lines, with 展开 / 收起 under it (Orca's user bubble). */
function longUserNode(view) {
    const node = el('div', 'msg user long');
    if (view.at) node.dataset.time = messageTime(view.at);
    const text = el('div', 'user-text', view.text);
    const toggle = el('button', 'fold-toggle', '展开');
    toggle.type = 'button';
    toggle.setAttribute('aria-expanded', 'false');
    toggle.onclick = () => {
        const open = node.classList.toggle('open');
        toggle.textContent = open ? '收起' : '展开';
        toggle.setAttribute('aria-expanded', String(open));
    };
    node.append(text, toggle);
    return node;
}

function renderMessage(thread, view, seq) {
    const shown = thread.el.isConnected;
    const box = $('scroll');
    const stick = shown && box.scrollTop + box.clientHeight >= box.scrollHeight - 80;
    if (view?.kind === 'ack' || view?.ack) thread.awaiting = null; // the agent answered outside a turn
    trackBackground(thread, view, seq);
    trackContext(thread, view, seq);
    trackLinks(thread, view, seq, true);
    noteBreaks(thread, [{ m: { seq }, view }]);
    const node = placeView(thread, view, seq);
    if (node) {
        thread.placeholder?.remove();
        thread.placeholder = null;
        const thinking = state.thinkingNode?.parentElement === thread.el ? state.thinkingNode : null;
        if (seq > thread.lastSeq) {
            thread.el.insertBefore(node, thinking); // the usual case: newest goes last
        } else {
            // Rare: a push overtook an older message still decrypting.
            let later = null;
            for (const n of thread.el.children) {
                if (Number(n.dataset.seq) > seq) { later = n; break; }
            }
            thread.el.insertBefore(node, later ?? thinking);
        }
    }
    thread.lastSeq = Math.max(thread.lastSeq, seq);
    if (thread.linkCover) {
        // Pushes and polls continue the loaded range, so what is saved grows with them.
        thread.linkCover.to = Math.max(thread.linkCover.to, thread.afterSeq);
        saveLinks(thread);
    }
    if (thread.session === state.current) { renderThinking(); markRead(thread.session); }
    if (stick) box.scrollTop = box.scrollHeight;
    if (!shown) thread.scrollTop = null; // reopen at the newest message
}

// ---------- Turns: a turn's steps fold under "已工作 7分2秒" ----------

const TURN_KINDS = new Set(['agent', 'thinking', 'tool', 'tool-end', 'turn-start', 'turn-end', 'meta']);
const SILENT_KINDS = new Set(['tool-end', 'turn-end']); // they close something an earlier step opened

/** Every turn block of a thread. */
const turnBlocks = (thread) => [...thread.turns.values()].flat();

/**
 * Note what the person sent among a page of decoded messages (`{ m, view }`),
 * before its turn steps are placed. A block still running that they wrote
 * after is over: the agent's next steps open a new one below their message.
 */
function noteBreaks(thread, decoded) {
    let added = false;
    for (const { m, view } of decoded) if (isBreak(view) && addBreak(thread.breaks, m.seq)) added = true;
    if (added && thread.newest?.el.classList.contains('running')) refreshTurn(thread, thread.newest);
}

/**
 * Put one decoded message into a thread. Agent messages of a turn go into
 * that turn's block; everything else is a node of its own. Returns the
 * top-level node the caller must insert (a new message or a new turn block),
 * or null when nothing new appears at the top level.
 */
function placeView(thread, view, seq) {
    if (view?.subagent) return placeSubagentStep(thread, view, seq);
    if (view?.turn && TURN_KINDS.has(view.kind)) {
        // One block per turn, unless the person wrote while it ran: then what
        // came after their message is a block of its own, after it.
        const segments = thread.turns.get(view.turn) ?? [];
        const shows = !SILENT_KINDS.has(view.kind) && (view.kind === 'tool' || view.kind === 'turn-start' || renderable(view));
        const i = segmentFor(segments, thread.breaks, seq, shows);
        const block = i < 0 ? createTurn(thread, view.turn, seq) : segments[i];
        addToTurn(thread, block, view, seq, shows);
        return i < 0 ? block.el : null;
    }
    if (view?.command) {
        // The SDK records a run command again after its output; the person's
        // own "/name" is already on screen, so its record is not shown twice.
        const key = commandText(view.command);
        thread.commandEchoes ??= [];
        if (view.command.raw) {
            thread.commandEchoes.push(key);
            if (thread.commandEchoes.length > 10) thread.commandEchoes.shift();
        } else {
            const i = thread.commandEchoes.indexOf(key);
            if (i >= 0) { thread.commandEchoes.splice(i, 1); return null; }
        }
    }
    if (!renderable(view)) return null;
    if (view.kind === 'user') (thread.prompts ??= new Map()).set(seq, view.text); // for ↑ in the composer
    const node = messageNode(view, thread.session);
    node.dataset.seq = String(seq);
    return node;
}

function insertBySeq(container, node, seq) {
    const last = container.lastElementChild;
    if (!last || Number(last.dataset.seq) < seq) { container.append(node); return; }
    for (const n of container.children) {
        if (Number(n.dataset.seq) > seq) { container.insertBefore(node, n); return; }
    }
    container.append(node);
}

function createTurn(thread, turn, seq) {
    const segments = thread.turns.get(turn) ?? [];
    const sibling = segments[0];
    const block = {
        turn, seq, maxSeq: seq,
        start: null, end: null, first: null, last: 0, lastAt: 0, // times (ms); lastAt: the server's, a fallback
        ended: false, collapsed: false, userToggled: false,
        // Shared by the turn's blocks: a tool can end in the block after the one it started in.
        tools: sibling?.tools ?? new Map(), endedCalls: sibling?.endedCalls ?? new Set(), endTimes: sibling?.endTimes ?? new Map(),
        status: null, // how it ended: completed / failed / cancelled
    };
    block.el = el('section', 'turn');
    block.el.dataset.seq = String(seq);
    block.head = el('button', 'turn-head');
    block.head.type = 'button';
    block.label = el('span', 'turn-label');
    block.head.append(el('span', 'spin'), block.label, el('span', 'chev'));
    block.head.onclick = () => { block.userToggled = true; setCollapsed(block, !block.collapsed); };
    block.body = el('div', 'turn-body');
    block.final = el('div', 'turn-final');
    block.el.append(block.head, block.body, block.final);
    segments.push(block);
    thread.turns.set(turn, segments);
    return block;
}

/** `shows`: the step adds something to look at, so the block spans it (see segmentFor). */
function addToTurn(thread, block, view, seq, shows = true) {
    if (shows) {
        block.seq = Math.min(block.seq, seq);
        block.maxSeq = Math.max(block.maxSeq, seq);
        block.el.dataset.seq = String(block.seq);
    }
    const previous = thread.newest;
    if (!thread.newest || block.maxSeq >= thread.newest.maxSeq) thread.newest = block;
    if (view.at) block.lastAt = Math.max(block.lastAt, view.at);
    if (view.time) {
        block.first = Math.min(block.first ?? view.time, view.time);
        block.last = Math.max(block.last, view.time);
    }
    thread.awaiting = null; // the agent has picked the message up
    switch (view.kind) {
        case 'turn-start': block.start = view.time; break;
        case 'turn-end': {
            block.ended = true;
            block.end = view.time;
            block.status = view.status ?? null;
            break;
        }
        case 'tool-end': {
            block.endedCalls.add(view.call);
            if (view.time) block.endTimes.set(view.call, view.time);
            const row = block.tools.get(view.call);
            if (row) finishTool(row, view.time);
            break;
        }
        case 'tool': {
            const row = toolRow(view, thread.session);
            row.dataset.seq = String(seq);
            row.dataset.time = String(view.time || Date.now());
            if (block.endedCalls.has(view.call)) finishTool(row, block.endTimes.get(view.call));
            block.tools.set(view.call, row);
            insertBySeq(block.body, row, seq);
            const children = launchedSubagents(view);
            if (children.length) bindSubagent(thread, children, { row, block, view });
            break;
        }
        default: {
            if (!renderable(view)) break;
            const node = messageNode(view, thread.session);
            node.dataset.seq = String(seq);
            if (view.time) node.dataset.time = String(view.time);
            insertBySeq(block.body, node, seq);
        }
    }
    // A newer turn means the previous one is over, even if its end never came.
    if (previous && previous !== thread.newest && previous.el.classList.contains('running')) refreshTurn(thread, previous);
    refreshTurn(thread, block);
}

function isRunning(thread, block) {
    return !block.ended && block === thread.newest && isThinking(thread.session) && !isCut(block, thread.breaks);
}

function setCollapsed(block, collapsed) {
    block.collapsed = collapsed;
    block.el.classList.toggle('collapsed', collapsed);
    block.head.setAttribute('aria-expanded', String(!collapsed));
}

function refreshTurn(thread, block) {
    // The last answer of a finished turn stays outside the fold.
    const running = isRunning(thread, block);
    const kept = block.final.firstElementChild;
    const items = runItems(block.body);
    if (kept) items.push(kept);
    const last = items.sort((x, y) => seqOf(x) - seqOf(y)).at(-1);
    const final = (block.ended || !running) && last?.classList.contains('agent') ? last : null;
    if (kept && kept !== final) block.body.append(kept);
    if (final && final !== kept) block.final.append(final);
    groupRuns(block.body, running, block.start ?? block.first);
    block.el.classList.toggle('running', running);
    block.el.classList.toggle('failed', block.status === 'failed');
    block.head.hidden = !running && block.body.childElementCount === 0; // a plain answer needs no fold
    if (!block.userToggled) setCollapsed(block, !running);
    tickTurn(block, running);
    // No fold to carry the finish time: the answer shows it, by its copy button.
    const answer = block.final.firstElementChild;
    let stamp = answer?.querySelector(':scope > .msg-time');
    const when = block.head.hidden ? finishedAt(block) : '';
    if (when && answer) {
        stamp ??= answer.appendChild(el('span', 'msg-time'));
        const took = workedFor(block);
        stamp.textContent = took == null ? when : `${when} · 耗时 ${formatDuration(took)}`;
    } else stamp?.remove();
}

/** When a finished turn ended, as the chat shows it ('' if unknown). */
function finishedAt(block) {
    return messageTime(block.end || block.last || block.lastAt);
}

/** How long a finished turn took (ms), or null if its start is unknown. */
function workedFor(block) {
    const start = block.start ?? block.first;
    return start == null ? null : (block.end ?? block.last ?? start) - start;
}

/** Header text and the clocks of tools still running. */
function tickTurn(block, running = block.el.classList.contains('running')) {
    const now = Date.now();
    const start = block.start ?? block.first ?? now;
    const took = formatDuration(workedFor(block) ?? 0);
    const when = finishedAt(block) ? ` · ${finishedAt(block)}` : '';
    // Orca's turn bar: "Worked for 2m 3s", "Interrupted after …", "Failed after …".
    const done = { cancelled: `工作 ${took} 后中断`, failed: `工作 ${took} 后失败` }[block.status] ?? `已工作 ${took}`;
    block.label.textContent = running ? `正在工作 ${formatDuration(now - start)}` : `${done}${when}`;
    if (!running) return;
    for (const row of block.tools.values()) {
        if (!row.classList.contains('done')) row.querySelector('.time').textContent = formatDuration(now - Number(row.dataset.time));
    }
}

function toolRow(view, s) {
    const home = s?.meta?.homeDir;
    const short = (p) => (home && p.startsWith(home) ? '~' + p.slice(home.length) : p);
    const d = describeTool(view, short);
    const row = el('div', 'tool-row');
    row.dataset.name = view.name || '';
    runCalls.set(row, { name: view.name, args: view.args });
    const line = el('button', 'tool-line');
    line.type = 'button';
    line.innerHTML = iconSvg(d.icon);
    line.append(el('span', 'spin')); // shown instead of the icon while the tool runs
    const text = el('span', 'tool-text');
    // "读取 ~/web/app.js": the verb quiet, what it acted on plain (Orca's tool line).
    if (d.verb) text.append(el('span', 'tool-verb', d.verb), ' ');
    if (d.markdown) text.insertAdjacentHTML('beforeend', renderInlineMarkdown(d.text)); else text.append(d.text);
    line.append(text, el('span', 'time'));
    line.title = d.verb ? `${d.verb} ${d.text}` : d.text;
    const detail = el('pre', 'tool-detail', d.detail || d.text);
    detail.hidden = true;
    line.onclick = () => {
        detail.hidden = !detail.hidden;
        row.classList.toggle('open', !detail.hidden);
    };
    row.append(line, detail);
    return row;
}

/** A tool line's call ended (`end`: when, if known): its spinner stops and it shows how long it took. */
function finishTool(row, end) {
    row.classList.add('done');
    if (!end) return;
    row.dataset.end = String(end);
    const took = end - Number(row.dataset.time);
    row.querySelector('.time').textContent = took >= 1000 ? formatDuration(took) : '';
}

// ---------- Work runs: back-to-back calls fold into one sentence (see runs.js) ----------

/** Each tool line's call ({ name, args }), for its run's sentence. */
const runCalls = new WeakMap();

const seqOf = (node) => (node.dataset.seq == null ? Infinity : Number(node.dataset.seq));

/** A container's steps in seq order, with the runs opened up. */
function runItems(container) {
    const items = [];
    for (const n of container.children) {
        if (n.classList.contains('tool-run')) items.push(...n.querySelector(':scope > .run-items').children);
        else items.push(n);
    }
    return items.sort((a, b) => seqOf(a) - seqOf(b));
}

function itemMember(node, live, last) {
    if (node.classList.contains('tool-row')) return runMember({ kind: 'tool', name: node.dataset.name, subagent: node.classList.contains('subagent') });
    if (node.classList.contains('thinking')) return runMember({ kind: 'thinking', live: live && last });
    return null;
}

/**
 * Lay out a turn's (or a subagent's) steps: in seq order, back-to-back calls
 * and the thoughts between them wrapped in one folded run ("已读取 3 个文件，
 * 运行 2 条命令"), and each thought labelled with how long it took (from the
 * step before it, or `start`). `live`: the steps are still coming. Runs and
 * nodes already in place are left where they are, so a spinner or an open
 * run survives the next step. After Orca's work runs (native-chat-work-run.ts).
 */
function groupRuns(container, live = false, start = null) {
    const items = runItems(container);
    let before = start;
    for (const n of items) {
        const label = n.classList.contains('thinking') ? n.querySelector('.thought-label') : null;
        const at = Number(n.dataset.time) || null;
        if (label) label.textContent = thoughtLabel(at && before ? at - before : null, formatDuration);
        const after = Number(n.dataset.end) || at;
        if (after) before = after;
    }
    const spans = runSpans(items.map((n, i) => ({ member: itemMember(n, live, i === items.length - 1) })));
    const old = [...container.querySelectorAll(':scope > .tool-run')];
    const used = new Set();
    const top = [];
    for (let i = 0, k = 0; i < items.length;) {
        const span = spans[k];
        if (!span || span[0] !== i) { top.push(items[i++]); continue; }
        const members = span.map((j) => items[j]);
        // Keep the run these steps were already in, so whether it is open carries over.
        let run = old.find((r) => !used.has(r) && members.some((m) => m.parentElement?.parentElement === r));
        run ??= runNode();
        used.add(run);
        fillRun(run, members, live && span.at(-1) === items.length - 1, live);
        top.push(run);
        i = span.at(-1) + 1;
        k++;
    }
    top.forEach((node, i) => {
        if (container.children[i] !== node) container.insertBefore(node, container.children[i] ?? null);
    });
    for (const r of old) if (!used.has(r)) r.remove();
}

function runNode() {
    const run = el('div', 'tool-run');
    const head = el('button', 'run-head');
    head.type = 'button';
    head.setAttribute('aria-expanded', 'false');
    head.append(el('span', 'run-icon'), el('span', 'spin'), el('span', 'run-text'), el('span', 'run-latest'), el('span', 'chev'));
    head.onclick = () => head.setAttribute('aria-expanded', String(run.classList.toggle('open')));
    run.append(head, el('div', 'run-items'));
    return run;
}

/**
 * Put a run's steps in it and say what it did. Folded by default, also while
 * it runs (as Orca's): the head then reads in the present tense, with the
 * newest call beside it. `trailing`: nothing came after it yet.
 */
function fillRun(run, members, trailing, live) {
    const box = run.querySelector(':scope > .run-items');
    members.forEach((m, i) => {
        if (box.children[i] !== m) box.insertBefore(m, box.children[i] ?? null);
    });
    run.dataset.seq = members[0].dataset.seq;
    const tools = members.filter((m) => m.classList.contains('tool-row'));
    const working = live && (trailing || tools.some((r) => !r.classList.contains('done')));
    run.classList.toggle('live', working);
    const calls = tools.map((r) => runCalls.get(r) ?? { name: r.dataset.name });
    const icon = runIcon(calls.map((c) => toolCategory(c.name)));
    const iconBox = run.querySelector('.run-icon');
    if (iconBox.dataset.icon !== icon) { iconBox.dataset.icon = icon; iconBox.innerHTML = iconSvg(icon); }
    const sentence = runSentence(calls, working);
    const text = run.querySelector('.run-text');
    if (text.textContent !== sentence) text.textContent = sentence;
    const latest = working ? tools.at(-1)?.querySelector('.tool-line')?.title ?? '' : '';
    const latestBox = run.querySelector('.run-latest');
    if (latestBox.textContent !== latest) latestBox.textContent = latest;
    run.querySelector('.run-head').title = working && latest ? `${sentence} · ${latest}` : sentence;
}

/** Open the run a step is folded into, if any. */
function openRunOf(node) {
    const run = node.closest('.tool-run');
    if (run && !run.classList.contains('open')) run.querySelector(':scope > .run-head').click();
}

// ---------- Subagents: one line per child, opening to its own steps ----------

/** The thread's children (see subagents.js) and the line each shows on: id -> { row, block, view }. */
function subagentsOf(thread) {
    thread.subagents ??= subagentStore();
    thread.subagentRows ??= new Map();
    return thread.subagents;
}

/**
 * Keep a child's step out of the turn. A child no launch line names (the old
 * `Task` tool, whose call the CLI hides) gets a line made up for it once it
 * does something; returns the node to insert if that line opens a new block.
 */
function placeSubagentStep(thread, view, seq) {
    const store = subagentsOf(thread);
    const id = store.see(view, seq);
    refreshSubagent(thread, id);
    if (thread.subagentRows.has(id) || !view.turn || !store.worked(id)) return null;
    const { title, first } = store.summary(id);
    const stand = {
        kind: 'tool', call: `subagent:${id}`, name: 'Task', title, subagent: null, stand: true,
        args: { description: title ?? '子 agent', sessionSubagent: id }, turn: view.turn, time: first ?? view.time,
    };
    return placeView(thread, stand, seq);
}

/** Make a launch's tool line the child's: it counts the child's steps and opens them. */
function bindSubagent(thread, ids, bound) {
    subagentsOf(thread);
    for (const id of ids) {
        const old = thread.subagentRows.get(id);
        if (old?.view.stand && !bound.view.stand) {
            // Its real launch came in with an older page: the made-up line goes.
            old.row.remove();
            old.block.tools.delete(old.view.call);
        } else if (old) continue;
        thread.subagentRows.set(id, bound);
    }
    const { row } = bound;
    row.classList.add('subagent');
    row.querySelector('.tool-detail')?.remove(); // its prompt shows in the panel
    const line = row.querySelector('.tool-line');
    line.insertBefore(el('span', 'sub-count'), line.querySelector('.time'));
    line.append(el('span', 'sub-chev'));
    line.title = '查看子 agent 的进度';
    line.onclick = () => openSubagent(thread, ids[0]);
    refreshSubagent(thread, ids[0]);
}

/** A child's line and, when it is open, its panel follow what it has done. */
function refreshSubagent(thread, id) {
    const store = subagentsOf(thread);
    const bound = thread.subagentRows.get(id);
    if (bound) {
        const summary = store.summary(id);
        bound.row.querySelector('.sub-count').textContent = stepsText(summary.tools);
        if (bound.view.stand && summary.stopped && !bound.row.classList.contains('done')) {
            bound.block.endedCalls.add(bound.view.call);
            bound.row.classList.add('done');
        }
    }
    if (bound) bound.row.classList.toggle('sub-running', subagentRunning(thread, id));
    const panel = state.subagentPanel;
    if (panel?.thread === thread && panel.id === id) renderSubagentPanel();
}

/** The child a launch call started, or null. */
function subagentLaunchedBy(thread, call) {
    for (const [id, bound] of thread.subagentRows ?? []) if (bound.view.call === call) return id;
    return null;
}

/** Spin a child's line while it works, also after its call ended (run in the background). */
function markSubagentRows(thread) {
    for (const [id, bound] of thread?.subagentRows ?? []) bound.row.classList.toggle('sub-running', subagentRunning(thread, id));
}

/** Whether a child is still at work, as far as can be told. */
function subagentRunning(thread, id) {
    if (!isOnline(thread.session)) return false;
    const bound = thread.subagentRows.get(id);
    // Run in the background: its launch ends at once, and the CLI reports it stopped with it.
    if (bound && thread.background?.tasks().some((t) => t.id === bound.view.call)) return true;
    if (subagentsOf(thread).summary(id).stopped || !bound) return false;
    // The person writing mid-turn opens a new block of the same turn; the child still runs.
    return !bound.row.classList.contains('done') && !bound.block.ended && thread.newest?.turn === bound.block.turn;
}

function openSubagent(thread, id) {
    const dialog = $('subagent');
    const body = $('subagent-body');
    body.replaceChildren();
    const steps = el('div', 'sub-steps');
    state.subagentPanel = { thread, id, steps, nodes: new Map(), prompt: null };
    const bound = thread.subagentRows.get(id);
    const args = bound?.view.args ?? {};
    const prompt = typeof args.prompt === 'string' && args.prompt.trim() ? args.prompt : null;
    if (prompt) state.subagentPanel.prompt = prompt;
    $('subagent-title').textContent = subagentsOf(thread).summary(id).title || args.description || bound?.view.title || '子 agent';
    $('subagent-kind').textContent = [args.subagent_type, args.model].filter((v) => typeof v === 'string' && v).join(' · ');
    body.append(steps);
    if (!dialog.open) dialog.showModal(); // before filling it: the status only ticks while it is open
    renderSubagentPanel();
    body.scrollTop = body.scrollHeight;
}

/** Add what the open child did since the panel last looked, and its status. */
function renderSubagentPanel() {
    const panel = state.subagentPanel;
    if (!panel) return;
    const { thread, id, steps, nodes } = panel;
    const store = subagentsOf(thread);
    const body = $('subagent-body');
    const stick = body.scrollTop + body.clientHeight >= body.scrollHeight - 80;
    const list = store.steps(id);
    if (panel.prompt && !steps.querySelector(':scope > .sub-prompt')) {
        // The launch's prompt; a child run in the background is not sent it as its first text.
        const node = subagentPrompt(panel.prompt);
        node.dataset.seq = '-1';
        steps.prepend(node);
    }
    for (const [i, { seq, view }] of list.entries()) {
        if (nodes.has(seq)) continue;
        let node;
        if (i === 0 && view.kind === 'agent' && panel.prompt != null && view.text.trim() === panel.prompt.trim()) {
            nodes.set(seq, null); // the prompt again, already on top
            continue;
        } else if (i === 0 && view.kind === 'agent' && panel.prompt == null) {
            // No launch to read it from (the old Task tool): its first text is the prompt.
            node = subagentPrompt(view.text);
        } else if (view.kind === 'tool') {
            node = toolRow(view, thread.session);
            node.dataset.call = view.call;
            node.dataset.time = String(view.time || Date.now());
        } else if (renderable(view)) {
            node = messageNode(view, thread.session);
        } else continue;
        node.dataset.seq = String(seq);
        nodes.set(seq, node);
        insertBySeq(steps, node, seq);
    }
    for (const row of steps.querySelectorAll('.tool-row:not(.done)')) {
        if (store.ended(id, row.dataset.call)) row.classList.add('done');
    }
    groupRuns(steps, subagentRunning(thread, id));
    let empty = steps.querySelector(':scope > .sub-empty');
    if (!list.length) {
        empty ??= steps.appendChild(el('p', 'msg meta sub-empty'));
        empty.textContent = '还没有收到它的步骤。在电脑终端里直接运行的会话，子 agent 的步骤可能不会同步过来。';
    } else empty?.remove();
    tickSubagentPanel();
    if (stick) body.scrollTop = body.scrollHeight;
}

/** The task a child was given: folded to a few lines, open on a click. */
function subagentPrompt(text) {
    const node = el('div', 'sub-prompt');
    const head = el('button', 'sub-prompt-head', '任务');
    head.type = 'button';
    head.setAttribute('aria-expanded', 'false');
    const md = el('div', 'md markdown-body');
    md.innerHTML = renderMarkdown(text);
    head.onclick = () => head.setAttribute('aria-expanded', String(node.classList.toggle('open')));
    node.append(head, md);
    return node;
}

/** "运行中 · 1分2秒 · 3 步" / "已结束 · 用时 40秒 · 3 步", and the clocks of its running tools. */
function tickSubagentPanel() {
    const panel = state.subagentPanel;
    if (!panel || !$('subagent').open) return;
    const { thread, id, steps } = panel;
    const summary = subagentsOf(thread).summary(id);
    const running = subagentRunning(thread, id);
    const now = Date.now();
    const start = summary.first;
    const took = start == null ? '' : formatDuration((running ? now : summary.last ?? start) - start);
    const parts = running ? ['运行中', took] : ['已结束', took && `用时 ${took}`];
    parts.push(stepsText(summary.tools));
    $('subagent-status').textContent = parts.filter(Boolean).join(' · ');
    $('subagent').classList.toggle('running', running);
    steps.classList.toggle('running', running);
    if (!running) return;
    for (const row of steps.querySelectorAll('.tool-row:not(.done)')) {
        row.querySelector('.time').textContent = formatDuration(now - Number(row.dataset.time));
    }
}

$('subagent-close').onclick = () => $('subagent').close();
$('subagent').addEventListener('close', () => { state.subagentPanel = null; });
// A click on the backdrop (outside the panel's box) closes it.
$('subagent').addEventListener('click', (e) => { if (e.target === $('subagent')) $('subagent').close(); });

const AWAIT_LIMIT = 3 * 60 * 1000;

/** After sending, until the agent shows a sign of life. */
function awaiting(thread) {
    return !!thread?.awaiting && Date.now() - thread.awaiting < AWAIT_LIMIT;
}

/** The "等待回复 / 正在思考" line, unless a running turn header already says it; and the stop button. */
function renderThinking() {
    const s = state.current;
    const thread = s && state.threads.get(s.id);
    const turnShowsIt = thread?.newest && isRunning(thread, thread.newest);
    const waiting = awaiting(thread);
    const on = !!(thread && (isThinking(s) || waiting) && !isArchived(s) && !turnShowsIt);
    renderStop(s, thread, turnShowsIt || on);
    // Idle, but a subagent or command it started in the background still runs.
    const tasks = thread && !on && !turnShowsIt && s.active && !isArchived(s) ? thread.background?.tasks() ?? [] : [];
    const node = state.thinkingNode;
    if (!on && !tasks.length) { node?.remove(); return; }
    const fresh = !node || node.parentElement !== thread.el;
    const next = node ?? el('div', 'msg thinking-now');
    next.id = 'thinking';
    if (tasks.length) fillBackground(next, thread, tasks);
    else fillWaiting(next, isThinking(s) ? '正在思考' : '等待回复');
    state.thinkingNode = next;
    if (!fresh) return;
    thread.el.append(next);
    const box = $('scroll');
    box.scrollTop = box.scrollHeight;
}

function fillWaiting(node, text) {
    if (node.classList.contains('background') || !node.querySelector('.label')) {
        node.className = 'msg thinking-now';
        node.replaceChildren(el('span', 'spin'), el('span', 'label'));
    }
    node.querySelector('.label').textContent = text;
}

/** "后台运行中：A 等 3 个", opening to every task; a task jumps to the call that started it. */
function fillBackground(node, thread, tasks) {
    const open = !!thread.backgroundOpen;
    node.className = `msg thinking-now background${open ? ' open' : ''}`;
    const head = el('button', 'bg-head');
    head.type = 'button';
    head.setAttribute('aria-expanded', String(open));
    head.append(el('span', 'spin'), el('span', 'label', backgroundText(tasks.map((t) => t.label))), el('span', 'chev'));
    head.onclick = () => {
        thread.backgroundOpen = !thread.backgroundOpen;
        renderThinking();
        if (thread.backgroundOpen) node.scrollIntoView({ block: 'nearest' });
    };
    const list = el('ul', 'bg-list');
    list.hidden = !open;
    for (const task of tasks.slice().reverse()) { // newest first, as the line names it
        const item = el('li');
        const go = el('button', 'bg-task');
        go.type = 'button';
        go.append(el('span', 'bg-label', task.label), el('span', 'bg-time'));
        if (task.since) go.querySelector('.bg-time').dataset.since = String(task.since);
        const row = launchRow(thread, task.id);
        const child = subagentLaunchedBy(thread, task.id);
        if (child) {
            go.title = '查看子 agent 的进度';
            go.onclick = () => openSubagent(thread, child);
        } else if (row) {
            go.title = '跳到启动它的地方';
            go.onclick = () => revealRow(row);
        } else {
            go.disabled = true;
            go.title = '启动它的消息还没载入';
        }
        const drop = el('button', 'bg-drop');
        drop.type = 'button';
        drop.innerHTML = iconSvg('close', 14);
        drop.title = '清除：它其实已经结束了';
        drop.setAttribute('aria-label', `清除 ${task.label}`);
        drop.onclick = () => dismissBackground(thread, [task.id]);
        item.append(go, drop);
        list.append(item);
    }
    if (tasks.length > 1) {
        const all = el('button', 'bg-drop-all', '全部清除');
        all.type = 'button';
        all.title = 'Happy 收不到 agent 忙的时候结束的后台任务，结束了也会一直留在这里';
        all.onclick = () => dismissBackground(thread, tasks.map((t) => t.id));
        const item = el('li');
        item.append(all);
        list.append(item);
    }
    node.replaceChildren(head, list);
    tickBackground(node);
}

/** The tool row of the call that started a background task, if loaded. */
function launchRow(thread, call) {
    for (const block of turnBlocks(thread)) {
        const row = block.tools.get(call); // the turn's blocks share `tools`
        if (row && block.el.contains(row)) return { block, row };
    }
    return null;
}

/** Unfold its turn, open its details, and bring it into view for a moment. */
function revealRow({ block, row }) {
    block.userToggled = true;
    setCollapsed(block, false);
    openRunOf(row);
    const detail = row.querySelector('.tool-detail');
    if (detail?.hidden) row.querySelector('.tool-line').click();
    row.scrollIntoView({ block: 'center', behavior: 'smooth' });
    row.classList.remove('flash');
    void row.offsetWidth; // restart the animation
    row.classList.add('flash');
}

/** "已运行 3分2秒" on each listed task. */
function tickBackground(node = state.thinkingNode) {
    if (!node?.classList.contains('open')) return;
    for (const time of node.querySelectorAll('.bg-time[data-since]')) {
        time.textContent = `已运行 ${formatDuration(Date.now() - Number(time.dataset.since))}`;
    }
}

// ---------- Stop ----------

/** happy-ios SessionActions.abortReason: what Claude is told when the person stops it. */
const ABORT_REASON = "The user doesn't want to proceed with this tool use. "
    + 'The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file). '
    + 'STOP what you are doing and wait for the user to tell you how to proceed.';

/** Happy Agent sessions list what they support; the shipped CLIs all take abort. */
function canAbort(meta) {
    if (!isRig(meta)) return true;
    return (meta.capabilities?.rpcMethods ?? []).includes('abort') && meta.capabilities?.abort === true;
}

function renderStop(s, thread, working) {
    state.canStop = !!(s && thread && working && !isArchived(s) && canAbort(s.meta));
    renderActions();
}

/** One button in the corner: stop while the agent works and nothing is typed, else send. */
function renderActions() {
    const s = state.current;
    const stop = $('stop');
    const send = $('send');
    const draft = !!$('input').value.trim() || !!(s && state.pendingImages.get(s.id)?.length);
    const stopping = !!stop.dataset.busy;
    stop.hidden = !(stopping || (state.canStop && !draft && !state.sending));
    send.hidden = !stop.hidden;
    send.classList.toggle('empty', !draft && !state.sending);
}

async function stopCurrent() {
    const s = state.current;
    if (!s) return;
    const button = $('stop');
    button.dataset.busy = '1';
    button.disabled = true;
    setButton(button, 'stop', '正在停止', true);
    button.title = '正在停止';
    try {
        await sessionRpc(s, 'abort', isRig(s.meta) ? {} : { reason: ABORT_REASON });
        const thread = state.threads.get(s.id);
        if (thread) thread.awaiting = null;
        notice('');
    } catch (e) {
        notice(`没有停下来：${e.message}`);
    } finally {
        delete button.dataset.busy;
        button.disabled = false;
        setButton(button, 'stop', '停止');
        button.title = '停止';
        renderThinking();
        renderActions();
    }
}



// ---------- Model ----------

function chosenModelKey(s) {
    return localStorage.getItem(`happy.model.${s.id}`);
}

function chosenEffort(s) {
    return localStorage.getItem(`happy.effort.${s.id}`);
}

/** The model the next message runs on: picked here, else the settings default, else the session's own. */
function effectiveModelKey(s) {
    const meta = modelMetadata(s);
    return chosenModelKey(s) || defaultsFor(meta).modelKey || currentModelKey(meta);
}

/** Locally queried models never overwrite the server's encrypted session metadata. */
function modelMetadata(s) {
    const catalog = codexModels.get(s.id)?.catalog;
    return catalog ? { ...s.meta, codexModels: catalog.models, codexConfiguredModel: catalog.configuredModel } : s.meta;
}

async function refreshCodexModels(s) {
    if (!s || s.meta.flavor !== 'codex' || isRig(s.meta) || !s.active || isArchived(s)) return;
    const before = codexModels.get(s.id);
    const previousCatalog = before?.catalog;
    const previousError = before?.error;
    await codexModels.load(s.id, (command) => sessionRpc(s, 'bash', { command, cwd: s.meta.path, timeout: 12000 }));
    if (!state.sessions.has(s.id)) return;
    const after = codexModels.get(s.id);
    if (after?.catalog === previousCatalog && after?.error === previousError) return;
    if (state.current === s) renderModelPicker();
    if (document.body.classList.contains('in-settings')) renderSettings();
}

/** Settings use the current Codex computer/project, or the most recent online Codex session. */
function settingsCodexSession() {
    if (state.current?.meta.flavor === 'codex' && !isRig(state.current.meta)) return state.current;
    return [...state.sessions.values()].filter((s) => s.meta.flavor === 'codex' && !isRig(s.meta) && s.active && !isArchived(s))
        .sort((a, b) => b.updatedAt - a.updatedAt)[0] ?? null;
}

function renderModelPicker() {
    const s = state.current;
    const picker = $('model');
    if (!s) { picker.hidden = true; $('effort').hidden = true; $('permission').hidden = true; return; }
    const meta = modelMetadata(s);
    const options = modelOptions(meta);
    const chosen = chosenModelKey(s);
    const current = currentModelKey(meta);
    const known = new Set(options.map((o) => o.key));
    picker.replaceChildren();
    const currentName = options.find((o) => o.key === current)?.name ?? current;
    const fallback = defaultsFor(meta).modelKey;
    const fallbackName = fallback && options.find((o) => o.key === fallback)?.name;
    const first = el('option', null, fallbackName ? `默认：${fallbackName}` : currentName ? `当前模型：${currentName}` : '当前模型');
    first.value = '';
    picker.append(first);
    for (const o of options) {
        const opt = el('option', null, o.key === current ? `${o.name}（当前）` : o.name);
        opt.value = o.key;
        opt.title = o.description || '';
        picker.append(opt);
    }
    picker.value = chosen && known.has(chosen) ? chosen : '';
    picker.hidden = options.length === 0;
    const catalog = codexModels.get(s.id);
    picker.title = s.meta.flavor !== 'codex' || isRig(s.meta) ? ''
        : catalog?.error ? (catalog.catalog ? '刷新模型失败，显示上次从 Codex CLI 查询的列表' : '未能查询 Codex CLI，显示备用模型列表')
        : catalog?.pending ? '正在查询这台电脑的 Codex CLI 模型'
        : catalog?.catalog ? '来自这台电脑的 Codex CLI；重新打开列表时自动刷新' : 'Codex 备用模型列表';
    renderEffortPicker();
    renderPermissionPicker();
    renderUsage();
    renderContext();
}

/** "上下文剩 63%": how much of the model's window the conversation still leaves. */
function renderContext() {
    const box = $('context');
    const s = state.current;
    const context = s && !isArchived(s) ? state.threads.get(s.id)?.context : null;
    if (!context) { box.hidden = true; box.textContent = ''; return; }
    const line = contextLine(context);
    box.textContent = line.text;
    box.className = `u-${line.level}`;
    box.title = `${line.title}\n按最近一条回复统计，每条回复后更新`;
    box.hidden = false;
}

/** Plan usage (Claude sessions report it after each turn): "5 小时 42% · 7 天 18% · 截至 14:05". */
function renderUsage() {
    const box = $('usage');
    const s = state.current;
    const usage = s && !isArchived(s) ? usageRows(s.agentState?.usageLimits) : null;
    if (!usage) { box.hidden = true; box.replaceChildren(); return; }
    // The 5h and 7d windows always; any other one only when it is near or over.
    const shown = usage.rows.filter((r) => r.id === 'five_hour' || r.id === 'seven_day' || r.level !== 'ok');
    const rows = shown.length ? shown : usage.rows.slice(0, 2);
    const parts = rows.map((r) => el('span', `u-${r.reset ? 'reset' : r.level}`, rowText(r)));
    const when = capturedText(usage);
    if (when) parts.push(el('span', 'u-when', when));
    box.replaceChildren(...parts);
    box.title = '订阅用量（这台电脑上登录的 Claude 账号）\n' + usageTooltip(usage);
    box.hidden = false;
}

const chosenPermission = (s) => localStorage.getItem(`happy.permission.${s.id}`);

function setChosenPermission(s, mode) {
    if (mode) localStorage.setItem(`happy.permission.${s.id}`, mode); else localStorage.removeItem(`happy.permission.${s.id}`);
}

/** The permission mode messages go out with: picked here, else the agent's default, else none (the CLI keeps its own). */
function effectivePermission(s) {
    const mode = chosenPermission(s) || defaultsFor(modelMetadata(s)).permission;
    return mode && permissionOptions(s.meta).some((o) => o.key === mode) ? mode : null;
}

function renderPermissionPicker() {
    const s = state.current;
    const picker = $('permission');
    const options = s ? permissionOptions(s.meta) : [];
    const fallback = s ? defaultsFor(modelMetadata(s)).permission : null;
    const fallbackName = fallback && options.find((o) => o.key === fallback)?.name;
    picker.replaceChildren();
    const first = el('option', null, fallbackName ? `默认：${fallbackName}` : '默认权限');
    first.value = '';
    picker.append(first);
    for (const o of options) {
        const opt = el('option', null, o.name);
        opt.value = o.key;
        opt.title = o.description;
        picker.append(opt);
    }
    const chosen = s && chosenPermission(s);
    picker.value = chosen && options.some((o) => o.key === chosen) ? chosen : '';
    picker.title = (options.find((o) => o.key === (picker.value || fallback))?.description) || '权限模式：不指定时由 Happy CLI 决定';
    picker.hidden = options.length === 0;
}

function renderEffortPicker() {
    const s = state.current;
    const picker = $('effort');
    const meta = s && modelMetadata(s);
    const levels = s ? effortOptions(meta, effectiveModelKey(s)) : [];
    const current = s ? currentEffort(s.meta) : null;
    const fallback = s ? defaultsFor(meta, effectiveModelKey(s)).effort : null;
    picker.replaceChildren();
    const first = el('option', null, fallback ? `默认：${effortName(fallback)}` : current ? `当前强度：${effortName(current)}` : '默认强度');
    first.value = '';
    picker.append(first);
    for (const level of levels) {
        const opt = el('option', null, level === current ? `${effortName(level)}（当前）` : effortName(level));
        opt.value = level;
        picker.append(opt);
    }
    const chosen = s && chosenEffort(s);
    picker.value = chosen && levels.includes(chosen) ? chosen : '';
    picker.hidden = levels.length === 0;
}

/** Model and effort fields for the next message: what was picked here, else the settings defaults. */
function chosenModeMeta(s) {
    const metadata = modelMetadata(s);
    const key = chosenModelKey(s) || defaultsFor(metadata).modelKey;
    const meta = modelMeta(key ? modelOptions(metadata).find((o) => o.key === key) : null);
    const effort = chosenEffort(s) || defaultsFor(metadata, effectiveModelKey(s)).effort;
    // A level the (newly chosen) model does not take is left out, not sent.
    if (effort && effortOptions(metadata, effectiveModelKey(s)).includes(effort)) meta.effort = effort;
    // 跟随 Codex 配置 with no level picked: clear Happy's default effort too, so config.toml's applies.
    else if (meta.model === null) meta.effort = null;
    const permission = effectivePermission(s);
    if (permission) meta.permissionMode = permission;
    return meta;
}

/**
 * Send the composer's text and images, or, given `choice` (an `<options>`
 * button), just that text: the draft and its images stay in the composer.
 */
async function send(choice) {
    const s = state.current;
    const input = $('input');
    const picked = typeof choice === 'string';
    const pending = s && !picked ? state.pendingImages.get(s.id) ?? [] : [];
    const text = picked ? choice.trim() : input.value.trim();
    if (!s || isArchived(s) || (!text && pending.length === 0) || state.sending) return;
    state.sending = true;
    const button = $('send');
    button.disabled = true;
    setButton(button, 'send', pending.length ? '正在上传' : '发送', true);
    button.title = pending.length ? '正在上传' : '正在发送';
    let posted = false;
    try {
        const images = await Promise.all(pending.map((p) => p.promise));
        const refs = await Promise.all(images.map((image) => uploadImage(api, s, image)));
        refs.forEach((ref, i) => rememberImage(ref, images[i].previewUrl));
        const now = Date.now();
        const messages = [];
        for (let i = 0; i < images.length; i++) {
            messages.push({ content: await encryptJSON(s.dataKey, fileEvent(refs[i], images[i], uuid(), now)), localId: uuid() });
        }
        // The CLI hands images to Claude together with the text after them,
        // and Claude refuses an empty text block, so a picture alone gets a line.
        const body = text || (images.length > 1 ? '请看这些图片。' : '请看这张图片。');
        messages.push({
            content: await encryptJSON(s.dataKey, {
                role: 'user',
                content: { type: 'text', text: body },
                meta: { sentFrom: 'web', ...chosenModeMeta(s) },
            }),
            localId: uuid(),
        });
        await api('POST', `/v3/sessions/${encodeURIComponent(s.id)}/messages`, { messages });
        posted = true;
        effects.send(button);
        if (!picked) {
            state.drafts.delete(s.id);
            // Switched chats while uploading: the box now holds the other chat's draft.
            if (state.current === s) {
                input.value = '';
                autosize();
                hideSlash();
            }
            state.pendingImages.delete(s.id);
            renderTray();
        }
        const sentThread = state.threads.get(s.id);
        if (sentThread) { sentThread.awaiting = Date.now(); renderThinking(); }
        if (!socket?.connected) await pollMessages();
    } catch (e) {
        notice(`没有发出去：${e.message}`);
        if (!posted) effects.hurt(); // went out, then a later step failed: no hit
    } finally {
        state.sending = false;
        button.disabled = false;
        setButton(button, 'send', '发送');
        button.title = '发送（回车）';
        renderActions();
    }
}

// ---------- Slash commands ----------

const slash = { word: null, items: [], index: -1 };

/** Show the commands matching the "/word" at the caret, or hide the list. */
/**
 * Where a session's slash commands come from. Claude reports them only once
 * it has run (after the first message), so a fresh session borrows them
 * from the newest session on the same computer that has them.
 */
function commandMeta(s) {
    const has = (m) => (m?.slashCommands?.length ?? 0) + (m?.skills?.length ?? 0) > 0;
    if (has(s.meta)) return s.meta;
    let best = null;
    for (const other of state.sessions.values()) {
        if (other === s || machineKey(other) !== machineKey(s) || (other.meta.flavor || 'claude') !== (s.meta.flavor || 'claude') || !has(other.meta)) continue;
        if (!best || other.activeAt > best.activeAt) best = other;
    }
    return best ? { slashCommands: best.meta.slashCommands, skills: best.meta.skills } : s.meta;
}

function renderSlash() {
    const input = $('input');
    const box = $('slash');
    const s = state.current;
    const word = s && input.selectionStart === input.selectionEnd ? activeSlash(input.value, input.selectionStart) : null;
    const items = word ? searchCommands(word.query, commandMeta(s)) : [];
    const sameList = items.length === slash.items.length && items.every((c, i) => c.name === slash.items[i].name);
    slash.word = word;
    if (!sameList) slash.index = items.length ? 0 : -1;
    slash.items = items;
    box.hidden = items.length === 0;
    input.setAttribute('aria-expanded', String(!box.hidden));
    if (box.hidden) { box.replaceChildren(); return; }
    box.replaceChildren(...items.map((c, i) => {
        const b = el('button', 'slash-item');
        b.type = 'button';
        b.setAttribute('role', 'option');
        b.setAttribute('aria-selected', String(i === slash.index));
        b.append(el('span', 'cmd', '/' + c.name), el('span', 'desc', c.description ?? ''));
        if (c.skill) b.append(el('span', 'kind', 'skill'));
        b.title = c.description ? `/${c.name} — ${c.description}` : `/${c.name}`;
        b.onmousedown = (e) => e.preventDefault(); // keep focus in the input
        b.onclick = () => pickSlash(i);
        return b;
    }));
    box.children[slash.index]?.scrollIntoView({ block: 'nearest' });
}

function hideSlash() {
    slash.word = null;
    slash.items = [];
    slash.index = -1;
    $('slash').hidden = true;
    $('slash').replaceChildren();
}

function pickSlash(i) {
    const c = slash.items[i];
    if (!c || !slash.word) return;
    const input = $('input');
    const next = applyCommand(input.value, slash.word, c.name);
    input.value = next.text;
    input.setSelectionRange(next.caret, next.caret);
    input.focus();
    hideSlash();
    autosize();
}

/** Arrow keys, Tab/Enter and Escape while the list is open. True when handled. */
/**
 * ↑ in an empty composer brings back the last message sent in this chat, ↑
 * again the one before; ↓ goes forward and past the newest empties the box.
 * Only on the first / last line, and stops once the recalled text is edited.
 */
function historyKey(e) {
    if ((e.key !== 'ArrowUp' && e.key !== 'ArrowDown') || e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) return false;
    const s = state.current;
    const input = $('input');
    if (!s || input.selectionStart !== input.selectionEnd) return false;
    // Still walking only while the box holds what the last step put there (not edited, sent or switched).
    const browse = state.browse?.sessionId === s.id && state.browse.text === input.value ? state.browse : null;
    const up = e.key === 'ArrowUp';
    if (up ? (input.value !== '' && !browse) || !onFirstLine(input.value, input.selectionStart)
        : !browse || !onLastLine(input.value, input.selectionEnd)) return false;
    const step = stepHistory(promptHistory(state.threads.get(s.id)?.prompts), browse, up ? 'up' : 'down', input.value);
    if (!step) return false;
    state.browse = step.browse && { ...step.browse, sessionId: s.id };
    input.value = step.text;
    input.setSelectionRange(step.text.length, step.text.length);
    autosize();
    hideSlash();
    renderActions();
    return true;
}

function slashKey(e) {
    if ($('slash').hidden || !slash.items.length) return false;
    const n = slash.items.length;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        slash.index = (slash.index + (e.key === 'ArrowDown' ? 1 : -1) + n) % n;
        const children = $('slash').children;
        for (let i = 0; i < children.length; i++) children[i].setAttribute('aria-selected', String(i === slash.index));
        children[slash.index]?.scrollIntoView({ block: 'nearest' });
        return true;
    }
    if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') {
        pickSlash(slash.index < 0 ? 0 : slash.index);
        return true;
    }
    if (e.key === 'Escape') { hideSlash(); return true; }
    return false;
}

// ---------- Picking images ----------

function addImages(files) {
    const s = state.current;
    if (!s || isArchived(s)) return;
    const list = state.pendingImages.get(s.id) ?? [];
    for (const file of files) {
        if (!file.type.startsWith('image/')) { notice(`「${file.name}」不是图片`); continue; }
        if (list.length >= 10) { notice('一次最多附带 10 张图片'); break; }
        const entry = { id: uuid(), image: null, promise: prepareImage(file) };
        entry.promise.then((image) => { entry.image = image; renderTray(); })
            .catch((e) => { removeImage(s, entry.id); notice(e.message); });
        list.push(entry);
    }
    state.pendingImages.set(s.id, list);
    renderTray();
}

function removeImage(s, id) {
    const list = (state.pendingImages.get(s.id) ?? []).filter((p) => p.id !== id);
    if (list.length) state.pendingImages.set(s.id, list); else state.pendingImages.delete(s.id);
    if (s === state.current) renderTray();
}

/** Thumbnails of the images waiting to go with the next message. */
function renderTray() {
    const tray = $('tray');
    const s = state.current;
    const list = s ? state.pendingImages.get(s.id) ?? [] : [];
    tray.replaceChildren();
    tray.hidden = list.length === 0;
    renderActions(); // a picked image turns stop back into send
    for (const entry of list) {
        const item = el('div', 'thumb');
        if (entry.image) {
            const img = el('img');
            img.src = entry.image.previewUrl;
            img.alt = entry.image.name;
            item.append(img);
        } else {
            item.classList.add('loading');
        }
        const remove = el('button', 'remove');
        remove.innerHTML = iconSvg('close', 12);
        remove.setAttribute('aria-label', '移除这张图片');
        remove.onclick = () => removeImage(s, entry.id);
        item.append(remove);
        tray.append(item);
    }
}

// ---------- Questions from the agent ----------

/** Question sets the agent is waiting on, minus ones answered here a moment ago. */
/** Questions and tool approvals the session waits on, oldest first. */
function waitingSets(s) {
    if (isArchived(s)) return [];
    return [...pendingQuestions(s.agentState), ...pendingApprovals(s.agentState)]
        .filter((set) => !state.askSent.has(`${s.id}:${set.id}`))
        .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
}

function askDrafts(s, set) {
    const key = `${s.id}:${set.id}`;
    if (!state.askDrafts.has(key)) {
        state.askDrafts.set(key, Object.fromEntries(set.questions.map((q) => [q.id, { options: [], custom: '' }])));
    }
    return state.askDrafts.get(key);
}

function renderAsk() {
    const box = $('ask');
    const s = state.current;
    const sets = s ? waitingSets(s) : [];
    const set = sets[0];
    const signature = set ? `${s.id}:${set.id}:${sets.length}` : 'none';
    if (signature === state.askSignature) return; // keep focus and typing intact
    state.askSignature = signature;
    box.replaceChildren();
    box.hidden = !set;
    if (!set) return;
    if (set.via === 'approval') { box.append(approvalCard(s, set, sets.length - 1)); return; }

    const drafts = askDrafts(s, set);
    const card = el('div', 'ask-card');
    const submit = el('button', 'primary', '提交回答');
    const refresh = () => { submit.disabled = !canSubmit(set, drafts); };

    for (const q of set.questions) {
        const block = el('div', 'ask-q');
        const head = [q.header, q.multiSelect ? '可多选' : ''].filter(Boolean);
        if (head.length) {
            const line = el('div', 'ask-head');
            line.append(...head.map((t) => el('span', null, t)));
            block.append(line);
        }
        block.append(el('p', 'ask-text', q.question));
        if (q.options.length) {
            const list = el('div', 'ask-options');
            list.setAttribute('role', q.multiSelect ? 'group' : 'radiogroup');
            for (const option of q.options) {
                const b = el('button', 'ask-opt');
                b.type = 'button';
                b.setAttribute('aria-pressed', String(drafts[q.id].options.includes(option.label)));
                b.append(el('span', 'label', option.label));
                if (option.description) b.append(el('span', 'desc', option.description));
                b.onclick = () => {
                    drafts[q.id] = toggle(drafts[q.id], option.label, q.multiSelect);
                    for (const other of list.children) {
                        other.setAttribute('aria-pressed', String(drafts[q.id].options.includes(other.querySelector('.label').textContent)));
                    }
                    refresh();
                };
                list.append(b);
            }
            block.append(list);
        }
        if (q.allowCustom) {
            const input = el('input', 'field ask-custom');
            input.placeholder = q.options.length ? '其他回答（可选）' : '写下你的回答';
            input.value = drafts[q.id].custom;
            input.oninput = () => { drafts[q.id].custom = input.value; refresh(); };
            block.append(input);
        }
        card.append(block);
    }

    const actions = el('div', 'ask-actions');
    if (sets.length > 1) actions.append(el('span', 'quiet more', `还有 ${sets.length - 1} 组问题`));
    const decline = el('button', 'quiet', '不回答');
    decline.onclick = () => replyAsk(s, set, declineCall(set), [submit, decline]);
    submit.onclick = () => replyAsk(s, set, answerCall(set, drafts), [submit, decline]);
    actions.append(decline, submit);
    card.append(actions);
    box.append(card);
    refresh();
}

/** Call one of the session CLI's RPC methods; params and result are encrypted with the session key. */
/** A tool waiting for permission: what it wants to do, its full arguments behind a click, and 拒绝 / 允许. */
function approvalCard(s, set, more) {
    const d = describeApproval(set, (p) => shortHome(p, s.meta.homeDir));
    const card = el('div', 'ask-card approval');
    const head = el('div', 'ask-head');
    head.append(el('span', null, `需要你批准：${d.title}`));
    const line = el('p', 'approval-line');
    line.insertAdjacentHTML('beforeend', iconSvg(d.icon));
    line.append(el('span', null, d.text));
    card.append(head, line);
    if (d.where) card.append(el('p', 'approval-where', `在 ${d.where}`));
    if (d.detail && d.detail !== d.text) {
        const details = el('details', 'approval-detail');
        details.append(el('summary', null, '完整内容'), el('pre', null, d.detail));
        card.append(details);
    }
    const actions = el('div', 'ask-actions');
    if (more > 0) actions.append(el('span', 'quiet more', `还有 ${more} 个请求`));
    const deny = el('button', 'quiet', '拒绝');
    const allow = el('button', 'primary', '允许');
    const buttons = [deny, allow];
    if (canApproveForSession(s.meta)) {
        const session = el('button', 'quiet', '本会话都允许');
        session.title = '这个会话里同类请求不再询问';
        session.onclick = () => replyAsk(s, set, approvalCall(set, 'session'), buttons);
        buttons.splice(1, 0, session);
    }
    deny.onclick = () => replyAsk(s, set, approvalCall(set, 'deny'), buttons);
    allow.onclick = () => {
        // The CLI leaves plan mode once a plan is approved; stop sending `plan` with every message, or it goes straight back.
        if ((set.tool === 'ExitPlanMode' || set.tool === 'exit_plan_mode') && effectivePermission(s) === 'plan') {
            setChosenPermission(s, 'default');
            renderPermissionPicker();
        }
        replyAsk(s, set, approvalCall(set, 'allow'), buttons);
    };
    actions.append(...buttons);
    card.append(actions);
    return card;
}

async function sessionRpc(s, method, params) {
    const sock = await getSocket();
    const r = await sock.timeout(15000).emitWithAck('rpc-call', {
        method: `${s.id}:${method}`,
        params: await encryptJSON(s.dataKey, params),
    });
    if (!r?.ok) throw new Error(r?.error === 'RPC method not available' ? '会话所在的电脑没有响应' : (r?.error || '调用失败'));
    return r.result ? decryptJSON(s.dataKey, r.result) : null;
}

async function replyAsk(s, set, call, buttons) {
    buttons.forEach((b) => { b.disabled = true; });
    try {
        await sessionRpc(s, call.method, call.params);
        state.askSent.add(`${s.id}:${set.id}`);
        state.askDrafts.delete(`${s.id}:${set.id}`);
        notice('');
    } catch (e) {
        notice(`没有提交成功：${e.message}`);
        buttons.forEach((b) => { b.disabled = false; });
        return;
    }
    state.askSignature = null;
    renderAsk();
    state.listSignature = null;
    renderList();
}

// ---------- Settings ----------

const BRAND = 'Happy';

/** The name in the top-left corner and the tab title; set in settings, per browser. */
function applyBrand() {
    const name = (localStorage.getItem('happy.brand') || '').trim() || BRAND;
    $('brand').textContent = name;
    // Sessions that want you, like the Mac app's Dock badge: "(2) Happy".
    document.title = state.badge ? `(${state.badge}) ${name}` : name;
}

/** The window's background, as picked in settings: a color tints the chat area, a picture spans both columns. */
function applyWallpaper() {
    const w = readWallpaper(localStorage);
    // A picture is veiled in the skin's own page colors, so a dark skin stays dark over it.
    const css = getComputedStyle(document.body);
    const sheet = hexRgb(css.getPropertyValue('--sheet')), paper = hexRgb(css.getPropertyValue('--paper'));
    const style = wallpaperStyle(w, sheet && paper ? { sheet, paper, dark: document.body.classList.contains('dark') } : undefined);
    Object.assign($('app').style, style.app);
    $('app').classList.toggle('wallpapered', w.kind === 'image');
    Object.assign(document.querySelector('aside').style, style.side);
    Object.assign(document.querySelector('main').style, style.main);
}

/** 背景 in settings: presets, a color of your own, and a picture. */
function renderWallpaperSetting() {
    const w = readWallpaper(localStorage);
    const box = $('wallpaper-swatches');
    const swatch = (cls, name, checked, onPick, tag = 'button') => {
        const b = el(tag, 'swatch' + (cls ? ` ${cls}` : ''));
        if (tag === 'button') { b.type = 'button'; b.setAttribute('role', 'radio'); }
        b.setAttribute('aria-checked', String(checked));
        b.title = name;
        const chip = el('span', 'chip');
        b.append(chip, el('span', null, name));
        if (onPick) b.onclick = onPick;
        return { b, chip };
    };
    const pickColor = (color) => () => { setWallpaperColor(localStorage, color); wallpaperChanged(); };
    const presetPicked = w.kind === 'default' || PRESETS.some((p) => p.color && p.color === w.color);
    const items = PRESETS.map((p) => {
        const { b, chip } = swatch('', p.name, p.color ? w.kind === 'color' && w.color === p.color : w.kind === 'default', pickColor(p.color));
        if (p.color) chip.style.backgroundColor = p.color;
        return b;
    });
    // A color of your own: a label around the native picker, which sits invisibly on the chip.
    const custom = swatch('custom', '自定义', w.kind === 'color' && !presetPicked, null, 'label');
    if (w.kind === 'color' && !presetPicked) custom.chip.style.background = w.color;
    const input = document.createElement('input');
    input.type = 'color';
    input.value = (w.kind === 'color' ? w.color : '#E8F1EA').toLowerCase();
    input.setAttribute('aria-label', '自定义颜色');
    input.oninput = () => {
        setWallpaperColor(localStorage, input.value.toUpperCase());
        applyWallpaper();
        custom.chip.style.background = input.value;
    };
    input.onchange = () => wallpaperChanged();
    custom.b.append(input);
    // The picture: the kept one comes back with a click, else pick one.
    const image = swatch('image', '图片', w.kind === 'image', () => {
        if (!w.image || w.kind === 'image') { $('wallpaper-file').click(); return; }
        setWallpaperImage(localStorage);
        wallpaperChanged();
    });
    if (w.image) image.chip.style.backgroundImage = `url("${w.image}")`;
    else image.chip.insertAdjacentHTML('beforeend', iconSvg('image'));
    box.replaceChildren(...items, custom.b, image.b);

    $('wallpaper-image-row').hidden = w.kind !== 'image';
    if (document.activeElement !== $('wallpaper-fade')) $('wallpaper-fade').value = String(w.fade);
    $('wallpaper-fade-value').textContent = `${Math.round(w.fade * 100)}%`;
}

/** 字号: the chat's text, as a factor on its sizes (index.html reads --chat-scale). */
function applyChatScale() {
    document.documentElement.style.setProperty('--chat-scale', String(readChatScale(localStorage)));
    autosize(); // the input's height follows its text
}

/** 字号 in settings: one swatch per step, each showing its size. */
function renderChatScaleSetting() {
    const current = readChatScale(localStorage);
    $('chat-scale-swatches').replaceChildren(...SCALES.map(({ name, value }) => {
        const b = el('button', 'swatch');
        b.type = 'button';
        b.setAttribute('role', 'radio');
        b.setAttribute('aria-checked', String(value === current));
        b.title = `${name}（${Math.round(value * 100)}%）`;
        const chip = el('span', 'chip', '字');
        chip.style.fontSize = `${17 * value}px`;
        b.append(chip, el('span', null, name));
        b.onclick = () => {
            setChatScale(localStorage, value);
            applyChatScale();
            settingsSaved();
        };
        return b;
    }));
}

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * The skin picked in settings: its colors on <body> (inline, so they also beat
 * the Mac app's variables under body.desktop-mac), data-skin / data-time for
 * the stylesheet, .dark for a dark look, and the scene for effects.js.
 */
function applySkin() {
    const { id, motion, gun } = readSkin(localStorage, reducedMotion());
    const time = timeOfDay(new Date());
    const { vars, dark } = paletteFor(id, time);
    const style = document.body.style;
    for (const k of state.skinKeys ?? []) if (!(k in vars)) style.removeProperty(k);
    for (const [k, v] of Object.entries(vars)) style.setProperty(k, v);
    state.skinKeys = Object.keys(vars);
    state.skinTime = time;
    document.body.dataset.skin = id;
    document.body.dataset.time = time;
    document.body.dataset.motion = motion;
    document.body.classList.toggle('dark', dark);
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', getComputedStyle(document.body).getPropertyValue('--paper').trim() || '#F2F3EF');
    applyWallpaper();
    desktop.setAppearance(dark);
    effects.setSkin(id, motion, time, { gun });
}

/**
 * A session stopped thinking: its row puts on the skin's "done" show. Not
 * while it waits for an answer (that has its own look), at most once in 3s
 * per session (a flapping heartbeat), and only where it can be seen: its row,
 * or the send button when it is the open chat and its row is out of sight.
 */
function celebrateDone(s) {
    // Waiting has its own look; a session that went offline (machine asleep, CLI gone) did not finish anything.
    if (waitingSets(s).length || !s.active) return;
    const at = Date.now();
    if (at - (state.doneShown.get(s.id) ?? 0) < 3000) return;
    state.doneShown.set(s.id, at);
    const list = $('list');
    const row = list.querySelector(`.row[data-id="${CSS.escape(s.id)}"]`);
    const r = row?.getBoundingClientRect(), box = list.getBoundingClientRect();
    if (r && r.height && r.bottom > box.top && r.top < box.bottom) effects.done(row, sessionTitle(s));
    else if (s === state.current) effects.done($('send'), sessionTitle(s));
}

/** 皮肤 and 动效 in settings (靶场's weapon switch only while 靶场 is picked). */
function renderSkinSetting() {
    const { id, motion, gun } = readSkin(localStorage, reducedMotion());
    $('skin-swatches').replaceChildren(...SKINS.map((k) => {
        const b = el('button', 'swatch');
        b.type = 'button';
        b.setAttribute('role', 'radio');
        b.setAttribute('aria-checked', String(k.id === id));
        b.title = k.name;
        const chip = el('span', 'chip');
        chip.style.background = k.chip;
        b.append(chip, el('span', null, k.name));
        b.onclick = () => { setSkin(localStorage, k.id); applySkin(); renderSkinSetting(); settingsSaved(); };
        return b;
    }));
    for (const radio of document.querySelectorAll('input[name="skin-motion"]')) radio.checked = radio.value === motion;
    $('skin-gun-row').hidden = id !== 'range';
    $('skin-gun').checked = gun;
}

const STICKER_NAMES = { fall: '飘落物', done: '干完了', ask: '等你回答' };

/** Hand the stickers kept in this browser to effects.js, as loaded images. Only the latest call's result is used. */
async function applyStickers() {
    const turn = state.stickerTurn = (state.stickerTurn ?? 0) + 1;
    const kept = readStickers(localStorage);
    document.body.classList.toggle('ask-sticker', !!kept.ask);
    const load = (src) => (src ? new Promise((done) => {
        const img = new Image();
        img.onload = () => done(img);
        img.onerror = () => done(null);
        img.src = src;
    }) : null);
    const [fall, doneImg, ask] = await Promise.all(SLOTS.map((slot) => load(kept[slot])));
    if (turn !== state.stickerTurn) return; // a newer change (say a × right after picking) already went through
    document.body.classList.toggle('ask-sticker', !!ask);
    effects.setStickers({ fall, done: doneImg, ask });
}

/** 自定义贴图 in settings: one swatch per place; a click picks a picture, × clears it. */
function renderStickerSetting() {
    const kept = readStickers(localStorage);
    $('sticker-swatches').replaceChildren(...SLOTS.map((slot) => {
        const wrap = el('div', 'sticker');
        const b = el('button', 'swatch');
        b.type = 'button';
        b.title = kept[slot] ? `换一张${STICKER_NAMES[slot]}贴图` : `选一张${STICKER_NAMES[slot]}贴图`;
        const chip = el('span', 'chip');
        if (kept[slot]) chip.style.backgroundImage = `url("${kept[slot]}")`;
        else chip.insertAdjacentHTML('beforeend', iconSvg('image'));
        b.append(chip, el('span', null, STICKER_NAMES[slot]));
        b.onclick = () => { state.stickerSlot = slot; $('sticker-file').click(); };
        wrap.append(b);
        if (kept[slot]) {
            const x = el('button', 'sticker-clear', '×');
            x.type = 'button';
            x.title = `清除${STICKER_NAMES[slot]}贴图`;
            x.setAttribute('aria-label', x.title);
            x.onclick = () => { removeSticker(localStorage, slot); stickersChanged(); };
            wrap.append(x);
        }
        return wrap;
    }));
}

function stickersChanged() {
    $('sticker-error').textContent = '';
    applyStickers();
    renderStickerSetting();
    settingsSaved();
}

async function pickStickerFile(file) {
    const slot = state.stickerSlot;
    if (!file || !SLOTS.includes(slot)) return;
    $('sticker-error').textContent = '';
    try {
        setSticker(localStorage, slot, await prepareSticker(file));
    } catch (e) {
        const full = e?.name === 'QuotaExceededError';
        $('sticker-error').textContent = full ? '这个浏览器的存储空间不够了，先清掉背景图片或别的贴图再试' : e.message;
        return;
    }
    stickersChanged();
}

function wallpaperChanged() {
    $('wallpaper-error').textContent = '';
    applyWallpaper();
    renderWallpaperSetting();
    settingsSaved();
}

async function pickWallpaperFile(file) {
    if (!file) return;
    $('wallpaper-error').textContent = '';
    try {
        setWallpaperImage(localStorage, await prepareWallpaper(file));
    } catch (e) {
        const full = e?.name === 'QuotaExceededError';
        $('wallpaper-error').textContent = full ? '这个浏览器的存储空间不够，换一张小一点的图片再试' : e.message;
        return;
    }
    wallpaperChanged();
}

function openSettings() {
    document.body.classList.remove('in-usage');
    document.body.classList.add('in-settings', 'in-chat');
    renderSettings();
    refreshCodexModels(settingsCodexSession());
}

/** 设置 › 关于: which build of the page this is (see version.js). */
async function renderAbout() {
    state.buildInfo ??= loadBuildInfo();
    const { version, detail } = versionText(await state.buildInfo);
    $('about-version').textContent = version;
    $('about-detail').textContent = detail;
}

function closeSettings() {
    document.body.classList.remove('in-settings');
    if (!state.current) document.body.classList.remove('in-chat');
    markRead(state.current);
}

/** Default model and effort per agent; each change is saved at once. */
function renderSettings() {
    renderAbout();
    if (document.activeElement !== $('brand-input')) $('brand-input').value = localStorage.getItem('happy.brand') || '';
    renderNotifySetting();
    renderSkinSetting();
    renderStickerSetting();
    renderWallpaperSetting();
    renderChatScaleSetting();
    const worktreeDefault = readWorktreeDefault(localStorage);
    for (const radio of document.querySelectorAll('input[name="worktree-default"]')) radio.checked = radio.value === worktreeDefault;
    const defaults = loadDefaults();
    const box = $('defaults');
    box.replaceChildren();
    for (const agent of DEFAULT_AGENTS) {
        const d = defaults[agent.id] ?? {};
        const codexSession = agent.id === 'codex' && settingsCodexSession();
        const cursorSession = agent.id === 'cursor' && cursorModelSession(state.sessions.values(), state.current);
        const meta = codexSession ? modelMetadata(codexSession) : cursorSession ? cursorSession.meta : { flavor: agent.id };
        const models = agentModelOptions(agent.id, meta);
        const rowEl = el('div', 'default-row');
        rowEl.append(el('div', 'agent-name', agent.name));

        const model = el('select', 'field');
        model.setAttribute('aria-label', `${agent.name} 默认模型`);
        const none = el('option', null, '不指定');
        none.value = '';
        model.append(none);
        for (const o of models) {
            const opt = el('option', null, o.name);
            opt.value = o.key;
            opt.title = o.description || '';
            model.append(opt);
        }
        if (agent.id === 'cursor' && d.model && !models.some((o) => o.key === d.model)) {
            const saved = el('option', null, `${d.model}（已保存，当前列表不可用）`);
            saved.value = d.model;
            saved.disabled = true;
            model.append(saved);
        }
        model.value = d.model ?? '';
        model.onchange = () => { saveDefault(agent.id, 'model', model.value, meta); settingsSaved(); };
        if (codexSession) {
            const catalog = codexModels.get(codexSession.id);
            model.title = `${catalog?.catalog ? 'Codex 模型来自' : '备用模型列表；尚未取得 Codex 模型'} ${codexSession.meta.host || '这台电脑'} · ${codexSession.meta.path || ''}`;
            if (catalog?.error && catalog.catalog) model.title += '\n刷新失败，显示上次查询的列表';
            model.onfocus = () => refreshCodexModels(codexSession);
            model.onpointerdown = model.onfocus;
        }
        if (agent.id === 'cursor') {
            model.disabled = models.length === 0 && !d.model;
            model.title = cursorSession ? `Cursor 模型来自 ${cursorSession.meta.host || '这台电脑'} · ${cursorSession.meta.path || ''}`
                : '启动一个 Cursor 会话后，就能选择它提供的模型';
        }

        const levels = effortOptions(meta, d.model ?? '');
        const effort = el('select', 'field');
        effort.setAttribute('aria-label', `${agent.name} 默认强度`);
        const noneEffort = el('option', null, '不指定');
        noneEffort.value = '';
        effort.append(noneEffort);
        for (const level of levels) {
            const opt = el('option', null, effortName(level));
            opt.value = level;
            effort.append(opt);
        }
        effort.value = d.effort && levels.includes(d.effort) ? d.effort : '';
        effort.hidden = levels.length === 0;
        effort.onchange = () => { saveDefault(agent.id, 'effort', effort.value); settingsSaved(); };

        const modes = agentPermissionOptions(agent.id);
        const permission = el('select', 'field');
        permission.setAttribute('aria-label', `${agent.name} 默认权限`);
        const nonePermission = el('option', null, '不指定');
        nonePermission.value = '';
        permission.append(nonePermission);
        for (const o of modes) {
            const opt = el('option', null, `${o.name}：${o.description}`);
            opt.value = o.key;
            permission.append(opt);
        }
        permission.value = d.permission && modes.some((o) => o.key === d.permission) ? d.permission : '';
        permission.onchange = () => { saveDefault(agent.id, 'permission', permission.value); settingsSaved(); };

        const fields = el('div', 'default-fields');
        if (model.options.length > 1 || agent.id === 'cursor') fields.append(labelled('模型', model));
        if (levels.length) fields.append(labelled('强度', effort));
        if (modes.length) fields.append(labelled('权限', permission));
        if (agent.id === 'cursor' && models.length === 0) fields.append(el('p', 'hint', '启动一个 Cursor 会话后，就能选择它提供的模型。'));
        rowEl.append(fields);
        box.append(rowEl);
    }
}

const NOTIFY_HINT = '只在这个标签页或浏览器窗口不在前台时通知，点通知直接打开那个会话。只对这个浏览器生效，页面要开着。没弹出来的话，点「发送测试通知」检查，再看看系统设置里有没有允许浏览器发通知。';
const DESKTOP_NOTIFY_HINT = '只在窗口不在前台时通知，点通知直接打开那个会话；等你回答时 Dock 图标还会跳一下。没弹出来的话，点「发送测试通知」检查（「帮助」菜单里也有）。Dock 角标不受这个开关影响。';

/** Notifications on/off: the same switch in a browser and in the Mac app. */
function renderNotifySetting(problem) {
    const toggle = $('notify-toggle');
    const hint = $('notify-hint');
    const supported = notificationsSupported();
    const blocked = supported && Notification.permission === 'denied';
    toggle.checked = notificationsOn();
    toggle.disabled = !supported;
    // Sound: the Mac app only (a browser's `silent` is not reliably honoured).
    $('notify-sound-row').hidden = !desktop.active;
    $('notify-sound').checked = notifySoundOn();
    $('notify-sound').disabled = !toggle.checked;
    $('notify-test').disabled = !toggle.checked;
    hint.textContent = !supported ? '这个页面不能发通知：需要用 https 或 localhost 打开（ssh 转发到 localhost 就行）。'
        : blocked || problem === 'denied' ? '浏览器拦掉了这个网站的通知。点地址栏左边的网站设置，把「通知」改成允许，再回来打开。'
        : desktop.active ? DESKTOP_NOTIFY_HINT : NOTIFY_HINT;
    hint.classList.toggle('warn', !supported || blocked || problem === 'denied');
}

function labelled(text, control) {
    const wrap = el('label', 'labelled');
    wrap.append(el('span', null, text), control);
    return wrap;
}

function settingsSaved() {
    renderSettings();       // effort levels follow the model
    renderModelPicker();    // the open chat's "默认：…" follows too
    const note = $('settings-saved');
    note.textContent = '已保存';
    clearTimeout(settingsSaved.timer);
    settingsSaved.timer = setTimeout(() => { note.textContent = ''; }, 1500);
}

// ---------- Realtime ----------

let socket = null;

/** One account-wide socket for pushes and archive RPCs; reconnects on its own. */
function connectSocket() {
    socket?.disconnect();
    socket = io(state.server, {
        path: '/v1/updates',
        auth: { token: state.token, clientType: 'user-scoped' },
        transports: ['websocket'],
    });
    socket.on('connect', () => {
        effects.setOnline(true); // 靶场's health bar
        // Fill whatever happened while we were away.
        pollMessages();
        syncSessions().catch((e) => console.error(e));
    });
    socket.on('update', (u) => onUpdate(u?.body).catch((e) => console.error(e)));
    socket.on('ephemeral', onEphemeral);
    socket.on('disconnect', () => effects.setOnline(false));
    socket.on('connect_error', () => effects.setOnline(false)); // never connected: no 'disconnect' comes
}

async function onUpdate(body) {
    if (!body) return;
    if (body.t === 'new-message') {
        const s = state.sessions.get(body.sid);
        if (!s) return;
        s.seq = Math.max(s.seq ?? 0, body.message?.seq ?? 0);
        sessionChanged(s);
        const counted = linesTracked(s);
        const raw = await decryptMessage(s, body.message);
        trackActivity(s, raw, body.message?.seq, body.message?.createdAt);
        if (counted) pushLines(s, body.message, raw);
        if (usagePageOpen()) pushUsage(s);
        await acceptMessage(s, body.message, raw);
        if (viewing(s)) markRead(s); else renderList();
        return;
    }
    if (body.t === 'update-session') {
        const s = state.sessions.get(body.id);
        if (!s) return;
        if (body.metadata?.value) {
            const meta = await decryptJSON(s.dataKey, body.metadata.value);
            if (meta) { s.meta = meta; s.metadataVersion = body.metadata.version; }
        }
        if (body.agentState?.value && body.agentState.version > (s.agentStateVersion ?? 0)) {
            const agentState = await decryptJSON(s.dataKey, body.agentState.value);
            if (agentState) { s.agentState = agentState; s.agentStateVersion = body.agentState.version; }
        }
        renderList();
        if (s === state.current) { renderHead(); renderModelPicker(); renderThinking(); renderAsk(); }
        if (s.meta.flavor === 'cursor' && document.body.classList.contains('in-settings')) renderSettings();
        return;
    }
    if (body.t === 'new-session') {
        await ingest(body);
        renderList();
        if (document.body.classList.contains('in-settings')) renderSettings();
        return;
    }
    if (body.t === 'delete-session' && body.sid) {
        // Ignore echoes of deletions triggered by this tab; our own flow forgets and notifies.
        if (state.deletingIds.has(body.sid) || !state.sessions.has(body.sid)) return;
        const wasCurrent = state.current?.id === body.sid;
        forgetSessions([body.sid]);
        if (wasCurrent) notice('这个会话已在其他设备删除');
    }
}

function onEphemeral(e) {
    if (e?.type === 'machine-activity') return onMachineActivity(e);
    if (e?.type !== 'activity') return;
    const s = state.sessions.get(e.id);
    if (!s) return;
    const changed = s.active !== e.active;
    const before = isThinking(s);
    setActivity(s, e);
    if (before !== isThinking(s)) sessionChanged(s);
    if (before && !isThinking(s)) celebrateDone(s);
    const thread = state.threads.get(s.id);
    if (changed && !s.active) thread?.background?.clear(); // its process is gone, and the tasks with it
    renderList(); // rebuilds only if what shows changed (a finished turn may now be unread)
    refreshActivityRow(s);
    if ((changed || before !== isThinking(s)) && thread?.newest) refreshTurn(thread, thread.newest);
    if (s === state.current) { if (changed) renderHead(); renderThinking(); }
}

/** A computer came online or went away: whether its sessions can be resumed follows. */
function onMachineActivity(e) {
    const m = state.machines?.find((x) => x.id === e.id);
    if (!m || m.online === !!e.active) return;
    m.online = !!e.active;
    if (state.current && isDisconnected(state.current)) renderResume();
}

async function getSocket() {
    if (!socket) connectSocket();
    if (socket.connected) return socket;
    await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('连不上服务器')), 10000);
        socket.once('connect', () => { clearTimeout(timer); resolve(); });
    });
    return socket;
}

/** Ask the session's CLI to stop; it stamps lifecycleState=archived on its way out. */
async function killSession(s, sock) {
    try {
        const r = await sock.timeout(15000).emitWithAck('rpc-call', {
            method: `${s.id}:killSession`,
            params: await encryptJSON(s.dataKey, {}),
        });
        if (!r?.ok || !r.result) return false;
        return (await decryptJSON(s.dataKey, r.result))?.success === true;
    } catch {
        return false;
    }
}

/** Write lifecycleState=archived ourselves, for a CLI that is gone. */
async function writeArchived(s, sock) {
    for (let attempt = 0; attempt < 3; attempt++) {
        if (isArchived(s)) return;
        const next = {
            ...s.meta,
            lifecycleState: 'archived',
            lifecycleStateSince: Date.now(),
            archivedBy: 'web',
            archiveReason: 'Archived from web',
        };
        const r = await sock.timeout(10000).emitWithAck('update-metadata', {
            sid: s.id,
            metadata: await encryptJSON(s.dataKey, next),
            expectedVersion: s.metadataVersion,
        });
        if (r?.result === 'success') {
            s.meta = next;
            s.metadataVersion = r.version;
            return;
        }
        if (r?.result !== 'version-mismatch') throw new Error('服务器没有接受归档');
        s.metadataVersion = r.version;
        s.meta = (r.metadata && (await decryptJSON(s.dataKey, r.metadata))) || s.meta;
    }
    if (!isArchived(s)) throw new Error('会话正在被修改，稍后再试');
}

/** The header's 归档 button, busy while the open session is being archived. */
function renderArchiveButton() {
    const busy = !!state.current?.archiving;
    $('archive').disabled = busy;
    setButton($('archive'), 'archive', busy ? '正在归档' : '归档', busy);
}

const archiveCurrent = () => archiveSession(state.current);

/** Archive a session (the open one, or one picked from the list's menu). */
async function archiveSession(s) {
    if (!s || isArchived(s) || s.archiving) return;
    const what = s === state.current ? '' : `「${sessionTitle(s)}」`;
    // Asked up front, in one dialog with the archive's own warning, so nothing pops up once it is done.
    const worktree = lastInWorktree(s);
    let dropWorktree = false;
    if (s.active || worktree) {
        const answer = await askArchive(s, what, worktree);
        if (!answer) return;
        dropWorktree = answer.dropWorktree;
    }
    if (isArchived(s) || s.archiving) return; // archived elsewhere while the dialog was up
    s.archiving = true;
    renderArchiveButton();
    // Where to go afterwards: the next session in the list, else the one before it.
    const live = liveSessions();
    const at = live.indexOf(s);
    const neighbours = at < 0 ? live : [...live.slice(at + 1), ...live.slice(0, at).reverse()];
    let archived = false;
    try {
        const sock = await getSocket();
        if (await killSession(s, sock)) {
            // Give the CLI a moment to write its own archived metadata.
            await new Promise((r) => setTimeout(r, 2500));
            await syncSessions();
        } else {
            await api('POST', `/v1/sessions/${encodeURIComponent(s.id)}/archive`).catch(() => {});
        }
        s.active = false;
        await writeArchived(s, sock);
        archived = true;
        notice('');
    } catch (e) {
        notice(`${what}归档失败：${e.message}`);
    } finally {
        s.archiving = false;
        renderArchiveButton();
        renderList();
        renderHead();
        renderAsk();
    }
    // Only if the person is still on it; they may have moved on while it was archiving.
    const next = neighbours.find((n) => n !== s && isOnline(n) && n.meta.isSideChat !== true);
    if (archived && state.current === s && next && !coveredByPage()) openSession(next);
    if (archived && dropWorktree) await dropArchivedWorktree(s, worktree);
}

/**
 * The `.dev/worktree/*` checkout the session runs in, when no other online
 * session on its computer is in it (archiving it would leave the checkout behind); else null.
 */
function lastInWorktree(s) {
    const path = worktreeOf((s.meta.path || '').trim());
    if (!path) return null;
    const others = [...state.sessions.values()].some((o) => o !== s && isOnline(o)
        && machineKey(o) === machineKey(s) && worktreeOf((o.meta.path || '').trim()) === path);
    return others ? null : path;
}

/**
 * The archive dialog: the warning for a running session, and 「同时删除 worktree」
 * when it is the checkout's last session. Resolves to { dropWorktree }, or null when cancelled.
 */
function askArchive(s, what, worktree) {
    const dialog = $('archive-dialog');
    const box = $('archive-worktree');
    $('archive-title').textContent = `归档${what || '会话'}`;
    $('archive-text').textContent = s.active ? '归档后，这台电脑上的会话进程会结束，正在进行的任务会中断。' : '';
    $('archive-worktree-row').hidden = !worktree;
    box.checked = true;
    box.disabled = false;
    if (worktree) {
        $('archive-worktree-label').textContent = `同时删除 worktree「${worktree.split('/').pop()}」`;
        const note = $('archive-worktree-note');
        note.textContent = '这是它里面最后一个会话。分支已合并的话一并删除，没合并的保留。';
        // Removing it goes through the computer's daemon: no use offering it while that computer is away.
        refreshMachines().then(() => {
            if (!dialog.open || machineOf(s)?.online !== false) return;
            box.checked = false;
            box.disabled = true;
            note.textContent = '这台电脑现在离线，删不了。';
        }, () => {});
    }
    dialog.returnValue = ''; // Esc leaves the last value in place
    dialog.showModal();
    return new Promise((resolve) => {
        dialog.addEventListener('close', () => {
            resolve(dialog.returnValue === 'archive' ? { dropWorktree: !!worktree && box.checked && !box.disabled } : null);
        }, { once: true });
    });
}

/** Remove the archived session's worktree (and its branch, when merged) on its computer. */
async function dropArchivedWorktree(s, path) {
    const name = path.split('/').pop();
    const m = await refreshMachines().then(() => machineOf(s), () => null);
    if (!m?.online) { notice(`这台电脑离线，worktree「${name}」没有删除`); return; }
    notice(`正在删除 worktree「${name}」…`);
    const bash = (command, cwd) => machineBash(m, command, cwd);
    try {
        let r;
        try {
            r = await removeWorktree(path, bash);
        } catch (e) {
            if (!e.dirty || !confirm(`「${name}」里有未提交的修改或未跟踪的文件，删掉后这些改动就没了。仍要删除？`)) throw e;
            r = await removeWorktree(path, bash, { force: true });
        }
        notice(`已删除 worktree「${name}」` + (r.branchDeleted ? `和分支 ${r.branch}`
            : r.branch ? `，分支 ${r.branch} 还没合并，保留了` : ''));
    } catch (e) {
        notice(`worktree「${name}」没有删除：${e.message}`);
    }
}

// ---------- Delete archived sessions (single & batch) ----------

/** The header's 删除 button (shown for deletable archived sessions). */
function renderDeleteButton() {
    const busy = !!state.current?.deleting || state.deletingBatch;
    $('delete-session').disabled = busy;
    setButton($('delete-session'), 'trash', busy ? '正在删除' : '删除', busy);
}

/** Reset the reading area when the open session is gone and there is nothing to switch to. */
function clearCurrentSession() {
    state.current = null;
    clearInterval(state.messageTimer);
    state.messageTimer = null;
    closeLinksPopover();
    $('messages').replaceChildren(el('p', 'placeholder', '从左边选一个会话。'));
    document.body.classList.remove('in-chat');
    renderHead();
    renderModelPicker();
    renderContext();
    renderUsage();
    renderAsk();
    renderThinking();
    renderTray();
}

/** Remove deleted sessions from memory and browser storage, switching away if the open one went. */
function forgetSessions(ids, { preferArchived = false } = {}) {
    const existing = ids.filter((id) => state.sessions.has(id));
    if (!existing.length) return;
    const removed = new Set(existing);
    const wasCurrent = !!(state.current && removed.has(state.current.id));
    let archivedNeighbours = [];
    if (wasCurrent && preferArchived) {
        const archived = archivedSessions();
        const at = archived.indexOf(state.current);
        archivedNeighbours = at < 0 ? archived : [...archived.slice(at + 1), ...archived.slice(0, at).reverse()];
    }

    let bgChanged = false;
    for (const id of existing) {
        state.sessions.delete(id);
        state.threads.delete(id);
        state.lines.delete(id);
        state.drafts.delete(id);
        state.pendingImages.delete(id);
        delete state.seen[id];
        if (id in state.bgDismissed) { delete state.bgDismissed[id]; bgChanged = true; }
        const prefix = `${id}:`;
        for (const k of [...state.askDrafts.keys()]) if (k.startsWith(prefix)) state.askDrafts.delete(k);
        for (const k of [...state.askSent]) if (k.startsWith(prefix)) state.askSent.delete(k);
    }
    state.linesQueue = state.linesQueue.filter((x) => !removed.has(x.id));
    if (state.linesFirst && removed.has(state.linesFirst.id)) state.linesFirst = null;
    if (state.browse && removed.has(state.browse.sessionId)) state.browse = null;
    clearSessionStorage(localStorage, existing);
    saveSeen();
    if (bgChanged) {
        try { localStorage.setItem('happy.bgDismissed', JSON.stringify(state.bgDismissed)); } catch { /* ignore */ }
    }

    if (wasCurrent) {
        if ($('subagent').open) $('subagent').close();
        // Clear current before openSession so it does not write the deleted session's draft back.
        state.current = null;
        clearInterval(state.messageTimer);
        state.messageTimer = null;
        const next = preferArchived
            ? archivedNeighbours.find((n) => state.sessions.has(n.id)) ?? liveSessions()[0] ?? null
            : liveSessions()[0] ?? archivedSessions()[0] ?? null;
        if (next && !coveredByPage()) openSession(next);
        else clearCurrentSession();
    }
    renderList();
    renderHead();
    renderAsk();
    renderUsage();
    if (document.body.classList.contains('in-settings')) renderSettings();
}

/** Delete confirmed worktrees on their computers, prompting once per dirty checkout. */
function cleanUpWorktrees(worktrees) {
    return removeOrphanedWorktrees(
        worktrees,
        (wt, opts) => removeWorktree(wt.path, (command, cwd) => machineBash(wt.machine, command, cwd), opts),
        (wt) => confirm(`「${wt.name}」里有未提交的修改或未跟踪的文件，删掉后这些改动就没了。仍要删除？`),
    );
}

/**
 * Confirmation dialog for deleting one archived session, with an async check
 * for whether its orphaned worktree still exists on that computer.
 */
let deleteDialogGen = 0;
function askDelete(s, candidate) {
    const dialog = $('delete-dialog');
    const rowEl = $('delete-worktree-row');
    const box = $('delete-worktree');
    const label = $('delete-worktree-label');
    const note = $('delete-worktree-note');
    const what = s === state.current ? '' : `「${sessionTitle(s)}」`;
    const gen = ++deleteDialogGen;
    let confirmedWorktree = null;

    $('delete-title').textContent = `删除${what || '会话'}`;
    $('delete-text').textContent = '删除后，服务器上的对话记录和附件会永久清空，无法恢复。本机目录和本地聊天记录不受影响。';
    box.checked = false;
    box.disabled = true;
    rowEl.hidden = !candidate;
    if (candidate) {
        label.textContent = `同时删除 worktree「${candidate.name}」`;
        note.textContent = '正在检查这台电脑上的 worktree…';
        refreshMachines().then((machines) => probeWorktrees(
            [candidate],
            machines,
            (m, repo) => listWorktrees(repo, (command, cwd) => machineBash(m, command, cwd)),
        )).then((res) => {
            if (!dialog.open || gen !== deleteDialogGen) return;
            if (res.existing.length === 1) {
                confirmedWorktree = res.existing[0];
                box.disabled = false;
                box.checked = true;
                note.textContent = '分支已合并的话一并删除，没合并的保留。';
            } else if (res.offline.length === 1) {
                note.textContent = '这台电脑现在离线，无法检查或删除 worktree。';
            } else if (res.missing.length === 1) {
                rowEl.hidden = true;
            } else {
                note.textContent = '仓库已不在或无法检查 worktree。';
            }
        }, () => {
            if (!dialog.open || gen !== deleteDialogGen) return;
            note.textContent = '暂时无法检查这台电脑上的 worktree。';
        });
    }
    dialog.returnValue = '';
    dialog.showModal();
    return new Promise((resolve) => {
        dialog.addEventListener('close', () => {
            resolve(dialog.returnValue === 'delete' ? { worktree: !rowEl.hidden && box.checked && !box.disabled ? confirmedWorktree : null } : null);
        }, { once: true });
    });
}

const deleteCurrent = () => deleteSessionFlow(state.current);

/** Permanently delete one archived session (and optionally its leftover worktree). */
async function deleteSessionFlow(s) {
    if (!canDeleteSession(s) || s.deleting || state.deletingIds.has(s.id) || state.deletingBatch) return;
    const candidate = orphanedWorktrees([s], state.sessions.values())[0] ?? null;
    const answer = await askDelete(s, candidate);
    if (!answer) return;
    if (!canDeleteSession(s) || !state.sessions.has(s.id) || s.deleting || state.deletingIds.has(s.id)) return;

    s.deleting = true;
    state.deletingIds.add(s.id);
    renderDeleteButton();
    let res;
    try {
        res = await deleteSessionsOnServer([s], (x) => api('DELETE', `/v1/sessions/${encodeURIComponent(x.id)}`));
    } finally {
        s.deleting = false;
        state.deletingIds.delete(s.id);
    }

    if (res.deleted.length) {
        const worktree = answer.worktree && orphanedWorktrees([s], state.sessions.values()).length ? answer.worktree : null;
        forgetSessions([s.id], { preferArchived: true });
        let worktreeResult = null;
        if (worktree) {
            notice(`正在删除 worktree「${worktree.name}」…`);
            worktreeResult = await cleanUpWorktrees([worktree]);
        }
        notice(deleteSummary({ deletedCount: 1, failedSessions: [], worktreeResult }));
    } else {
        renderDeleteButton();
        renderList();
        notice(deleteSummary({ deletedCount: 0, failedSessions: res.failed }));
    }
}

const batchDelete = { busy: false, gen: 0, probe: null, wtTouched: false, sessions: [] };

function batchSelectedSessions() {
    const ids = new Set([...$('batch-list').querySelectorAll('input[type="checkbox"]:checked')].map((x) => x.value));
    return batchDelete.sessions.filter((s) => ids.has(s.id));
}

function renderBatchState() {
    const selected = batchSelectedSessions();
    const n = selected.length;
    $('batch-count').textContent = n ? `已选 ${n} 个` : '未选择';
    const submit = $('batch-submit');
    submit.disabled = batchDelete.busy || n === 0;
    if (!batchDelete.busy) setButton(submit, null, n ? `永久删除（${n}）` : '永久删除', false);

    const rowEl = $('batch-worktree-row');
    const box = $('batch-worktree');
    const label = $('batch-worktree-label');
    const note = $('batch-worktree-note');
    const orphans = orphanedWorktrees(selected, state.sessions.values());
    if (!orphans.length) { rowEl.hidden = true; return; }
    if (batchDelete.probe?.status === 'checking') {
        rowEl.hidden = false;
        box.disabled = true;
        box.checked = false;
        label.textContent = '同时删除关联的 worktree';
        note.textContent = '正在检查本机残留的 worktree…';
        return;
    }
    const byKey = batchDelete.probe?.byKey ?? new Map();
    const existing = [];
    const offline = [];
    for (const c of orphans) {
        const entry = byKey.get(`${c.machineKey}\u0000${c.path}`);
        if (entry?.status === 'existing') existing.push(entry.worktree);
        else if (entry?.status === 'offline') offline.push(c);
    }
    if (existing.length) {
        const wasUnavailable = rowEl.hidden || box.disabled;
        rowEl.hidden = false;
        box.disabled = batchDelete.busy;
        if (wasUnavailable && !batchDelete.wtTouched) box.checked = true;
        label.textContent = existing.length === 1
            ? `同时删除 worktree「${existing[0].name}」`
            : `同时删除 ${existing.length} 个残留的 worktree`;
        const names = existing.slice(0, 4).map((w) => w.name).join('、') + (existing.length > 4 ? ' 等' : '');
        note.textContent = (existing.length === 1 ? '分支已合并的话一并删除，没合并的保留。' : `${names}；分支已合并的一并删除，没合并的保留。`)
            + (offline.length ? `（另有 ${offline.length} 个所在电脑离线，跳过）` : '');
    } else if (offline.length) {
        rowEl.hidden = false;
        box.disabled = true;
        box.checked = false;
        label.textContent = '无法删除关联的 worktree';
        note.textContent = `关联的 ${offline.length} 个 worktree 所在电脑离线，无法检查或删除。`;
    } else {
        rowEl.hidden = true;
    }
}

/** Open the batch-delete modal for archived sessions, optionally pre-selecting ones at least `preselectDays` old. */
function openBatchDelete(preselectDays = null) {
    if (state.deletingBatch) return;
    const allArchived = archivedSessions();
    const deletable = allArchived.filter(canDeleteSession);
    if (!deletable.length) { notice('没有可删除的已归档会话'); return; }

    const gen = ++batchDelete.gen;
    batchDelete.busy = false;
    batchDelete.wtTouched = false;
    batchDelete.sessions = deletable;
    const skipped = allArchived.length - deletable.length;
    $('batch-skipped').textContent = skipped ? `另有 ${skipped} 个 Bot 或任务会话不支持删除，已自动排除。` : '';

    const week = archivedBefore(deletable, 7);
    const month = archivedBefore(deletable, 30);
    const initial = preselectDays != null ? new Set(archivedBefore(deletable, preselectDays).map((s) => s.id)) : new Set();

    const listEl = $('batch-list');
    listEl.replaceChildren(...deletable.map((s) => {
        const item = el('label', 'batch-item');
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.value = s.id;
        cb.checked = initial.has(s.id);
        cb.onchange = renderBatchState;
        const { project, worktree } = place(s);
        const where = worktree ? `${project} / ${worktree}` : project;
        const sub = [s.meta.host, where, shortDate(archivedAt(s))].filter(Boolean).join(' · ');
        const info = el('span', 'info');
        info.append(el('span', 'name', sessionTitle(s)), el('span', 'sub', sub));
        item.append(cb, info);
        return item;
    }));

    const pickIds = (ids) => {
        const set = new Set(ids);
        for (const cb of listEl.querySelectorAll('input[type="checkbox"]')) cb.checked = set.has(cb.value);
        renderBatchState();
    };
    const pickBtn = (text, ids) => {
        const b = el('button', null, text);
        b.type = 'button';
        b.disabled = ids !== null && ids.length === 0;
        b.onclick = () => pickIds(ids ?? []);
        return b;
    };
    $('batch-picks').replaceChildren(
        pickBtn(`全选（${deletable.length}）`, deletable.map((s) => s.id)),
        pickBtn(`7 天前（${week.length}）`, week.map((s) => s.id)),
        pickBtn(`30 天前（${month.length}）`, month.map((s) => s.id)),
        pickBtn('全不选', null),
    );

    // Probe every worktree that could become orphaned under any selection once per (machine, repo).
    const allCandidates = orphanedWorktrees(deletable, state.sessions.values());
    batchDelete.probe = { status: allCandidates.length ? 'checking' : 'done', byKey: new Map() };
    $('batch-cancel').disabled = false;
    renderBatchState();

    const dialog = $('batch-delete-dialog');
    dialog.showModal();

    if (allCandidates.length) {
        refreshMachines().then((machines) => probeWorktrees(
            allCandidates,
            machines,
            (m, repo) => listWorktrees(repo, (command, cwd) => machineBash(m, command, cwd)),
        )).then((res) => {
            if (!dialog.open || gen !== batchDelete.gen) return;
            const byKey = new Map();
            const key = (w) => `${w.machineKey}\u0000${w.candidatePath ?? w.path}`;
            for (const w of res.existing) byKey.set(key(w), { status: 'existing', worktree: w });
            for (const w of res.missing) byKey.set(key(w), { status: 'missing' });
            for (const w of res.offline) byKey.set(key(w), { status: 'offline' });
            for (const w of res.failed) byKey.set(key(w), { status: 'failed' });
            batchDelete.probe = { status: 'done', byKey };
            renderBatchState();
        }, () => {
            if (!dialog.open || gen !== batchDelete.gen) return;
            batchDelete.probe = { status: 'done', byKey: new Map() };
            renderBatchState();
        });
    }
}

async function submitBatchDelete(e) {
    e.preventDefault();
    if (batchDelete.busy) return;
    // Re-check against live state in case a session was resumed or deleted while the dialog was open.
    const targets = batchSelectedSessions()
        .map((s) => state.sessions.get(s.id))
        .filter((s) => canDeleteSession(s) && !s.deleting && !state.deletingIds.has(s.id));
    if (!targets.length) { $('batch-delete-dialog').close(); return; }

    const wtRow = $('batch-worktree-row');
    const wtBox = $('batch-worktree');
    const wantWorktrees = !wtRow.hidden && wtBox.checked && !wtBox.disabled;

    batchDelete.busy = true;
    state.deletingBatch = true;
    for (const s of targets) state.deletingIds.add(s.id);
    renderDeleteButton();
    const dialog = $('batch-delete-dialog');
    for (const el of dialog.querySelectorAll('input, button')) el.disabled = true;
    setButton($('batch-submit'), null, `正在删除 0/${targets.length}…`, true);

    let res;
    try {
        res = await deleteSessionsOnServer(
            targets,
            (s) => api('DELETE', `/v1/sessions/${encodeURIComponent(s.id)}`),
            { concurrency: 4, onProgress: ({ done, total }) => setButton($('batch-submit'), null, `正在删除 ${done}/${total}…`, true) },
        );
    } finally {
        batchDelete.busy = false;
        state.deletingBatch = false;
        for (const s of targets) state.deletingIds.delete(s.id);
        renderDeleteButton();
    }

    dialog.close();
    if (res.deleted.length) {
        // Compute orphaned worktrees BEFORE forgetting so any session that failed to delete keeps its worktree protected.
        const byKey = batchDelete.probe?.byKey ?? new Map();
        const worktreesToRemove = wantWorktrees
            ? orphanedWorktrees(res.deleted, state.sessions.values())
                .map((c) => byKey.get(`${c.machineKey}\u0000${c.path}`))
                .filter((entry) => entry?.status === 'existing')
                .map((entry) => entry.worktree)
            : [];
        forgetSessions(res.deleted.map((s) => s.id));
        let worktreeResult = null;
        if (worktreesToRemove.length) {
            notice(`已删除 ${res.deleted.length} 个会话，正在清理 ${worktreesToRemove.length} 个 worktree…`);
            worktreeResult = await cleanUpWorktrees(worktreesToRemove);
        }
        notice(deleteSummary({ deletedCount: res.deleted.length, failedSessions: res.failed, worktreeResult }));
    } else {
        notice(deleteSummary({ deletedCount: 0, failedSessions: res.failed }));
    }
}

// ---------- List menu ----------
// Right-click on a session, a computer, a project/worktree or 已归档. Found
// through the DOM (rows carry data-id), so the list's rendering stays as is.

function markSeen(sessions) {
    let changed = false;
    for (const s of sessions) {
        if (!hasUnseen(s)) continue;
        state.seen[s.id] = s.seq ?? 0;
        changed = true;
    }
    if (changed) { saveSeen(); renderList(); }
}

/** Flag a read session as 完成未读 again, as if its last message were new. */
function markUnread(s) {
    if (!(s.seq > 0)) return;
    state.seen[s.id] = s.seq - 1;
    s.changedAt = 0; // already settled
    saveSeen();
    renderList();
}

async function copyFromMenu(text) {
    if (!(await copyText(text))) notice('复制失败');
}

const sessionsIn = (node) => [...node.querySelectorAll('.row')].map((r) => state.sessions.get(r.dataset.id)).filter(Boolean);
const foldItem = (head) => ({ label: head.getAttribute('aria-expanded') === 'true' ? '收起' : '展开', action: () => head.click() });

function sessionMenu(s) {
    const archived = isArchived(s);
    const special = !!(s.meta.bot || s.meta.task); // bots and tasks have no project to start in
    const projectPath = place(s).projectPath || s.meta.path;
    return [
        { label: '打开', action: () => openSession(s), hidden: s === state.current && !coveredByPage() },
        { label: '标为已读', icon: 'copied', hidden: !hasUnseen(s), action: () => markSeen([s]) },
        { label: '标为未读', icon: 'unread', hidden: archived || hasUnseen(s) || s === state.current || !(s.seq > 0), action: () => markUnread(s) },
        '-',
        { label: '在这个项目新建会话', icon: 'newChat', hidden: special || !projectPath || !s.meta.machineId, action: () => openNewSession(s.meta.machineId, projectPath) },
        { label: '复制目录路径', icon: 'copy', hidden: !s.meta.path, action: () => copyFromMenu(s.meta.path) },
        { label: '复制会话 ID', icon: 'copy', action: () => copyFromMenu(s.id) },
        '-',
        { label: s.resuming ? '正在恢复…' : '恢复会话', icon: 'resume', hidden: !isDisconnected(s) || !resumeAvailability(s, machineOf(s)).show, disabled: s.resuming || !resumeAvailability(s, machineOf(s)).ok, action: () => resumeSession(s) },
        (() => {
            // Until the computers are known, offer it; forkSession checks again with fresh ones.
            const f = forkAvailability(s, machineOf(s) ?? (state.machines ? null : { online: true }));
            return { label: s.forking ? '正在 fork…' : 'Fork 会话', icon: 'fork', hidden: !f.show, disabled: s.forking || !f.ok, action: () => forkSession(s) };
        })(),
        { label: s.archiving ? '正在归档…' : '归档', icon: 'archive', danger: true, hidden: archived, disabled: s.archiving, action: () => archiveSession(s) },
        { label: s.deleting ? '正在删除…' : '删除', icon: 'trash', danger: true, hidden: !canDeleteSession(s), disabled: s.deleting || state.deletingBatch, action: () => deleteSessionFlow(s) },
    ];
}

/** Where a project's (or worktree's) 新建会话 starts: its directory on its computer, or null when unknown. */
function newSessionTarget(sessions, worktree) {
    const first = sessions[0];
    const p = first && place(first);
    const dir = !p ? '' : worktree && p.worktree ? p.projectPath + WORKTREE_MARKER + p.worktree : p.projectPath;
    return dir && first.meta.machineId ? { machineId: first.meta.machineId, dir } : null;
}

function groupMenu(head) {
    const box = head.parentElement;
    const sessions = sessionsIn(box);
    const fold = foldItem(head);
    if (box.classList.contains('archived')) {
        const deletable = archivedSessions().filter(canDeleteSession);
        const monthOld = archivedBefore(deletable, 30);
        return [
            fold,
            '-',
            { label: `清理 30 天前（${monthOld.length}）`, icon: 'trash', danger: true, hidden: !monthOld.length, disabled: state.deletingBatch, action: () => openBatchDelete(30) },
            { label: '批量删除…', icon: 'trash', danger: true, hidden: !deletable.length, disabled: state.deletingBatch, action: () => openBatchDelete() },
        ];
    }
    const read = { label: '全部标为已读', icon: 'copied', hidden: !sessions.some(hasUnseen), action: () => markSeen(sessions) };
    const first = sessions[0];
    if (head.classList.contains('group-head')) {
        // A computer.
        const shown = shownHosts();
        const at = shown.indexOf(box.dataset.key);
        return [
            { label: '在这台电脑上新建会话', icon: 'newChat', hidden: !first?.meta.machineId, action: () => openNewSession(first.meta.machineId) },
            read, '-',
            { label: '上移', icon: 'moveUp', hidden: at <= 0, action: () => placeHost(box.dataset.key, shown[at - 1]) },
            { label: '下移', icon: 'moveDown', hidden: at < 0 || at >= shown.length - 1, action: () => placeHost(box.dataset.key, shown[at + 1], true) },
            fold,
        ];
    }
    // A project or one of its worktrees.
    const p = first && place(first);
    const dir = !p ? '' : box.classList.contains('worktree') && p.worktree ? p.projectPath + WORKTREE_MARKER + p.worktree : p.projectPath;
    const here = newSessionTarget(sessions, box.classList.contains('worktree'));
    return [
        { label: '在这里新建会话', icon: 'newChat', hidden: !here, action: () => openNewSession(here.machineId, here.dir) },
        { label: '复制路径', icon: 'copy', hidden: !dir, action: () => copyFromMenu(dir) },
        read, '-', fold,
    ];
}

$('list').addEventListener('contextmenu', (e) => {
    const r = e.target.closest('.row');
    const s = r && state.sessions.get(r.dataset.id);
    if (s) refreshMachines().catch((err) => console.error(err)); // for 恢复会话 / Fork 会话 next time, if stale now (cached 15s)
    if (s) return openMenu(e, sessionMenu(s), r);
    const head = e.target.closest('.group-head, .tree-head');
    if (head) openMenu(e, groupMenu(head), head);
});

// ---------- New session ----------

const AGENTS = [['claude', 'Claude Code'], ['codex', 'Codex'], ['gemini', 'Gemini'], ['cursor', 'Cursor']];
/** Offered unless the computer says it lacks it; Cursor only when it says it has it (older CLIs do not report it). */
const agentAvailable = (key, available) => key === 'claude' || (key === 'cursor' ? available?.cursor === true : !available || available[key] !== false);
// worktreeChoice: the Worktree option picked by hand since the dialog opened (undefined: none, so the setting's default applies).
const newSession = { machines: [], busy: false, worktrees: null, worktreesFor: null, worktreeTimer: null, worktreeChoice: undefined };
const WT_NEW = '\u0000new'; // the Worktree select's 「新建 worktree」; '' is none, anything else an existing checkout's path

/** The account's machines whose key we can open, online ones first. */
async function loadMachines() {
    const list = await api('GET', '/v1/machines');
    const machines = [];
    for (const raw of list) {
        const dataKey = unwrapDataKey(state.keys, raw.dataEncryptionKey);
        if (!dataKey) continue; // legacy secret-box machines are not supported
        const meta = (raw.metadata && (await decryptJSON(dataKey, raw.metadata))) || {};
        const daemon = raw.daemonState ? await decryptJSON(dataKey, raw.daemonState) : null;
        const online = raw.active && daemon?.status !== 'shutting-down';
        machines.push({ id: raw.id, dataKey, meta, online, activeAt: raw.activeAt ?? 0 });
    }
    return machines.sort((a, b) => Number(b.online) - Number(a.online) || machineName(a).localeCompare(machineName(b), 'zh'));
}

const machineName = (m) => m.meta.displayName || m.meta.host || m.id.slice(0, 8);

/** Paths sessions on this machine ran in, newest first. */
function recentPaths(machineId) {
    const seen = new Map();
    for (const s of state.sessions.values()) {
        if (s.meta.machineId !== machineId || !s.meta.path || s.meta.isSideChat === true) continue;
        const path = place(s).projectPath || s.meta.path;
        seen.set(path, Math.max(seen.get(path) ?? 0, s.updatedAt ?? 0));
    }
    return [...seen.entries()].sort((a, b) => b[1] - a[1]).map(([p]) => p).slice(0, 8);
}

const shortHome = (path, home) => (home && (path === home || path.startsWith(home + '/')) ? '~' + path.slice(home.length) : path);
const expandHome = (path, home) => (home && (path === '~' || path.startsWith('~/')) ? home + path.slice(1) : path);

function renderNewForm(clearError = true) {
    const m = newSession.machines.find((x) => x.id === $('new-machine').value);
    const home = m?.meta.homeDir;
    const recent = $('new-recent');
    recent.replaceChildren(...(m ? recentPaths(m.id) : []).map((path) => {
        const b = el('button', null, shortHome(path, home));
        b.type = 'button';
        b.title = path;
        b.onclick = () => { $('new-dir').value = shortHome(path, home); $('new-dir').focus(); onNewDirChanged(); };
        return b;
    }));
    const agent = $('new-agent');
    const keep = agent.value;
    const available = m?.meta.cliAvailability;
    agent.replaceChildren(...AGENTS
        .filter(([key]) => agentAvailable(key, available))
        .map(([key, name]) => { const o = el('option', null, name); o.value = key; return o; }));
    agent.value = [...agent.options].some((o) => o.value === keep) ? keep : 'claude';
    $('new-submit').disabled = !m || !m.online || newSession.busy;
    if (m && !m.online) $('new-error').textContent = '这台电脑不在线（daemon 没有运行）。';
    else if (clearError) $('new-error').textContent = '';
    renderWorktreeSelect();
    scheduleWorktreeList();
}

/** The 目录 field as an absolute path on the picked machine, or null. */
function typedDirectory(m) {
    const typed = $('new-dir').value.trim();
    if (!m || !typed) return null;
    const directory = expandHome(typed, m.meta.homeDir).replace(/(.)\/+$/, '$1');
    return directory.startsWith('/') || /^[A-Za-z]:[\\/]/.test(directory) ? directory : null;
}

/** A shell command on the machine through its daemon (`bash` RPC); never throws. */
async function machineBash(m, command, cwd) {
    try {
        const r = await machineRpc(m, 'bash', { command, cwd });
        return { success: !!r?.success, stdout: r?.stdout ?? '', stderr: r?.stderr || r?.error || '', exitCode: r?.exitCode ?? -1 };
    } catch (e) {
        return { success: false, stdout: '', stderr: e.message, exitCode: -1 };
    }
}

/**
 * The Worktree select: none, a new one, then the repository's other checkouts
 * once listed. A directory that is itself one of them starts selected on it;
 * otherwise it starts on 设置 › 新建会话's default until something is picked.
 */
function renderWorktreeSelect() {
    const select = $('new-worktree');
    const m = newSession.machines.find((x) => x.id === $('new-machine').value);
    const directory = typedDirectory(m);
    const listed = newSession.worktreesFor === (m && directory && `${m.id}\u0000${repoOf(directory)}`);
    const worktrees = listed ? newSession.worktrees : undefined; // undefined: not listed yet; null: not a git repository
    const option = (value, text, title) => { const o = el('option', null, text); o.value = value; if (title) o.title = title; return o; };
    const fresh = option(WT_NEW, worktrees === null ? '新建 worktree（这个目录不是 git 仓库）' : '新建 worktree');
    fresh.disabled = worktrees === null;
    select.replaceChildren(option('', '不用，直接在这个目录里'), fresh,
        ...(worktrees ?? []).map((w) => option(w.path, `${w.branch}（已有）`, w.path)));
    const values = [...select.options].filter((o) => !o.disabled).map((o) => o.value);
    select.value = worktreeSelection({ values, choice: newSession.worktreeChoice, directory,
        preferNew: readWorktreeDefault(localStorage) === 'new', newValue: WT_NEW });
    $('new-worktree-name').hidden = select.value !== WT_NEW;
}

function onNewDirChanged() {
    renderWorktreeSelect();
    scheduleWorktreeList();
}

/** List the typed directory's worktrees once typing settles. */
function scheduleWorktreeList() {
    clearTimeout(newSession.worktreeTimer);
    const m = newSession.machines.find((x) => x.id === $('new-machine').value);
    const directory = typedDirectory(m);
    const key = m && directory && `${m.id}\u0000${repoOf(directory)}`;
    if (!m?.online || !key || key === newSession.worktreesFor) return;
    newSession.worktreeTimer = setTimeout(async () => {
        const worktrees = await listWorktrees(directory, (command, cwd) => machineBash(m, command, cwd));
        // Still the same machine and directory?
        const now = newSession.machines.find((x) => x.id === $('new-machine').value);
        const nowDir = typedDirectory(now);
        if (!now || !nowDir || `${now.id}\u0000${repoOf(nowDir)}` !== key) return;
        newSession.worktrees = worktrees;
        newSession.worktreesFor = key;
        renderWorktreeSelect();
    }, 400);
}

/** `dir`, when given, fills the 目录 field (for 「在这里新建会话」 in the list's menu). */
async function openNewSession(preferMachineId, dir) {
    const dialog = $('new-session');
    $('new-error').textContent = '';
    $('new-machine').replaceChildren(el('option', null, '正在载入…'));
    $('new-worktree-name').value = '';
    $('new-worktree-name').hidden = true;
    $('new-submit').disabled = true;
    newSession.worktreeChoice = undefined;
    if (!dialog.open) dialog.showModal();
    try {
        newSession.machines = await loadMachines();
    } catch (e) {
        $('new-machine').replaceChildren();
        $('new-error').textContent = `载入电脑列表失败：${e.message}`;
        return;
    }
    const select = $('new-machine');
    select.replaceChildren(...newSession.machines.map((m) => {
        const o = el('option', null, m.online ? machineName(m) : `${machineName(m)}（离线）`);
        o.value = m.id;
        return o;
    }));
    if (newSession.machines.length === 0) {
        $('new-error').textContent = '这个账户下没有电脑。在电脑上运行 happy daemon start 后再试。';
        return;
    }
    const current = state.current;
    const prefer = preferMachineId ?? current?.meta.machineId;
    const preferred = newSession.machines.find((m) => m.id === prefer && m.online) ?? newSession.machines.find((m) => m.online) ?? newSession.machines[0];
    select.value = preferred.id;
    if (dir != null && preferred.id === preferMachineId) $('new-dir').value = shortHome(dir, preferred.meta.homeDir);
    // Start from the open chat's project when it is on that machine.
    else if (!$('new-dir').value && current && current.meta.machineId === preferred.id) {
        $('new-dir').value = shortHome(place(current).projectPath || current.meta.path || '', preferred.meta.homeDir);
    }
    renderNewForm();
    $('new-dir').focus();
}

/** Call one of a machine daemon's RPC methods, encrypted with the machine key. */
async function machineRpc(m, method, params) {
    const sock = await getSocket();
    const r = await sock.timeout(30000).emitWithAck('rpc-call', {
        method: `${m.id}:${method}`,
        params: await encryptJSON(m.dataKey, params),
    });
    if (!r?.ok) throw new Error(r?.error === 'RPC method not available' ? '这台电脑的 daemon 没有响应' : (r?.error || '调用失败'));
    return r.result ? decryptJSON(m.dataKey, r.result) : null;
}

/**
 * The new session once the server lists it (the CLI registers it right after spawning).
 * The socket's new-session push usually lands with the spawn's answer, so the
 * server is only asked once that is late.
 */
async function waitForSession(id) {
    const pause = (ms) => new Promise((r) => setTimeout(r, ms));
    for (let i = 0; i < 6 && socket?.connected; i++) {
        if (state.sessions.has(id)) return state.sessions.get(id);
        await pause(50);
    }
    for (let i = 0; i < 20; i++) {
        if (state.sessions.has(id)) return state.sessions.get(id);
        await syncSessions().catch((e) => console.error(e));
        if (state.sessions.has(id)) return state.sessions.get(id);
        await pause(500);
    }
    return null;
}

async function submitNewSession(e) {
    e.preventDefault();
    const m = newSession.machines.find((x) => x.id === $('new-machine').value);
    const typed = $('new-dir').value.trim();
    if (!m || !typed || newSession.busy) return;
    let directory = typedDirectory(m);
    if (!directory) {
        $('new-error').textContent = '请填绝对路径，或以 ~ 开头的路径。';
        return;
    }
    const worktree = $('new-worktree').value;
    const worktreeName = worktree === WT_NEW ? $('new-worktree-name').value.trim() : '';
    const nameErr = worktreeNameError(worktreeName);
    if (nameErr) {
        $('new-error').textContent = nameErr;
        $('new-worktree-name').focus();
        return;
    }
    newSession.busy = true;
    const button = $('new-submit');
    button.disabled = true;
    button.textContent = '正在启动';
    $('new-error').textContent = '';
    let made = null;
    try {
        if (worktree === WT_NEW) {
            button.textContent = '正在建 worktree';
            made = await createWorktree(directory, (command, cwd) => machineBash(m, command, cwd), Math.random,
                { windows: m.meta.platform === 'win32', name: worktreeName });
            directory = made.path;
            newSession.worktreesFor = null; // the list has one more now
            button.textContent = '正在启动';
        } else if (worktree) {
            directory = worktree;
        }
        const params = { type: 'spawn-in-directory', directory, approvedNewDirectoryCreation: false, agent: $('new-agent').value };
        let r = await machineRpc(m, 'spawn-happy-session', params);
        if (r?.type === 'requestToApproveDirectoryCreation') {
            if (!confirm(`${r.directory} 不存在，要在这台电脑上创建它吗？`)) return;
            r = await machineRpc(m, 'spawn-happy-session', { ...params, approvedNewDirectoryCreation: true });
        }
        if (r?.type === 'error' || typeof r?.error === 'string') { // a daemon handler that throws answers { error }
            const why = r.errorMessage || r.message || r.error || '启动失败';
            // The daemon gives a new CLI 15s to register; a stalled request to the server is the usual cause.
            throw new Error(/webhook timeout/i.test(why) ? '电脑上的 happy 15 秒内没有启动好（通常是它连服务器卡住了），再试一次' : why);
        }
        if (r?.type !== 'success' || !r.sessionId) throw new Error('电脑返回了无法识别的结果');
        button.textContent = '正在打开';
        const s = await waitForSession(r.sessionId);
        $('new-session').close();
        $('new-dir').value = '';
        $('new-worktree-name').value = '';
        newSession.worktreeChoice = undefined;
        if (s) openSession(s); else notice('会话已启动，稍后会出现在列表里。');
    } catch (err) {
        $('new-error').textContent = made
            ? `worktree ${made.branch} 已经建好（${shortHome(made.path, m.meta.homeDir)}），但会话没有启动成功：${err.message}`
            : `没有启动成功：${err.message}`;
    } finally {
        newSession.busy = false;
        button.textContent = '开始';
        renderNewForm(false);
    }
}

// ---------- Boot ----------

function autosize() {
    const input = $('input');
    input.style.height = 'auto';
    input.style.height = input.scrollHeight + 'px';
}

async function showApp() {
    $('login').hidden = true;
    $('app').hidden = false;
    $('messages').replaceChildren(el('p', 'placeholder', '从左边选一个会话。'));
    renderHead();
    try {
        await syncSessions();
        openFirstSession();
    } catch (e) {
        notice(e.message);
    }
    connectSocket();
    clearInterval(state.listTimer);
    state.listTimer = setInterval(() => syncSessions().catch((e) => console.error(e)), 30000);
}

/** On arrival, go straight to the first unread session in list order, else the first one. */
function openFirstSession() {
    if (state.current || coveredByPage()) return;
    const sessions = liveSessions();
    const s = sessions.find(hasUnseen) ?? sessions[0]; // on arrival: whether it still works is not known yet
    if (s) openSession(s);
}

// ---------- Sidebar width ----------
// Dragged by the handle between the list and the chat; kept per browser.

const SIDE_DEFAULT = 300;
const SIDE_MIN = 220;
const sideMax = () => Math.max(SIDE_MIN, Math.min(640, window.innerWidth - 360));

function setSideWidth(px, save = true) {
    const w = Math.round(Math.min(sideMax(), Math.max(SIDE_MIN, px)));
    $('app').style.setProperty('--side-width', `${w}px`);
    $('resizer').setAttribute('aria-valuenow', String(w));
    if (save) {
        if (w === SIDE_DEFAULT) localStorage.removeItem('happy.sideWidth');
        else localStorage.setItem('happy.sideWidth', String(w));
    }
}

function savedSideWidth() {
    return Number(localStorage.getItem('happy.sideWidth')) || SIDE_DEFAULT;
}

function initResizer() {
    const handle = $('resizer');
    handle.setAttribute('aria-valuemin', String(SIDE_MIN));
    setSideWidth(savedSideWidth(), false);
    handle.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        handle.setPointerCapture(e.pointerId);
        const left = document.querySelector('aside').getBoundingClientRect().left;
        document.body.classList.add('resizing');
        const move = (ev) => setSideWidth(ev.clientX - left, false);
        const up = (ev) => {
            handle.removeEventListener('pointermove', move);
            handle.removeEventListener('pointerup', up);
            handle.removeEventListener('pointercancel', up);
            document.body.classList.remove('resizing');
            setSideWidth(ev.clientX - left);
        };
        handle.addEventListener('pointermove', move);
        handle.addEventListener('pointerup', up);
        handle.addEventListener('pointercancel', up);
    });
    handle.addEventListener('dblclick', () => setSideWidth(SIDE_DEFAULT));
    handle.addEventListener('keydown', (e) => {
        const step = e.shiftKey ? 64 : 16;
        const now = Number(handle.getAttribute('aria-valuenow')) || SIDE_DEFAULT;
        if (e.key === 'ArrowLeft') setSideWidth(now - step);
        else if (e.key === 'ArrowRight') setSideWidth(now + step);
        else if (e.key === 'Home') setSideWidth(SIDE_MIN);
        else if (e.key === 'End') setSideWidth(sideMax());
        else return;
        e.preventDefault();
    });
    // A narrower window clamps the width without forgetting the saved one.
    window.addEventListener('resize', () => {
        handle.setAttribute('aria-valuemax', String(sideMax()));
        setSideWidth(savedSideWidth(), false);
    });
    handle.setAttribute('aria-valuemax', String(sideMax()));
}
initResizer();

/** Hide or show the sidebar (wide screens only; on phones the list is its own page). */
function setSideCollapsed(collapsed) {
    document.body.classList.toggle('side-collapsed', collapsed);
    $('side-expand').hidden = !collapsed;
    if (collapsed) localStorage.setItem('happy.sideCollapsed', '1'); else localStorage.removeItem('happy.sideCollapsed');
}
setButton($('side-collapse'), 'sideClose', '');
setButton($('side-expand'), 'sideOpen', '');
$('side-collapse').onclick = () => { setSideCollapsed(true); $('side-expand').focus(); };
$('side-expand').onclick = () => { setSideCollapsed(false); $('side-collapse').focus(); };
document.addEventListener('keydown', (e) => {
    if (e.key.toLowerCase() !== 'b' || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
    if ($('app').hidden || window.matchMedia('(max-width: 760px)').matches) return;
    e.preventDefault();
    setSideCollapsed(!document.body.classList.contains('side-collapsed'));
});
setSideCollapsed(localStorage.getItem('happy.sideCollapsed') === '1');

// Reset times pass while a chat sits open.
setInterval(renderUsage, 60000);

// One clock for the running turn of the open chat.
setInterval(() => {
    const thread = state.current && state.threads.get(state.current.id);
    if (thread?.newest?.el.classList.contains('running')) tickTurn(thread.newest, true);
    if (state.thinkingNode?.parentElement === thread?.el) tickBackground();
    tickSubagentPanel();
    markSubagentRows(thread);
    if (thread?.awaiting && !awaiting(thread)) { thread.awaiting = null; renderThinking(); }
}, 1000);

setButton($('new-open'), 'newChat', '');
setButton($('logout'), 'logout', '退出登录');
setButton($('settings-open'), 'settings', '');
setButton($('settings-back'), 'back', '返回');
setButton($('usage-open'), 'usage', '');
setButton($('usage-back'), 'back', '返回');
$('subagent-close').innerHTML = iconSvg('close');
$('subagent-icon').innerHTML = iconSvg('agent');
setButton($('back'), 'back', '返回');
setButton($('archive'), 'archive', '归档');
setButton($('delete-session'), 'trash', '删除');
setButton($('attach'), 'image', '');
setButton($('send'), 'send', '发送');
setButton($('stop'), 'stop', '停止');
$('stop').onclick = stopCurrent;

$('server').value = state.server;
$('login-secret').onclick = loginWithSecret;
$('login-qr').onclick = loginWithQR;
$('logout').onclick = () => { closeSettings(); logout(); };
$('settings-open').onclick = openSettings;
$('settings-back').onclick = closeSettings;
$('usage-open').onclick = openUsage;
$('usage-back').onclick = closeUsage;
bindUsageHeatmap();
$('brand-input').addEventListener('input', () => {
    const name = $('brand-input').value.trim();
    if (name) localStorage.setItem('happy.brand', name); else localStorage.removeItem('happy.brand');
    applyBrand();
});
$('brand-input').addEventListener('change', settingsSaved);
for (const radio of document.querySelectorAll('input[name="worktree-default"]')) {
    radio.addEventListener('change', () => { if (radio.checked) { setWorktreeDefault(localStorage, radio.value); settingsSaved(); } });
}
$('wallpaper-file').onchange = () => { pickWallpaperFile($('wallpaper-file').files[0]); $('wallpaper-file').value = ''; };
$('wallpaper-change').onclick = () => $('wallpaper-file').click();
$('wallpaper-remove').onclick = () => { removeWallpaperImage(localStorage); wallpaperChanged(); };
$('wallpaper-fade').addEventListener('input', () => {
    setWallpaperFade(localStorage, Number($('wallpaper-fade').value));
    applyWallpaper();
    $('wallpaper-fade-value').textContent = `${Math.round(Number($('wallpaper-fade').value) * 100)}%`;
});
$('wallpaper-fade').addEventListener('change', settingsSaved);
$('notify-toggle').addEventListener('change', async () => {
    const result = await setNotifications($('notify-toggle').checked);
    renderNotifySetting(result);
    if (result === 'on' || result === 'off') settingsSaved();
});
$('notify-test').onclick = () => {
    if (testNotification() !== 'failed') return;
    $('notify-hint').textContent = '浏览器没能发出测试通知。看看系统设置里有没有允许这个浏览器发通知。';
    $('notify-hint').classList.add('warn');
};
$('notify-sound').addEventListener('change', () => {
    setNotifySound($('notify-sound').checked);
    settingsSaved();
});
applyBrand();
const effects = createEffects({ main: document.querySelector('main') });
// A click on an empty spot of the chat (not on a message, control or page) gets the skin's small surprise.
// 'click', not 'pointerdown': a touch that starts a scroll on an empty spot is not a click.
document.querySelector('main').addEventListener('click', (e) => {
    if (e.button !== 0 || e.target.closest('button, a, input, textarea, select, label, .msg, .turn, #composer, #chat-head, #links, #ask, #readonly, #settings-page, #usage-page')) return;
    effects.click(e.clientX, e.clientY);
});
applySkin(); // applies the wallpaper too, veiled in the skin's colors
applyStickers();
$('sticker-file').onchange = () => { pickStickerFile($('sticker-file').files[0]); $('sticker-file').value = ''; };
// 旷野 follows the clock: look again every minute, and re-apply only when the time of day turns.
setInterval(() => { if (timeOfDay(new Date()) !== state.skinTime) applySkin(); }, 60_000);
// Reduce motion switched on or off in the system: the default motion follows at once (a motion picked by hand stays).
window.matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', () => { applySkin(); if (document.body.classList.contains('in-settings')) renderSkinSetting(); });
for (const radio of document.querySelectorAll('input[name="skin-motion"]')) {
    radio.addEventListener('change', () => { setMotion(localStorage, radio.value); applySkin(); settingsSaved(); });
}
$('skin-gun').addEventListener('change', () => { setGun(localStorage, $('skin-gun').checked); applySkin(); settingsSaved(); });
applyChatScale();
document.addEventListener('visibilitychange', () => markRead(state.current));
window.addEventListener('focus', () => markRead(state.current));

// ---------- Mac app ----------
// Menu commands and notification clicks from desktop/ (no-ops in a browser).
if (desktop.platform === 'darwin') {
    document.body.classList.add('desktop-mac');
    // As in Finder: with the window in the background the sidebar selection turns grey.
    const inactive = () => document.body.classList.toggle('window-inactive', !document.hasFocus());
    window.addEventListener('focus', inactive);
    window.addEventListener('blur', inactive);
    inactive();
}
desktop.onCommand((name) => {
    if (name === 'find') openFind();
    else if (name === 'find-selection') openFind(String(window.getSelection() ?? ''));
    else if (name === 'find-next' || name === 'find-previous') stepFind(name === 'find-next' ? 'next' : 'prev');
    if ($('app').hidden) return; // signed out: nothing to act on
    if (name === 'new-session') openNewSession();
    else if (name === 'settings') openSettings();
    else if (name === 'toggle-sidebar') setSideCollapsed(!document.body.classList.contains('side-collapsed'));
});
// ⌘F / ⌘G / ⇧⌘G / ⌘E from the Mac app's 编辑 › 查找 menu (find.js). A browser keeps its own find bar.
const finder = createFinder(document.body, $('find-bar'));
let findWatch = null;
let findTimer = null;
$('find-prev').innerHTML = iconSvg('findPrev');
$('find-next').innerHTML = iconSvg('findNext');
$('find-close').innerHTML = iconSvg('close');

function showFindState({ label }) {
    $('find-count').textContent = label;
}

function openFind(text) {
    const bar = $('find-bar');
    const input = $('find-input');
    if (text) input.value = text.split('\n')[0].slice(0, 200);
    bar.hidden = false;
    input.focus();
    input.select();
    showFindState(finder.search(input.value));
    if (!findWatch) {
        // Messages keep arriving while find is open: recount, keep the place.
        findWatch = new MutationObserver((records) => {
            if (records.every((r) => bar.contains(r.target))) return; // its own counter
            clearTimeout(findTimer);
            findTimer = setTimeout(() => showFindState(finder.refresh()), 250);
        });
        findWatch.observe(document.body, { childList: true, subtree: true, characterData: true });
    }
}

function stepFind(dir) {
    if ($('find-bar').hidden) { openFind(); return; } // reopening lands on the first match, like a browser
    showFindState(finder.step(dir));
}

function closeFind() {
    $('find-bar').hidden = true;
    findWatch?.disconnect();
    findWatch = null;
    clearTimeout(findTimer);
    finder.clear();
}

$('find-input').addEventListener('input', () => showFindState(finder.search($('find-input').value)));
$('find-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); stepFind(e.shiftKey ? 'prev' : 'next'); }
    else if (e.key === 'Escape') { e.preventDefault(); closeFind(); }
});
$('find-prev').onclick = () => stepFind('prev');
$('find-next').onclick = () => stepFind('next');
$('find-close').onclick = () => closeFind();

desktop.onOpenSession((id) => {
    const s = state.sessions.get(id);
    if (s) openSession(s);
});
$('new-open').onclick = () => openNewSession();
$('new-form').addEventListener('submit', submitNewSession);
$('new-cancel').onclick = () => $('new-session').close();
$('new-machine').onchange = () => { $('new-dir').value = ''; newSession.worktreeChoice = undefined; renderNewForm(); };
$('new-worktree').addEventListener('change', () => {
    newSession.worktreeChoice = $('new-worktree').value;
    $('new-worktree-name').hidden = $('new-worktree').value !== WT_NEW;
});
$('new-dir').addEventListener('input', () => onNewDirChanged());
$('archive').onclick = archiveCurrent;
$('archive-cancel').onclick = () => $('archive-dialog').close();
$('delete-session').onclick = deleteCurrent;
$('delete-cancel').onclick = () => $('delete-dialog').close();
$('batch-cancel').onclick = () => { if (!batchDelete.busy) $('batch-delete-dialog').close(); };
$('batch-delete-dialog').addEventListener('cancel', (e) => { if (batchDelete.busy) e.preventDefault(); });
$('batch-worktree').addEventListener('change', () => { batchDelete.wtTouched = true; });
$('batch-delete-form').addEventListener('submit', submitBatchDelete);
$('resume').onclick = () => resumeSession(state.current);
$('send').onclick = () => send();
$('attach').onclick = () => $('file').click();
$('file').onchange = () => { addImages([...$('file').files]); $('file').value = ''; };
$('input').addEventListener('keyup', (e) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'Home' || e.key === 'End') renderSlash();
});
$('input').addEventListener('paste', (e) => {
    const files = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/'));
    if (files.length) { e.preventDefault(); addImages(files); }
});
for (const type of ['dragenter', 'dragover']) {
    $('composer').addEventListener(type, (e) => {
        if (![...(e.dataTransfer?.types ?? [])].includes('Files')) return;
        e.preventDefault();
        $('composer').classList.add('dropping');
    });
}
$('composer').addEventListener('dragleave', (e) => {
    if (!$('composer').contains(e.relatedTarget)) $('composer').classList.remove('dropping');
});
$('composer').addEventListener('drop', (e) => {
    $('composer').classList.remove('dropping');
    if (!e.dataTransfer?.files?.length) return;
    e.preventDefault();
    addImages([...e.dataTransfer.files]);
});
$('model').onfocus = () => refreshCodexModels(state.current);
$('model').onpointerdown = $('model').onfocus;
$('model').onchange = () => {
    const s = state.current;
    if (!s) return;
    const key = $('model').value;
    if (key) localStorage.setItem(`happy.model.${s.id}`, key); else localStorage.removeItem(`happy.model.${s.id}`);
    renderEffortPicker(); // levels depend on the model
};
$('effort').onchange = () => {
    const s = state.current;
    if (!s) return;
    const level = $('effort').value;
    if (level) localStorage.setItem(`happy.effort.${s.id}`, level); else localStorage.removeItem(`happy.effort.${s.id}`);
};
$('permission').onchange = () => {
    const s = state.current;
    if (!s) return;
    setChosenPermission(s, $('permission').value);
    renderPermissionPicker();
};
$('back').onclick = () => document.body.classList.remove('in-chat');
$('input').addEventListener('input', () => { autosize(); renderSlash(); renderActions(); });
$('input').addEventListener('click', renderSlash);
$('input').addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== $('input')) hideSlash(); }, 0));
handleCopyClicks($('scroll'));
// File links in agent text (see markdown.js): the file is on the agent's machine, so copy its path.
async function copyPathLink(e) {
    const link = e.target.closest?.('.path-link');
    if (!link || (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault();
    e.stopPropagation(); // e.g. don't toggle a folded turn
    if (!(await copyText(link.dataset.path))) { notice('复制失败'); return; }
    clearTimeout(link._reset);
    link.classList.add('copied');
    link._reset = setTimeout(() => link.classList.remove('copied'), 1500);
}
$('scroll').addEventListener('click', copyPathLink);
$('scroll').addEventListener('keydown', copyPathLink);
$('scroll').addEventListener('click', (e) => {
    const option = e.target.closest?.('.md-option');
    if (!option) return;
    e.preventDefault();
    e.stopPropagation(); // e.g. don't toggle a folded turn
    if (state.current && isArchived(state.current)) { notice('会话已归档，不能再发消息'); return; }
    send(option.dataset.option);
});
$('scroll').addEventListener('scroll', () => {
    const s = state.current;
    const thread = s && state.threads.get(s.id);
    if (thread?.hasOlder && $('scroll').scrollTop < 300) loadOlder(s, thread).catch((e) => console.error(e));
}, { passive: true });
$('input').addEventListener('keydown', (e) => {
    // Keys that confirm an IME candidate (pinyin etc.) must not send or pick.
    if (e.isComposing || e.keyCode === 229) return;
    if (slashKey(e)) { e.preventDefault(); return; }
    if (historyKey(e)) { e.preventDefault(); return; }
    if (e.key !== 'Enter' || e.shiftKey) return; // Shift+Enter: newline
    e.preventDefault();
    send();
});
$('insecure').hidden = window.isSecureContext;

const saved = localStorage.getItem('happy.secret');
if (saved && state.token) {
    accountKeys(unb64(saved)).then((keys) => { state.keys = keys; showApp(); });
}
