// 이 컴퓨터에서 만든 커밋만 센다.
// git log 는 받아 온 남의 커밋까지 보여 주므로, 이 컴퓨터의 동작 기록(reflog)에서 "commit" 으로 남은 것만 고른다.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';

const git = (cwd, args) => {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, timeout: 20000 });
  } catch { return ''; }
};

function repoOf(dir) {
  if (!dir || !existsSync(dir)) return null;
  const top = git(dir, ['rev-parse', '--show-toplevel']).trim();
  if (!top) return null;
  const common = git(dir, ['rev-parse', '--path-format=absolute', '--git-common-dir']).trim() || top;
  return { top, common };
}

export function collectGit({ start, end, dirs = [] }) {
  const startMs = start.getTime();
  const endMs = end.getTime();
  const repos = new Map(); // 같은 저장소의 worktree 는 한 번만 본다
  for (const d of dirs) {
    const r = repoOf(d);
    if (r && !repos.has(r.common.toLowerCase())) repos.set(r.common.toLowerCase(), r);
  }
  const commits = [];
  const seen = new Set();
  for (const r of repos.values()) {
    const out = git(r.top, ['log', '-g', '--all', '--date=iso-strict', '--format=%H%x09%gd%x09%gs%x09%s']);
    for (const line of out.split('\n')) {
      const [hash, gd, gs, subject] = line.split('\t');
      if (!hash || !gs || !/^commit( \((amend|initial|merge)\))?:/.test(gs)) continue;
      const m = /@\{([^}]+)\}/.exec(gd ?? '');
      const t = m ? Date.parse(m[1]) : NaN;
      if (!(t >= startMs && t < endMs) || seen.has(hash)) continue;
      seen.add(hash);
      const stat = git(r.top, ['show', '--shortstat', '--format=', hash]).trim();
      const n = (re) => Number((re.exec(stat) ?? [])[1] ?? 0);
      commits.push({
        repo: r.top.split(/[\\/]/).pop(), repoPath: r.top, hash: hash.slice(0, 8), t, subject: subject ?? '',
        files: n(/(\d+) files? changed/), added: n(/(\d+) insertions?/), removed: n(/(\d+) deletions?/),
      });
    }
  }
  commits.sort((a, b) => a.t - b.t);
  return { available: true, repos: repos.size, commits };
}
