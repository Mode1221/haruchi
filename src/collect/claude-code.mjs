// Claude Code 가 이 컴퓨터에 남긴 대화 기록(~/.claude/projects/*/*.jsonl)을 읽는다.
// 파일이 수백 MB 를 넘기도 해서 한 줄씩 흘려 읽고, 그날 것이 아닌 줄은 풀어 보지 않는다.
import { createReadStream, existsSync, readdirSync, statSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { basename, join, resolve } from 'node:path';
import { homedir } from 'node:os';

const ROOT = process.env.CLAUDE_CONFIG_DIR
  ? join(process.env.CLAUDE_CONFIG_DIR, 'projects')
  : join(homedir(), '.claude', 'projects');

const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
// 사람이 친 말이 아닌 것: 알림, 명령 출력, 다른 에이전트나 다른 세션이 보낸 글, 이어 붙인 요약.
const SKIP_START = /^(<task-notification|<command-name|<command-message|<local-command|<user-prompt-submit-hook|<bash-|<side-sessions-event|<ci-monitor-event|<agent-message|<cross-session-message|<teammate-message|This session is being continued|\[Request interrupted|Caveat:)/;

const clip = (s, n) => (s.length > n ? s.slice(0, n).trimEnd() + '…' : s);

// 사람이 친 말만 남긴다. 도구 결과와 시스템이 끼워 넣은 글은 뺀다.
export function cleanPrompt(raw) {
  let s;
  if (typeof raw === 'string') s = raw;
  else if (Array.isArray(raw)) {
    if (raw.some((b) => b?.type === 'tool_result')) return null;
    s = raw.map((b) => (b?.type === 'text' ? b.text : b?.type === 'image' ? '[이미지]' : '')).join('\n');
  } else return null;
  s = s
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '')
    .replace(/<pasted_content[^>]*>[\s\S]*?<\/pasted_content[^>]*>/g, '[붙여 넣은 글]')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (!s || SKIP_START.test(s)) return null;
  return s;
}

function utcDates(start, end) {
  const out = new Set();
  // 기록의 시각은 UTC 라서, 이 컴퓨터 시간대의 하루는 UTC 날짜 둘에 걸친다.
  for (let t = start.getTime(); ; t += 43200e3) {
    const c = Math.min(t, end.getTime());
    out.add(new Date(c).toISOString().slice(0, 10));
    if (c >= end.getTime()) break;
  }
  return [...out].map((d) => `"timestamp":"${d}`);
}

async function readSession(file, startMs, endMs, needles) {
  const s = {
    id: basename(file, '.jsonl'), title: '', cwd: '', branch: '', entry: '',
    first: 0, last: 0, prompts: [], files: new Set(), commits: 0, tools: 0, models: new Set(),
  };
  const seen = new Set();
  let cur = null;
  const addPrompt = (t, text) => {
    const key = text.slice(0, 200);
    if (seen.has(key)) return;
    seen.add(key);
    cur = { t, text: clip(text, 700), answer: '' };
    s.prompts.push(cur);
  };
  const rl = createInterface({ input: createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity });
  for await (const line of rl) {
    if (line.startsWith('{"type":"')) {
      // 메시지가 아닌 줄. 제목과 대기열에 넣은 말만 쓴다.
      if (line.startsWith('{"type":"custom-title"')) { try { s.title = JSON.parse(line).customTitle || s.title; } catch { /* 깨진 줄 */ } }
      else if (line.startsWith('{"type":"summary"') && !s.title) { try { s.title = JSON.parse(line).summary || ''; } catch { /* 깨진 줄 */ } }
      else if (line.startsWith('{"type":"queue-operation"') && needles.some((n) => line.includes(n))) {
        try {
          const o = JSON.parse(line);
          const t = Date.parse(o.timestamp);
          if (o.operation === 'enqueue' && t >= startMs && t < endMs) { const p = cleanPrompt(o.content); if (p) addPrompt(t, p); }
        } catch { /* 깨진 줄 */ }
      }
      continue;
    }
    if (!needles.some((n) => line.includes(n))) continue;
    let o;
    try { o = JSON.parse(line); } catch { continue; }
    if (o.isSidechain || (o.type !== 'user' && o.type !== 'assistant')) continue;
    const t = Date.parse(o.timestamp);
    if (!(t >= startMs && t < endMs)) continue;
    if (!s.first) s.first = t;
    s.last = t;
    if (o.cwd) s.cwd = o.cwd;
    if (o.gitBranch) s.branch = o.gitBranch;
    if (o.entrypoint) s.entry = o.entrypoint;
    if (o.type === 'user') {
      if (o.isCompactSummary || o.isMeta) continue;
      const p = cleanPrompt(o.message?.content);
      if (p) addPrompt(t, p);
      continue;
    }
    if (o.message?.model) s.models.add(o.message.model);
    for (const b of o.message?.content ?? []) {
      if (b?.type === 'text' && b.text?.trim() && cur) cur.answer = clip(b.text.trim(), 700);
      else if (b?.type === 'tool_use') {
        s.tools++;
        const inp = b.input ?? {};
        if (EDIT_TOOLS.has(b.name) && typeof inp.file_path === 'string') s.files.add(inp.file_path);
        if ((b.name === 'Bash' || b.name === 'PowerShell') && /\bgit\b[^\n|;&]*\bcommit\b/.test(inp.command ?? '')) s.commits++;
      }
    }
  }
  return s;
}

export async function collectClaudeCode({ start, end, ignoreCwdUnder = [] }) {
  if (!existsSync(ROOT)) return { available: false, sessions: [] };
  const startMs = start.getTime();
  const endMs = end.getTime();
  const needles = utcDates(start, end);
  const files = [];
  for (const dir of readdirSync(ROOT, { withFileTypes: true })) {
    if (!dir.isDirectory()) continue;
    const p = join(ROOT, dir.name);
    let names = [];
    try { names = readdirSync(p); } catch { continue; }
    for (const f of names) {
      if (!f.endsWith('.jsonl')) continue;
      const full = join(p, f);
      let st;
      try { st = statSync(full); } catch { continue; }
      if (st.mtimeMs < startMs) continue; // 그날 이후로 바뀐 적 없는 파일
      files.push(full);
    }
  }
  const ignore = ignoreCwdUnder.map((d) => resolve(d).toLowerCase());
  const byId = new Map();
  for (const f of files) {
    const s = await readSession(f, startMs, endMs, needles);
    if (!s.first || (!s.prompts.length && !s.files.size)) continue;
    if (s.cwd && ignore.some((d) => resolve(s.cwd).toLowerCase().startsWith(d))) continue; // 정리용으로 띄운 세션은 뺀다
    // 작업 폴더를 옮긴 세션은 같은 이름의 파일이 두 곳에 생긴다. 하나로 합친다.
    const prev = byId.get(s.id);
    if (!prev) { byId.set(s.id, s); continue; }
    const later = s.last >= prev.last ? s : prev;
    prev.prompts.push(...s.prompts);
    for (const p of s.files) prev.files.add(p);
    for (const m of s.models) prev.models.add(m);
    Object.assign(prev, { title: later.title || prev.title, cwd: later.cwd || prev.cwd, branch: later.branch || prev.branch, first: Math.min(prev.first, s.first), last: Math.max(prev.last, s.last), commits: Math.max(prev.commits, s.commits), tools: Math.max(prev.tools, s.tools) });
  }
  // 갈라 낸 세션(fork)은 갈라지기 전 대화를 그대로 들고 있다. 같은 시각의 같은 말은 한 번만 센다.
  const list = [...byId.values()].sort((a, b) => a.first - b.first || b.prompts.length - a.prompts.length);
  // 같은 말이라도 기록되는 시각이 파일마다 조금 달라서(대기열에 넣은 때와 처리한 때), 5분 안이면 같은 말로 본다.
  const said = new Map();
  const dup = (p) => {
    const k = p.text.slice(0, 160);
    const times = said.get(k) ?? [];
    if (times.some((t) => Math.abs(t - p.t) < 5 * 60e3)) return true;
    times.push(p.t); said.set(k, times);
    return false;
  };
  const sessions = [];
  for (const s of list) {
    const had = s.prompts.length;
    s.prompts = s.prompts.filter((p) => !dup(p)).sort((a, b) => a.t - b.t);
    if (had && !s.prompts.length) continue;
    sessions.push({ ...s, files: [...s.files], models: [...s.models] });
  }
  return { available: true, sessions };
}
