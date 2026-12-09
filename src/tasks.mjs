// 하루 기록을 "작업" 단위로 묶는다. AI 를 쓰지 않고 계산만으로 한다.
//  - 커밋이 작업의 끝이다. 그 커밋에 들어간 파일을 고친 지시들이 그 작업이 된다.
//  - 고쳤는데 커밋에 들어가지 않은 파일은 "커밋 전" 작업으로 남는다.
//  - 아무것도 고치지 않은 지시(묻기, 확인)는 시간상 가까운 작업에 붙인다.
//  - 일한 시간은 지시한 때부터 답이 끝난 때까지를 잇대어 센다. 타이머를 누르지 않는다.
import { repoOf } from './collect/git.mjs';
import { tagProjects } from './project.mjs';
import { checksOf } from './checks.mjs';

export const GAP = 30 * 60e3;   // 이만큼 쉬었으면 다른 작업으로 본다
export const BRIDGE = 5 * 60e3; // 답이 끝나고 이 안에 다음 지시가 오면 계속 일한 것으로 센다
const VISIT_GAP = 15 * 60e3;
const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

const norm = (p) => String(p || '').replace(/\\/g, '/').toLowerCase();
const dirOf = (p) => { const s = String(p || '').replace(/\\/g, '/'); const i = s.lastIndexOf('/'); return i > 0 ? s.slice(0, i) : s; };
const clip = (s, n) => { const one = String(s || '').replace(/\s+/g, ' ').trim(); return one.length > n ? one.slice(0, n).trimEnd() + '…' : one; };
const sameHost = (a, b) => (a || '') === (b || '');
const b36 = (t) => Math.floor(t / 1000).toString(36);

// 정리본 줄 끝에 붙는 근거 표시: [#78f1793]
export const REF = /\[#([0-9a-z]{4,12})\]/g;
export const stripRefs = (text) => String(text ?? '').replace(/[ \t]*\[#[0-9a-z]{4,12}\]/g, '');

// 파일이 어느 저장소 것인지(저장소 맨 위 폴더). 저장소 밖이면 ''. 이 컴퓨터의 파일만 알 수 있다.
export function whereOn(repo = repoOf) {
  const memo = new Map();
  return (file) => {
    const d = dirOf(file);
    const k = norm(d);
    if (!memo.has(k)) { let r = null; try { r = repo(d); } catch { /* 없는 폴더 */ } memo.set(k, r ? norm(r.top) : ''); }
    return memo.get(k);
  };
}

// 겹친 구간은 한 번만 세어 길이를 더한다.
export function unionLen(spans) {
  const list = spans.filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]);
  let sum = 0;
  let end = -Infinity;
  for (const [a, b] of list) {
    if (a > end) { sum += b - a; end = b; }
    else if (b > end) { sum += b - end; end = b; }
  }
  return sum;
}
const minutesOf = (spans) => { const ms = unionLen(spans); return ms ? Math.max(1, Math.round(ms / 60e3)) : 0; };

// 세션마다 지시를 차례로 편다. t 지시한 때, e 마지막으로 일한 때, spans 그 사이에 실제로 일한 구간.
export function turnsOf(sessions) {
  return sessions.map((s, si) => {
    const ps = s.prompts ?? [];
    const old = (s.files?.length ?? 0) > 0 && !ps.some((p) => p.f); // 지시마다 고친 파일을 남기기 전에 모은 기록
    const list = ps.map((p, i) => {
      const next = ps[i + 1]?.t ?? Infinity;
      const files = old ? (i === 0 ? s.files : []) : (p.f ?? []).map((k) => s.files[k]).filter(Boolean);
      const e = Math.max(p.t, p.e ?? Math.min(p.t + 2 * 60e3, next)); // 끝난 때를 모르는 예전 기록은 2분으로 친다
      const spans = (p.w?.length ? p.w : [[p.t, e]]).map(([a, b]) => [a, b]);
      return { s, si, i, p, t: p.t, e, spans, files, nfiles: files.map(norm), commits: [], key: null };
    });
    // 답이 끝나고 5분 안에 다음 지시가 왔으면 그 사이(답을 읽은 시간)도 일한 시간이다.
    list.forEach((T, i) => { const n = list[i + 1]; const last = T.spans.at(-1); if (n && n.t > last[1] && n.t - last[1] <= BRIDGE) last[1] = n.t; T.end = Math.max(T.e, last[1]); });
    return list;
  });
}

// 세션이 고친 파일이 이 커밋에 들어 있는가. 커밋의 파일은 저장소 안 경로라서 끝이 같은지를 본다.
const fits = (T, nf, c) => sameHost(T.s.host, c.host) && (nf.startsWith(c.nrepo + '/') || T.s.project === c.project) && c.npaths.some((p) => nf.endsWith(p));
export const prep = (c) => ({ ...c, hash: String(c.hash ?? ''), npaths: (c.paths ?? []).map((p) => '/' + norm(p)), nrepo: norm(c.repoPath) });

// 커밋 하나를 만든 지시를 찾는다. 확실한 것부터: 결과에 찍힌 번호, 명령을 돌린 때, 고친 파일, 시간.
// hints 를 끄면 번호와 명령 시각을 못 본 것으로 치고 파일과 시간만으로 찾는다(정확도를 잴 때 쓴다).
export function linkCommit(c, lists, { hints = true } = {}) {
  const mine = lists.filter((l) => l.length && sameHost(l[0].s.host, c.host));
  if (hints) {
    let best = null;
    for (const l of c.hash.length >= 7 ? mine : []) for (const T of l) {
      if (T.t > c.t + 5000) break;
      if ((T.p.h ?? []).some((h) => h.startsWith(c.hash) || c.hash.startsWith(h)) && (!best || T.t > best.t)) best = T;
    }
    if (best) return { T: best, how: 'hash' };
    const ran = mine.flatMap((l) => l.filter((T) => (T.p.c ?? []).some(([a, b]) => c.t >= a - 2000 && c.t <= b + 2000)));
    if (ran.length) return { T: ran.find((T) => T.nfiles.some((f) => fits(T, f, c))) ?? ran.find((T) => T.s.project === c.project) ?? ran[0], how: 'run' };
  }
  let top = null;
  let near = null;
  for (const l of mine) {
    const before = l.filter((T) => T.t <= c.t);
    const T = before.at(-1);
    if (!T || c.t - T.e > GAP) continue;
    const seen = new Set();
    for (const B of before) for (const f of B.nfiles) if (!seen.has(f) && fits(B, f, c)) seen.add(f);
    if (seen.size && (!top || seen.size > top.n || (seen.size === top.n && T.t > top.T.t))) top = { T, n: seen.size };
    if (T.s.project === c.project && c.t <= T.e + BRIDGE && (!near || T.t > near.t)) near = T;
  }
  if (top) return { T: top.T, how: 'files' };
  if (near) return { T: near, how: 'time' };
  return null;
}

export function buildTasks(rec, { where } = {}) {
  const src = rec?.sources ?? {};
  // 모을 때 적어 둔 저장소 위치가 있으면 그것으로 가린다(나중에 폴더가 옮겨져도 같은 답이 나온다). 없는 예전 기록은 폴더를 직접 본다.
  const tops = src.git?.tops;
  where ??= tops ? (file) => { const nf = norm(file); return tops.find((t) => nf.startsWith(t + '/')) ?? ''; } : whereOn();
  const sessions = src.claudeCode?.sessions ?? [];
  const commits = [...(src.git?.commits ?? [])].sort((a, b) => a.t - b.t).map(prep);
  const lists = turnsOf(sessions);
  const links = { hash: 0, run: 0, files: 0, time: 0, none: 0 };

  // 1) 커밋을 지시에 잇는다. 한 지시에서 나온 커밋과, 제목이 같은 커밋(고쳐 쓴 것)은 한 작업이다.
  const up = commits.map((_, i) => i);
  const find = (i) => { while (up[i] !== i) { up[i] = up[up[i]]; i = up[i]; } return i; };
  const join = (a, b) => { const x = find(a); const y = find(b); if (x !== y) up[Math.max(x, y)] = Math.min(x, y); };
  commits.forEach((c, i) => {
    c.i = i;
    const hit = linkCommit(c, lists);
    c.how = hit?.how ?? 'none';
    links[c.how]++;
    if (hit) { if (hit.T.commits.length) join(hit.T.commits[0].i, i); hit.T.commits.push(c); }
    for (let k = i - 1; k >= 0 && c.t - commits[k].t < GAP; k--) if (commits[k].repoPath === c.repoPath && commits[k].subject === c.subject) join(k, i);
  });

  // 2) 지시마다 어느 작업인지 정한다.
  for (const l of lists) for (const T of l) {
    if (T.commits.length) { T.key = 'c' + find(T.commits[0].i); continue; }
    if (!T.nfiles.length) continue;
    let best = null; // 이 지시가 고친 파일을 가장 많이 담은, 그 뒤의 첫 커밋
    for (const c of commits) {
      if (c.t < T.t - 1000) continue;
      const n = T.nfiles.filter((f) => fits(T, f, c)).length;
      if (n && (!best || n > best.n)) best = { c, n };
    }
    if (best) T.key = 'c' + find(best.c.i);
    else T.key = 'U';
  }
  // 커밋에 들어가지 않은 고침: 같은 세션에서 같은 저장소를 30분 안에 이어 고쳤으면 한 작업이다.
  lists.forEach((l, si) => {
    let cur = null;
    for (const T of l) {
      if (T.key !== 'U') continue;
      const home = T.s.host ? 'host:' + T.s.project : where(T.files[0]);
      if (!cur || T.t - cur.last >= GAP || cur.home !== home) cur = { key: `u${si}:${T.i}`, home };
      cur.last = T.e;
      T.key = cur.key;
    }
  });
  // 고친 것이 없는 지시는 앞뒤 작업 가운데 시간이 가까운 쪽에 붙인다. 30분 넘게 떨어졌으면 붙이지 않는다.
  lists.forEach((l, si) => {
    for (let a = 0; a < l.length; a++) {
      if (l[a].key) continue;
      let b = a;
      while (b + 1 < l.length && !l[b + 1].key) b++;
      const P = l[a - 1];
      const N = l[b + 1];
      const back = [];
      const fwd = [];
      let ok = !!P;
      let edge = P?.e;
      for (let j = a; j <= b; j++) { ok = ok && l[j].t - edge < GAP; back[j] = ok; edge = l[j].e; }
      ok = !!N; edge = N?.t;
      for (let j = b; j >= a; j--) { ok = ok && edge - l[j].e < GAP; fwd[j] = ok; edge = l[j].t; }
      let talk = null;
      for (let j = a; j <= b; j++) {
        const dB = back[j] ? l[j].t - P.e : Infinity;
        const dF = fwd[j] ? N.t - l[j].e : Infinity;
        if (dB !== Infinity || dF !== Infinity) { l[j].key = dF <= dB ? N.key : P.key; talk = null; continue; }
        if (!talk || l[j].t - talk.last >= GAP) talk = { key: `t${si}:${l[j].i}` };
        talk.last = l[j].e;
        l[j].key = talk.key;
      }
      a = b;
    }
  });

  // 3) 작업으로 모은다.
  const groups = new Map();
  const at = (key) => { if (!groups.has(key)) groups.set(key, { key, turns: [], commits: [] }); return groups.get(key); };
  for (const c of commits) at('c' + find(c.i)).commits.push(c);
  for (const l of lists) for (const T of l) at(T.key).turns.push(T);

  const dirty = src.git?.dirty;
  const dirtyFiles = new Set(dirty?.files ?? []);
  const dirtyDirs = dirty?.dirs ?? [];
  const isDirty = (nf) => !dirty || dirtyFiles.has(nf) || dirtyDirs.some((d) => nf.startsWith(d));

  const tasks = [];
  const said = { claims: 0, backed: 0, unknown: 0 };
  for (const g of groups.values()) {
    const turns = g.turns.sort((a, b) => a.t - b.t);
    const edits = turns.filter((T) => T.files.length);
    const files = [...new Set(turns.flatMap((T) => T.files))];
    const first = edits[0] ?? turns[0];
    const kind = g.key[0];
    let status = 'talk';
    let open = [];
    if (g.commits.length) status = 'done';
    else if (kind === 'u') {
      // 저장소 안의 파일이고, 모을 때 git 이 아직 바뀐 채라고 한 것만 "커밋 전"이다. 저장소 밖 파일이나 무시되는 파일은 아니다.
      open = turns[0].s.host ? [] : files.filter((f) => where(f) && isDirty(norm(f)));
      status = open.length ? 'open' : 'edit';
    }
    const votes = new Map();
    for (const T of turns) votes.set(T.s.project || '기타', (votes.get(T.s.project || '기타') ?? 0) + 1);
    const bySession = new Map();
    for (const T of turns) { if (!bySession.has(T.s.id)) bySession.set(T.s.id, []); bySession.get(T.s.id).push(T.i); }
    const spans = turns.flatMap((T) => T.spans);
    const times = [...turns.map((T) => T.t), ...g.commits.map((c) => c.t)];
    const ends = [...turns.map((T) => T.end), ...g.commits.map((c) => c.t)];
    const ck = checksOf({ turns, commits: g.commits, files });
    said.claims += ck.claims; said.backed += ck.backed; said.unknown += ck.unknown;
    const ids = [...g.commits.map((c) => c.hash.slice(0, 7) || 'c' + b36(c.t)), ...(edits.length ? edits : turns.slice(0, 1)).slice(0, 30).map((T) => (kind === 't' ? 't' : 'u') + b36(T.t))];
    tasks.push({
      id: ids[0], aliases: [...new Set(ids)], status,
      project: g.commits[0]?.project || [...votes.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || '기타',
      host: g.commits[0]?.host || turns[0]?.s.host || '',
      title: g.commits.length ? g.commits[0].subject : clip(first?.p.text, 80),
      start: Math.min(...times), end: Math.max(...ends), minutes: minutesOf(spans), spans,
      prompts: turns.length,
      sessions: [...bySession.entries()].map(([id, i]) => ({ id, i })),
      commits: g.commits.map((c) => ({ hash: c.hash, t: c.t, subject: c.subject, repo: c.repo, files: c.files, added: c.added, removed: c.removed, how: c.how })),
      files: files.slice(0, 40), nfiles: files.length, open: open.slice(0, 20), checks: ck.items,
      searches: [], hosts: [], visits: 0,
    });
  }

  // 4) 웹 방문은 그 시각에 하던 작업에 붙인다. 어느 작업 때도 아닌 방문이 몰려 있으면 웹에서 한 일로 따로 세운다.
  const slots = [];
  tasks.forEach((t, k) => { for (const [a, b] of t.spans) slots.push([a - 2 * 60e3, b + 2 * 60e3, k]); });
  const hostsOf = tasks.map(() => new Map());
  const taskAt = (t) => { let best = -1; let from = -Infinity; for (const [a, b, k] of slots) if (t >= a && t <= b && a > from) { best = k; from = a; } return best; };
  const loose = [];
  const visits = [...(src.browser?.searches ?? []), ...(src.browser?.pages ?? [])].sort((a, b) => a.t - b.t);
  for (const v of visits) {
    const k = taskAt(v.t);
    if (k < 0) { loose.push(v); continue; }
    tasks[k].visits++;
    if (v.q) { if (tasks[k].searches.length < 8 && !tasks[k].searches.includes(v.q)) tasks[k].searches.push(v.q); }
    else if (!LOCAL.test(v.host)) hostsOf[k].set(v.host, (hostsOf[k].get(v.host) ?? 0) + 1); // 내 컴퓨터에 띄운 화면은 근거로 적을 것이 못 된다
  }
  const top = (m, n) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([host, count]) => ({ host, n: count }));
  tasks.forEach((t, k) => { t.hosts = top(hostsOf[k], 5); });
  for (let a = 0; a < loose.length;) {
    let b = a;
    while (b + 1 < loose.length && loose[b + 1].t - loose[b].t < VISIT_GAP) b++;
    const part = loose.slice(a, b + 1);
    a = b + 1;
    if (part.length < 5 || part.at(-1).t - part[0].t < 3 * 60e3) continue;
    const hosts = new Map();
    const titles = new Map();
    const spans = [];
    for (let i = 0; i < part.length; i++) {
      const v = part[i];
      if (!v.q) { hosts.set(v.host, (hosts.get(v.host) ?? 0) + 1); if (v.title) titles.set(v.host, v.title); }
      if (i) spans.push([part[i - 1].t, Math.min(v.t, part[i - 1].t + BRIDGE)]);
    }
    const main = top(hosts, 5);
    const id = 'w' + b36(part[0].t);
    tasks.push({
      id, aliases: [id], status: 'web', project: '웹', host: '',
      title: main.length ? clip(`${main[0].host}${titles.get(main[0].host) ? ' · ' + titles.get(main[0].host) : ''}`, 80) : '웹 검색',
      start: part[0].t, end: part.at(-1).t, minutes: minutesOf(spans), spans,
      prompts: 0, sessions: [], commits: [], files: [], nfiles: 0, open: [], checks: [],
      searches: [...new Set(part.filter((v) => v.q).map((v) => v.q))].slice(0, 8), hosts: main, visits: part.length,
    });
  }
  tasks.sort((a, b) => a.start - b.start);

  // 5) 프로젝트별, 하루 전체 시간. 세션 둘을 같이 돌린 시간은 한 번만 센다.
  const by = new Map();
  for (const t of tasks) {
    const p = by.get(t.project) ?? { name: t.project, spans: [], tasks: 0, open: 0, commits: 0, must: 0 };
    p.spans.push(...t.spans); p.tasks++; p.commits += t.commits.length; if (t.status === 'open') p.open++;
    p.must += t.checks.filter((c) => c.sev === 2).length;
    by.set(t.project, p);
  }
  const projects = [...by.values()].map(({ spans, ...p }) => ({ ...p, minutes: minutesOf(spans) })).sort((a, b) => b.minutes - a.minutes || b.tasks - a.tasks);
  const minutes = minutesOf(tasks.flatMap((t) => t.spans));
  for (const t of tasks) delete t.spans;
  const all = tasks.flatMap((t) => t.checks);
  // review: 꼭 확인할 것, 살펴볼 것, 그리고 AI 가 끝났다고 한 말 가운데 기록으로 확인된 것
  const review = { must: all.filter((c) => c.sev === 2).length, look: all.filter((c) => c.sev === 1).length, ...said };
  return { tasks, projects, minutes, open: tasks.filter((t) => t.status === 'open').length, links, review };
}

// 커밋을 지시에 잇는 계산이 얼마나 맞는지 잰다.
// 세션 결과에 커밋 번호가 찍혀서 "이 지시가 만든 커밋"이 확실한 것을 정답으로 삼고, 번호와 명령 시각을 가린 채 파일과 시간만으로 다시 찾아 맞춰 본다.
export function measure(rec) {
  const src = tagProjects(rec)?.sources ?? {};
  const lists = turnsOf(src.claudeCode?.sessions ?? []);
  const out = { commits: 0, known: 0, session: 0, turn: 0, missed: 0 };
  for (const c of (src.git?.commits ?? []).map(prep)) {
    out.commits++;
    const truth = linkCommit(c, lists);
    if (truth?.how !== 'hash') continue;
    out.known++;
    const guess = linkCommit(c, lists, { hints: false });
    if (!guess) out.missed++;
    else if (guess.T.s === truth.T.s) { out.session++; if (guess.T === truth.T) out.turn++; }
  }
  return out;
}

// 저장된 하루 기록에서 작업을 만든다. 예전에 모은 날에도 프로젝트 표시를 붙이고 계산한다.
export function tasksOf(rec, opts) {
  if (!rec?.sources || rec.trimmed) return { tasks: [], projects: [], minutes: 0, open: 0, links: {}, review: { must: 0, look: 0, claims: 0, backed: 0, unknown: 0 } };
  return buildTasks(tagProjects(rec), opts);
}

// 번호(커밋 번호나 작업 번호)로 작업을 찾는다. 정리한 뒤에 커밋이 더해져 작업 번호가 바뀌어도 찾게, 딸린 번호를 다 본다.
export const findTask = (tasks, ref) => tasks.find((t) => t.id === ref) ?? tasks.find((t) => t.aliases.some((a) => a === ref || (a.length >= 7 && ref.length >= 7 && (a.startsWith(ref) || ref.startsWith(a)))));

export const span = (m) => (m >= 60 ? `${Math.floor(m / 60)}시간${m % 60 ? ` ${m % 60}분` : ''}` : `${m}분`);
