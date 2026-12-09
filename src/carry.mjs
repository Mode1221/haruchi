// 지난 며칠 사이에 고치다가 커밋하지 않고 둔 일을 찾는다.
// 그날 기록만 믿지 않고 지금 git 에 다시 물어서, 아직도 커밋 전인 파일이 남은 작업만 돌려준다.
import { dirtyOf, repoOf } from './collect/git.mjs';
import { readDay } from './store.mjs';
import { tasksOf } from './tasks.mjs';

const norm = (p) => String(p || '').replace(/\\/g, '/').toLowerCase();
const dirOf = (p) => { const s = String(p || '').replace(/\\/g, '/'); const i = s.lastIndexOf('/'); return i > 0 ? s.slice(0, i) : s; };

// days: 가까운 날부터. todayRec: 오늘 기록(오늘 다시 손댄 파일은 오늘 일이라 뺀다).
export async function carryOver(days, todayRec, { read = readDay, repo = repoOf, dirty = dirtyOf, tasks = tasksOf } = {}) {
  const today = new Set((todayRec?.sources?.claudeCode?.sessions ?? []).flatMap((s) => s.files ?? []).map(norm));
  const state = new Map(); // 저장소마다 한 번만 묻는다
  const still = async (file) => {
    let r = null;
    try { r = repo(dirOf(file)); } catch { /* 없어진 폴더 */ }
    if (!r) return false;
    const k = norm(r.top);
    if (!state.has(k)) state.set(k, await dirty(r.top));
    const d = state.get(k);
    const nf = norm(file);
    return d.files.includes(nf) || d.dirs.some((x) => nf.startsWith(x));
  };
  const seen = new Set(); // 같은 파일은 가장 최근 작업에서만 보여 준다
  const out = [];
  for (const day of days) {
    const rec = read(day);
    if (!rec || rec.trimmed) continue;
    const open = tasks(rec).tasks.filter((t) => t.status === 'open').sort((a, b) => b.end - a.end);
    for (const t of open) {
      const files = [];
      for (const f of t.open) {
        const nf = norm(f);
        if (seen.has(nf)) continue;
        seen.add(nf);
        if (!today.has(nf) && await still(f)) files.push(f);
      }
      if (files.length) out.push({ day, id: t.id, project: t.project, title: t.title, end: t.end, files });
    }
  }
  return out.slice(0, 8);
}
