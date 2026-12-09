// Claude Code 가 이 컴퓨터에 남긴 대화 기록(~/.claude/projects/*/*.jsonl)을 읽는다.
// 파일이 수백 MB 를 넘기도 해서 조각으로 흘려 읽고, 그날 것이 아닌 줄은 글자로 풀지도 않는다.
// 한 번 읽은 데까지는 자리를 적어 두고, 다음에는 그 뒤에 덧붙은 부분만 읽는다.
import { createReadStream, existsSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { ensureDirs } from '../config.mjs';
import { redact } from '../redact.mjs';
import { cacheOf } from '../store.mjs';
import { actsOf, claimsOf, isCode, outcome, skipsTest } from './acts.mjs';

const ROOT = process.env.CLAUDE_CONFIG_DIR
  ? join(process.env.CLAUDE_CONFIG_DIR, 'projects')
  : join(homedir(), '.claude', 'projects');

const CACHE_VERSION = 6;
// git commit 을 돌린 명령의 결과에 찍힌 16진수 낱말("[main 1a2b3c4] 제목", "6909efe..78f1793", rev-parse 가 찍은 번호).
// 그날 커밋 번호와 앞자리가 맞는 것만 나중에 쓰므로, 여기서는 후보를 모아 두기만 한다.
const HEX = /\b[0-9a-f]{7,40}\b/g;
const textOf = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((b) => (b?.type === 'text' ? b.text : '')).join('\n') : '');
const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
// 사람이 친 말이 아닌 것: 알림, 명령 출력, 다른 에이전트나 다른 세션이 보낸 글, 이어 붙인 요약.
const SKIP_START = /^(<task-notification|<command-name|<command-message|<local-command|<user-prompt-submit-hook|<bash-|<side-sessions-event|<ci-monitor-event|<agent-message|<cross-session-message|<teammate-message|This session is being continued|\[Request interrupted|\[SYSTEM NOTIFICATION|Caveat:)/;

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

export function utcDates(start, end, asText = false) {
  const out = new Set();
  // 기록의 시각은 UTC 라서, 이 컴퓨터 시간대의 하루는 UTC 날짜 둘에 걸친다.
  for (let t = start.getTime(); ; t += 43200e3) {
    const c = Math.min(t, end.getTime());
    out.add(new Date(c).toISOString().slice(0, 10));
    if (c >= end.getTime()) break;
  }
  return [...out].map((d) => (asText ? `"timestamp":"${d}` : Buffer.from(`"timestamp":"${d}`)));
}

export const blank = (file) => ({
  id: basename(file, '.jsonl'), title: '', cwd: '', branch: '', entry: '',
  first: 0, last: 0, prompts: [], files: [], commits: 0, tools: 0, models: [], seen: [], cur: -1, pend: [], z: {},
});
// 지시 하나에 붙는 것: e 그 지시로 일한 마지막 시각, f 그때 고친 파일(세션 files 의 순번),
// w 그 지시로 일한 구간들([시작, 끝]), c git commit 을 돌린 때([시작, 끝]), h 그 결과에 찍힌 커밋 번호 후보,
// x 돌린 명령과 결과(시험, 푸시, 배포, 되돌릴 수 없는 명령 등), q 끝난 일로 말한 것, g 다른 에이전트에게 맡겼는지.

const META = Buffer.from('{"type":"');
const TITLE = Buffer.from('{"type":"custom-title"');
const SUMMARY = Buffer.from('{"type":"summary"');
const QUEUE = Buffer.from('{"type":"queue-operation"');
const starts = (buf, head) => buf.length >= head.length && buf.compare(head, 0, head.length, 0, head.length) === 0;

// 지시 하나로 일한 구간을 잇는다. 5분 넘게 아무 일도 없었으면(오래 걸리는 명령, 허락 기다림) 끊고 새 구간으로 센다.
const IDLE = 5 * 60e3;
function work(p, t) {
  p.e = Math.max(p.e ?? 0, t);
  const w = (p.w ??= [[p.t, p.t]]);
  const last = w.at(-1);
  if (t <= last[1]) return;
  if (t - last[1] <= IDLE) last[1] = t;
  else if (w.length < 30) w.push([t, t]);
}

// 그 지시로 돌린 명령과 결과를 남긴다: [종류, 성공 1/실패 0, 시각, 덧붙일 것]. 종류는 acts.mjs 에 적혀 있다.
const act = (p, ev) => { if ((p.x ??= []).length < 60) p.x.push(ev); };

// 줄 하나를 상태에 반영한다. 줄은 아직 바이트 그대로다.
export function feed(s, buf, startMs, endMs, needles) {
  const addPrompt = (t, text) => {
    const key = text.slice(0, 200);
    // 대기열에 넣었던 말이 처리될 때 한 번 더 나온다. 그 뒤의 일은 그 말에 붙인다(오래전의 같은 말이면 그대로 둔다).
    const at = s.seen.indexOf(key);
    if (at >= 0) { if (at >= s.prompts.length - 3) s.cur = at; return; }
    s.seen.push(key);
    s.prompts.push({ t, text: redact(clip(text, 700)), answer: '' }); // 저장 전에 열쇠 값과 연락처를 지운다
    s.cur = s.prompts.length - 1;
  };
  const hit = () => needles.some((n) => buf.includes(n));
  if (starts(buf, META)) {
    // 메시지가 아닌 줄. 제목과 대기열에 넣은 말만 쓴다.
    if (starts(buf, TITLE)) { try { s.title = redact(JSON.parse(buf.toString('utf8')).customTitle || s.title); } catch { /* 깨진 줄 */ } }
    else if (starts(buf, SUMMARY) && !s.title) { try { s.title = redact(JSON.parse(buf.toString('utf8')).summary || ''); } catch { /* 깨진 줄 */ } }
    else if (starts(buf, QUEUE) && hit()) {
      try {
        const o = JSON.parse(buf.toString('utf8'));
        const t = Date.parse(o.timestamp);
        if (o.operation === 'enqueue' && t >= startMs && t < endMs) { const p = cleanPrompt(o.content); if (p) addPrompt(t, p); }
      } catch { /* 깨진 줄 */ }
    }
    return;
  }
  if (!hit()) return;
  let o;
  try { o = JSON.parse(buf.toString('utf8')); } catch { return; }
  if (o.isSidechain || (o.type !== 'user' && o.type !== 'assistant')) return;
  const t = Date.parse(o.timestamp);
  if (!(t >= startMs && t < endMs)) return;
  if (!s.first) s.first = t;
  s.last = t;
  if (o.cwd) s.cwd = o.cwd;
  if (o.gitBranch) s.branch = o.gitBranch;
  if (o.entrypoint) s.entry = o.entrypoint;
  if (o.type === 'user') {
    if (o.isCompactSummary || o.isMeta) return;
    const body = o.message?.content;
    if (Array.isArray(body) && s.pend?.length) {
      // 방금 돌린 git commit 의 결과에서 커밋 번호를 읽는다.
      for (const b of body) {
        if (b?.type !== 'tool_result') continue;
        const ran = s.pend.find((x) => x.id === b.tool_use_id);
        if (!ran) continue;
        s.pend = s.pend.filter((x) => x !== ran);
        if (s.cur < 0) continue;
        const p = s.prompts[s.cur];
        const all = textOf(b.content);
        const text = all.length > 20000 ? all.slice(0, 4000) + '\n' + all.slice(-16000) : all; // 시험 결과는 끝에 찍힌다
        for (const a of ran.acts ?? [{ k: 'c' }]) {
          if (a.k !== 'c') { const ok = outcome(a.k, !!b.is_error, text); act(p, [a.k, ok, t, ...(a.s ? [a.s] : [])]); (s.z ??= {})[a.k] = [t, ok]; continue; }
          if ((p.c ??= []).length < 40) p.c.push([ran.t, t]);
          for (const m of text.matchAll(HEX)) {
            const h = m[0].slice(0, 12);
            if (/[a-f]/.test(h) && /\d/.test(h) && (p.h ??= []).length < 40 && !p.h.includes(h)) p.h.push(h);
          }
        }
      }
    }
    const p = cleanPrompt(body);
    if (p) addPrompt(t, p);
    else if (s.cur >= 0) work(s.prompts[s.cur], t); // 도구 결과가 돌아온 때까지는 그 지시로 일한 것이다
    return;
  }
  if (o.message?.model && !s.models.includes(o.message.model)) s.models.push(o.message.model);
  if (s.cur >= 0) work(s.prompts[s.cur], t);
  for (const b of o.message?.content ?? []) {
    if (b?.type === 'text' && b.text?.trim() && s.cur >= 0) {
      const p = s.prompts[s.cur];
      p.answer = redact(clip(b.text.trim(), 700));
      // 끝난 일로 말한 것을, 그때까지 이 세션이 돌린 명령과 함께 적어 둔다: [종류, 말한 때, 그 말, 그 명령을 마지막으로 돌린 때, 그 결과, 마지막으로 코드를 고친 때, 마지막으로 다른 에이전트에게 맡긴 때]
      for (const c of claimsOf(b.text)) { const ev = s.z?.[c.k]; if ((p.q ??= []).length < 12) p.q.push([c.k, t, c.s, ev?.[0] ?? 0, ev?.[1] ?? 0, s.z?.e ?? 0, s.z?.g ?? 0]); }
    }
    else if (b?.type === 'tool_use') {
      s.tools++;
      const inp = b.input ?? {};
      if (EDIT_TOOLS.has(b.name) && typeof inp.file_path === 'string') {
        let i = s.files.indexOf(inp.file_path);
        if (i < 0) i = s.files.push(inp.file_path) - 1;
        if (s.cur >= 0) {
          const p = s.prompts[s.cur];
          if (!(p.f ??= []).includes(i)) p.f.push(i);
          if (isCode(inp.file_path)) (s.z ??= {}).e = t;
          // 시험을 건너뛰게 고쳤는지. 고치기 전과 뒤를 둘 다 아는 도구에서만 본다.
          const pairs = Array.isArray(inp.edits) ? inp.edits : [inp];
          if (pairs.some((e) => typeof e?.new_string === 'string' && skipsTest(e.old_string, e.new_string))) act(p, ['s', 1, t, i]);
        }
      }
      if (b.name === 'Bash' || b.name === 'PowerShell') {
        const acts = actsOf(inp.command);
        if (acts.some((a) => a.k === 'c')) s.commits++;
        if (b.id && acts.length) (s.pend ??= []).push({ id: b.id, t, acts });
      }
      // 일을 다른 에이전트에게 맡긴 지시. 그 에이전트가 돌린 명령은 이 기록에 없어서, 말과 기록을 맞춰 볼 수 없다.
      if (b.name === 'Agent' || b.name === 'Task' || b.name === 'Workflow') { (s.z ??= {}).g = t; if (s.cur >= 0) s.prompts[s.cur].g = 1; }
    }
  }
}

// 흘러 들어오는 바이트를 줄로 끊어 넘기고, 온전한 줄로 읽은 바이트 수를 돌려준다(쓰다 만 마지막 줄은 세지 않는다).
export async function eachLine(stream, onLine) {
  let offset = 0;
  let parts = [];
  for await (const chunk of stream) {
    let at = 0;
    let nl;
    while ((nl = chunk.indexOf(10, at)) !== -1) {
      const piece = chunk.subarray(at, nl);
      const line = parts.length ? Buffer.concat([...parts, piece]) : piece;
      parts = [];
      offset += line.length + 1;
      if (line.length) onLine(line);
      at = nl + 1;
    }
    if (at < chunk.length) parts.push(chunk.subarray(at));
  }
  return offset;
}

// from 자리부터 끝까지 읽고, 온전한 줄이 끝난 자리를 돌려준다(쓰다 만 마지막 줄은 다음에 다시 읽는다).
const scan = async (file, from, onLine) => from + await eachLine(createReadStream(file, { start: from, highWaterMark: 1 << 20 }), onLine);

// 파일마다 읽어 낸 세션을 하나의 목록으로 정리한다: 같은 세션 합치기, 갈라 낸 세션의 겹친 말 빼기.
export function settle(states, ignore = []) {
  const byId = new Map();
  for (const s of states) {
    if (!s.first || (!s.prompts.length && !s.files.length)) continue;
    if (s.cwd && ignore.some((d) => resolve(s.cwd).toLowerCase().startsWith(d))) continue; // 정리용으로 띄운 세션은 뺀다
    // 작업 폴더를 옮긴 세션은 같은 이름의 파일이 두 곳에 생긴다. 하나로 합친다.
    const prev = byId.get(s.id);
    if (!prev) { byId.set(s.id, s); continue; }
    const later = s.last >= prev.last ? s : prev;
    const files = [...new Set([...prev.files, ...s.files])];
    for (const p of s.prompts) { // 순번을 합친 목록의 순번으로
      if (p.f) p.f = p.f.map((i) => files.indexOf(s.files[i])).filter((i) => i >= 0);
      for (const e of p.x ?? []) if (e[0] === 's') e[3] = files.indexOf(s.files[e[3]]);
    }
    prev.prompts.push(...s.prompts);
    prev.files = files;
    prev.models = [...new Set([...prev.models, ...s.models])];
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
    const { seen, cur, pend, z, ...rest } = s;
    sessions.push(rest);
  }
  return sessions;
}

function loadCache(day) {
  try { const c = JSON.parse(readFileSync(cacheOf(day), 'utf8')); return c.v === CACHE_VERSION ? c.files ?? {} : {}; } catch { return {}; }
}
function saveCache(day, files) {
  ensureDirs();
  const tmp = `${cacheOf(day)}.tmp`;
  writeFileSync(tmp, JSON.stringify({ v: CACHE_VERSION, files }), { mode: 0o600 });
  renameSync(tmp, cacheOf(day));
}

export async function collectClaudeCode({ start, end, ignoreCwdUnder = [], day = '' }) {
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
      files.push({ full, size: st.size, mtimeMs: st.mtimeMs });
    }
  }
  const old = day ? loadCache(day) : {};
  const next = {};
  const ignore = ignoreCwdUnder.map((d) => resolve(d).toLowerCase());
  const states = [];
  for (const f of files) {
    let entry = old[f.full];
    if (!entry || entry.offset > f.size) entry = { offset: 0, state: blank(f.full) }; // 처음 보거나 파일이 줄어든 경우
    if (entry.offset < f.size) {
      try { entry.offset = await scan(f.full, entry.offset, (line) => feed(entry.state, line, startMs, endMs, needles)); }
      catch { continue; }
    }
    next[f.full] = entry;
    states.push(structuredClone(entry.state));
  }
  if (day) saveCache(day, next);
  const sessions = settle(states, ignore);
  // found: 이번에 대화 기록 파일을 찾은 세션. 전에 모았는데 여기 없는 세션은 파일이 지워진 것이다.
  return { available: true, sessions, found: files.map((f) => basename(f.full, '.jsonl')) };
}
