// 여러 사람이 같은 서버 계정을 쓰면, 그 서버의 대화 기록과 커밋에는 남의 것이 섞여 있다.
// 커밋에 남긴 표시(제목 끝의 "- JSH", 없으면 커밋한 사람 이름)로 누구 것인지 가르고 내 것만 남긴다.
// 누구 것인지 알 수 없는 세션은 내용을 저장하지 않고 가려 둔다. 남의 것으로 드러난 세션은 흔적도 남기지 않는다.
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DATA_DIR, ensureDirs } from '../config.mjs';
import { redact } from '../redact.mjs';
import { linkCommit, prep, turnsOf } from '../tasks.mjs';

const FILE = () => join(DATA_DIR, 'owners.json');
// 서버마다 알아 둔 것: 그 서버 커밋에서 본 표시들(labels)과, 세션마다 누구 것으로 드러났는지(sessions).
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

// 그 서버에서 이미 가려 본 결과로, 세션과 커밋이 내 것인지 답한다. 여럿이 쓰는 서버가 아니면 모두 내 것이다.
export function mineOn(known, { mine = [], yes = [], no = [] } = {}) {
  const shared = (known?.labels?.length ?? 0) >= 2;
  const isMine = (label) => !!label && mine.some((m) => same(m, label));
  return {
    shared,
    session: (s) => !shared || yes.includes(s.id) || (!no.includes(s.id) && isMine(known.sessions?.[s.id])),
    commit: (c) => !shared || isMine(labelOf(c)),
  };
}

// 한 서버에서 읽어 온 세션과 커밋을 가른다. known 은 그 서버에 대해 알아 둔 것이고, 여기서 새로 안 것을 더한다.
// mine: 내 표시들, yes: 손으로 "내 것"이라고 한 세션, no: "내 것 아님"이라고 한 세션.
export function sift({ sessions = [], commits = [] }, { mine = [], yes = [], no = [], known = {} } = {}) {
  known.labels ??= [];
  known.sessions ??= {};
  for (const c of commits) { const l = labelOf(c); if (l && !known.labels.some((x) => same(x, l)) && known.labels.length < 40) known.labels.push(l); }
  if (known.labels.length < 2) return { shared: false, sessions, commits, held: [], labels: known.labels };

  // 세션이 만든 커밋의 표시가 그 세션의 주인이다.
  //  - 결과에 그 커밋 번호가 찍혔거나 그 시각에 커밋 명령을 돌린 세션: 확실하다(무겁게 센다).
  //  - 손으로 커밋한 경우: 그 커밋에 든 파일을 그 전에 고친 세션. 고친 파일 수만큼 센다.
  // 시간만 가까운 것은 치지 않는다. 표가 갈리면 많은 쪽을 따른다.
  const lists = turnsOf(sessions);
  const votes = new Map();
  const vote = (id, label, n) => { const v = votes.get(id) ?? new Map(); v.set(label, (v.get(label) ?? 0) + n); votes.set(id, v); };
  const madeBy = new Map(); // 커밋 번호 → 만든 세션
  for (const c of commits.map(prep)) {
    const l = labelOf(c);
    const hit = linkCommit(c, lists);
    if (hit && (hit.how === 'hash' || hit.how === 'run')) { madeBy.set(c.hash, hit.T.s.id); if (l) vote(hit.T.s.id, l, 100); continue; }
    if (!l || !c.npaths.length) continue;
    for (const list of lists) {
      const files = new Set(list.filter((T) => T.t <= c.t).flatMap((T) => T.nfiles));
      const n = [...files].filter((f) => c.npaths.some((p) => f.endsWith(p))).length;
      if (n) vote(list[0].s.id, l, n);
    }
  }
  for (const [id, v] of votes) known.sessions[id] = [...v.entries()].sort((a, b) => b[1] - a[1])[0][0];

  const who = mineOn(known, { mine, yes, no });
  const keep = sessions.filter(who.session);
  const kept = new Set(keep.map((s) => s.id));
  // 표시가 없는 커밋은 내 세션이 만든 것만 남긴다.
  const mineCommits = commits.filter((c) => (labelOf(c) ? who.commit(c) : kept.has(madeBy.get(String(c.hash ?? '')))));
  // 누구 것인지 드러나지 않은 세션: 고를 수 있게 시각과 첫 말 앞머리만 남긴다.
  const held = sessions
    .filter((s) => !kept.has(s.id) && !known.sessions[s.id] && !no.includes(s.id))
    .map((s) => ({ host: s.host ?? '', id: s.id, first: s.first, last: s.last, prompts: s.prompts?.length ?? 0, hint: redact(clip(s.prompts?.[0]?.text, 40)) }));
  return { shared: true, sessions: keep, commits: mineCommits, held, labels: known.labels };
}
