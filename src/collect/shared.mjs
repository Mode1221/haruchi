// 여러 사람이 같은 서버 계정을 쓰면, 그 서버의 대화 기록과 커밋에는 남의 것이 섞여 있다.
// 돌고 있는 세션이 이 컴퓨터의 접속에서 열렸는지(whose.mjs)와, 커밋에 남긴 표시(제목 끝의 "- JSH", 없으면 커밋한 사람 이름)로
// 누구 것인지 가르고 내 것만 남긴다.
// 누구 것인지 알 수 없는 세션은 내용을 저장하지 않고 가려 둔다. 남의 것으로 드러난 세션은 흔적도 남기지 않는다.
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DATA_DIR, ensureDirs } from '../config.mjs';
import { redact } from '../redact.mjs';
import { linkCommit, prep, turnsOf } from '../tasks.mjs';

const FILE = () => join(DATA_DIR, 'owners.json');
// 서버마다 알아 둔 것: 커밋에서 본 표시들(labels), 세션이 만든 커밋의 표시(sessions),
// 세션이 이 컴퓨터의 접속에서 열렸는지(seen: me/other), 그래서 알아낸 내 표시와 남의 표시(marks).
export function loadOwners() { try { return JSON.parse(readFileSync(FILE(), 'utf8')) ?? {}; } catch { return {}; } }
export function saveOwners(owners) {
  ensureDirs();
  const tmp = `${FILE()}.tmp`;
  writeFileSync(tmp, JSON.stringify(owners), { mode: 0o600 });
  renameSync(tmp, FILE());
}

// 표시는 띄어 쓴 붙임표 뒤의 대문자 두세 자만 본다. "re-run", "- done" 같은 말을 표시로 잘못 읽지 않게.
export const markOf = (subject) => (/\s[-–—]\s*([A-Z]{2,4})$/.exec(String(subject ?? '').trim()) ?? [])[1] ?? '';
export const labelOf = (c) => markOf(c.subject) || String(c.author ?? '').trim().slice(0, 40);
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
const clip = (s, n) => { const one = String(s ?? '').replace(/\s+/g, ' ').trim(); return one.length > n ? one.slice(0, n).trimEnd() + '…' : one; };

const KEEP = 3000; // 세션마다 알아 둔 것은 이만큼만 둔다
const trim = (obj) => { const keys = Object.keys(obj); for (const k of keys.slice(0, Math.max(0, keys.length - KEEP))) delete obj[k]; };
const add = (list, label) => { if (label && !list.some((x) => same(x, label)) && list.length < 40) list.push(label); };

// 그 서버에 대해 알아 둔 것으로, 세션과 커밋이 내 것인지 답한다. 여럿이 쓰는 서버가 아니면 모두 내 것이다.
// 순서: 손으로 고른 것 → 어느 접속에서 열렸는지 본 것(seen) → 그 세션이 만든 커밋의 표시.
export function mineOn(known, { mine = [], yes = [], no = [] } = {}) {
  const seen = known?.seen ?? {};
  const shared = (known?.labels?.length ?? 0) >= 2 || Object.values(seen).includes('other');
  const theirs = known?.marks?.other ?? [];
  // 내 표시: 적어 둔 것과, 이 컴퓨터에서 연 세션이 만든 커밋에서 알아낸 것(남의 세션에서도 나온 표시는 뺀다).
  const marks = [...mine, ...(known?.marks?.me ?? []).filter((m) => !theirs.some((o) => same(o, m)))];
  const isMine = (label) => !!label && marks.some((m) => same(m, label));
  const side = (s) => {
    if (!shared || yes.includes(s.id)) return 'me';
    if (no.includes(s.id)) return 'other';
    if (seen[s.id]) return seen[s.id];
    const label = known?.sessions?.[s.id];
    if (!label) return '';
    return isMine(label) ? 'me' : marks.length ? 'other' : ''; // 내 표시를 하나도 모르면 남의 것이라고도 못 한다
  };
  return { shared, side, session: (s) => side(s) === 'me', commit: (c) => !shared || isMine(labelOf(c)) };
}

// 한 서버에서 읽어 온 세션과 커밋을 가른다. known 은 그 서버에 대해 알아 둔 것이고, 여기서 새로 안 것을 더한다.
// who: 지금 서버에서 돌고 있는 세션을 접속으로 가른 것({ me, other }). mine: 적어 둔 내 표시, yes/no: 손으로 고른 세션.
export function sift({ sessions = [], commits = [] }, { mine = [], yes = [], no = [], known = {}, who = null } = {}) {
  known.labels ??= [];
  known.sessions ??= {};
  known.seen ??= {};
  known.marks ??= { me: [], other: [] };
  // 한 번 이 컴퓨터에서 연 것으로 본 세션은 그대로 둔다.
  for (const id of who?.me ?? []) known.seen[id] = 'me';
  for (const id of who?.other ?? []) if (known.seen[id] !== 'me') known.seen[id] = 'other';
  for (const c of commits) add(known.labels, labelOf(c));
  if (!mineOn(known).shared) return { shared: false, sessions, commits, held: [], others: 0, labels: known.labels };

  // 세션이 만든 커밋의 표시가 그 세션의 주인이다. 결과에 그 커밋 번호가 찍혔거나 그 시각에 커밋 명령을 돌린 것만 친다.
  // 시간이 가깝거나 같은 파일을 고친 것만으로는 치지 않는다(여럿이 같은 파일을 고친다).
  const lists = turnsOf(sessions);
  const votes = new Map();
  const madeBy = new Map(); // 커밋 번호 → 만든 세션
  for (const c of commits.map(prep)) {
    const hit = linkCommit(c, lists);
    if (!hit || (hit.how !== 'hash' && hit.how !== 'run')) continue;
    madeBy.set(c.hash, hit.T.s.id);
    const l = labelOf(c);
    if (!l) continue;
    const v = votes.get(hit.T.s.id) ?? new Map();
    v.set(l, (v.get(l) ?? 0) + 1);
    votes.set(hit.T.s.id, v);
  }
  for (const [id, v] of votes) known.sessions[id] = [...v.entries()].sort((x, y) => y[1] - x[1])[0][0];
  // 어느 접속에서 열렸는지 본 세션이 만든 커밋의 표시로, 어느 표시가 내 것인지 알아낸다.
  for (const [id, label] of Object.entries(known.sessions)) if (known.seen[id]) add(known.marks[known.seen[id]], label);
  trim(known.sessions);
  trim(known.seen);

  const who2 = mineOn(known, { mine, yes, no });
  const keep = sessions.filter(who2.session);
  const kept = new Set(keep.map((x) => x.id));
  // 표시가 없는 커밋은 내 세션이 만든 것만 남긴다.
  const mineCommits = commits.filter((c) => (labelOf(c) ? who2.commit(c) : kept.has(madeBy.get(String(c.hash ?? '')))));
  // 누구 것인지 드러나지 않은 세션: 고를 수 있게 시각과 첫 말 앞머리만 남긴다. 남의 것으로 드러난 세션은 수만 센다.
  const rest = sessions.filter((x) => !kept.has(x.id));
  const held = rest.filter((x) => !who2.side(x))
    .map((x) => ({ host: x.host ?? '', id: x.id, first: x.first, last: x.last, prompts: x.prompts?.length ?? 0, hint: redact(clip(x.prompts?.[0]?.text, 40)) }));
  return { shared: true, sessions: keep, commits: mineCommits, held, others: rest.length - held.length, labels: known.labels };
}
