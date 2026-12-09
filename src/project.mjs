// 세션과 커밋이 어느 프로젝트의 일인지 붙인다.
// 프로젝트는 git 저장소 하나다(worktree 는 본체 저장소로 묶는다). 저장소 밖에서 한 세션은 연 폴더 이름으로 한다.
import { basename, dirname } from 'node:path';
import { repoOf } from './collect/git.mjs';

const base = (p) => String(p || '').split(/[\\/]/).filter(Boolean).pop() || '';

// Claude 앱이 만들어 주는 임시 작업 폴더는 이름에 뜻이 없어서 프로젝트 이름으로 쓰지 않는다.
const TEMP_DIR = /^scratch-\d{4}-\d{2}-\d{2}-/;

export function tagProjects(rec) {
  if (!rec?.sources) return rec;
  const memo = new Map(); // 같은 폴더는 한 번만 찾는다
  const nameOf = (dir) => {
    if (!dir) return '';
    const k = String(dir).toLowerCase();
    if (!memo.has(k)) {
      const r = repoOf(dir);
      memo.set(k, !r ? '' : basename(r.common) === '.git' ? basename(dirname(r.common)) : basename(r.top));
    }
    return memo.get(k);
  };
  for (const s of rec.sources.claudeCode?.sessions ?? []) {
    if (s.project) continue;
    // 세션을 연 폴더와 고친 저장소가 다른 일이 많아서, 고친 파일이 가장 많은 저장소를 먼저 본다.
    const votes = new Map();
    for (const f of s.files ?? []) { const n = nameOf(dirname(f)); if (n) votes.set(n, (votes.get(n) ?? 0) + 1); }
    const top = [...votes.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    const dir = base(s.cwd);
    s.project = top || nameOf(s.cwd) || (TEMP_DIR.test(dir) ? '' : dir) || '기타';
  }
  for (const c of rec.sources.git?.commits ?? []) {
    if (!c.project) c.project = nameOf(c.repoPath) || c.repo || '기타';
  }
  return rec;
}
