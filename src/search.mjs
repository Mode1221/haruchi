// 모아 둔 모든 날에서 글자를 찾는다.
// 날짜 파일을 찾기 좋은 줄로 펴서 기억해 두고, 파일이 바뀐 날만 다시 편다.
import { listDays, readDay, stampOf } from './store.mjs';
import { tagProjects } from './project.mjs';
import { stripRefs } from './tasks.mjs';

const cache = new Map(); // 날짜 → { stamp, lines }
// 보여 주는 순서: 내가 쓴 것(정리, 시킨 말, 커밋, 검색어)을 먼저, 길게 딸려 온 것(받은 답)을 나중에.
const RANK = { summary: 0, prompt: 1, commit: 2, search: 3, session: 4, page: 5, file: 6, answer: 7 };

// 하루 기록을 "종류, 시각, 글" 줄로 편다. 세션과 커밋 줄에는 프로젝트(p)를 붙여서, 결과를 누르면 그 프로젝트가 열리게 한다.
export function linesOf(rec) {
  tagProjects(rec);
  const out = [];
  const add = (kind, text, t = 0, p = '') => { const s = String(text ?? '').trim(); if (s) out.push({ kind, t, p, text: s, low: s.toLowerCase() }); };
  for (const l of stripRefs(rec?.summary?.text ?? '').split('\n').slice(1)) add('summary', l.replace(/^\s*(\d+\.|-)\s*/, ''));
  const src = rec?.sources ?? {};
  for (const s of src.claudeCode?.sessions ?? []) {
    add('session', s.title, s.first, s.project);
    for (const p of s.prompts ?? []) { add('prompt', p.text, p.t, s.project); add('answer', p.answer, p.t, s.project); }
    for (const f of s.files ?? []) add('file', f, s.first, s.project);
  }
  for (const c of src.git?.commits ?? []) add('commit', `${c.subject} (${c.repo})`, c.t, c.project);
  const seen = new Set(); // 같은 검색어, 같은 페이지는 한 번만
  for (const q of src.browser?.searches ?? []) { if (!seen.has(`q ${q.q}`)) { seen.add(`q ${q.q}`); add('search', q.q, q.t); } }
  for (const p of src.browser?.pages ?? []) {
    const key = `p ${p.host} ${p.title}`;
    if (!seen.has(key)) { seen.add(key); add('page', p.title ? `${p.title} · ${p.host}` : p.host, p.t); }
  }
  return out;
}

function linesFor(day) {
  const stamp = stampOf(day);
  const had = cache.get(day);
  if (had && had.stamp === stamp) return had.lines;
  const lines = linesOf(readDay(day));
  cache.set(day, { stamp, lines });
  return lines;
}

// 찾은 글자 둘레만 잘라서 보여 준다.
function snippet(line, tok, width = 120) {
  const at = Math.max(0, line.low.indexOf(tok));
  const from = Math.max(0, at - 36);
  const s = line.text.slice(from, from + width).replace(/\s+/g, ' ');
  return (from > 0 ? '…' : '') + s + (from + width < line.text.length ? '…' : '');
}

// 띄어 쓴 말이 한 줄 안에 모두 들어 있어야 찾은 것으로 친다. 가까운 날부터 돌려준다.
export function search(q, { perDay = 6, maxDays = 60 } = {}) {
  const toks = String(q ?? '').toLowerCase().split(/\s+/).filter(Boolean).slice(0, 5);
  if (toks.join('').length < 2) return { days: [], total: 0, more: false };
  const days = [];
  let total = 0;
  let more = false;
  for (const day of listDays().reverse()) {
    const hits = linesFor(day).filter((l) => toks.every((t) => l.low.includes(t)));
    if (!hits.length) continue;
    hits.sort((x, y) => RANK[x.kind] - RANK[y.kind]); // 같은 순위끼리는 편 순서(시간순) 그대로
    total += hits.length;
    if (days.length >= maxDays) { more = true; continue; }
    days.push({ day, total: hits.length, hits: hits.slice(0, perDay).map((l) => ({ kind: l.kind, t: l.t, p: l.p, text: snippet(l, toks[0]) })) });
  }
  for (const d of cache.keys()) if (!stampOf(d)) cache.delete(d); // 지운 날은 잊는다
  return { days, total, more };
}
