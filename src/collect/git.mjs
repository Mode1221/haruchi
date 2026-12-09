// 이 컴퓨터에서 만든 커밋만 센다.
// git log 는 받아 온 남의 커밋까지 보여 주므로, 이 컴퓨터의 동작 기록(reflog)에서 "commit" 으로 남은 것만 고른다.
import { execFile } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';

// 기다리는 동안 캘린더가 다른 요청(진행 표시 등)에 답할 수 있게, 멈추지 않는 방식으로 부른다.
const git = (cwd, args) => new Promise((done) => {
  execFile('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true, timeout: 20000 }, (err, out) => done(err ? '' : out));
});

// 폴더에서 위로 올라가며 저장소를 찾는다. git 을 부르지 않고 .git 만 본다(폴더마다 부르면 느리다).
// worktree 는 .git 이 파일이고 그 안에 본체 위치가 적혀 있어서, 같은 저장소는 한 번만 보게 본체 위치로 묶는다.
export function repoOf(dir) {
  let d = resolve(dir);
  for (let i = 0; i < 40; i++) {
    const dot = join(d, '.git');
    if (existsSync(dot)) {
      try {
        if (statSync(dot).isDirectory()) return { top: d, common: dot };
        const m = /^gitdir:\s*(.+)$/m.exec(readFileSync(dot, 'utf8'));
        if (!m) return null;
        const gitdir = isAbsolute(m[1].trim()) ? m[1].trim() : resolve(d, m[1].trim());
        const wt = /^(.*)[\\/]worktrees[\\/][^\\/]+$/.exec(gitdir);
        return { top: d, common: resolve(wt ? wt[1] : gitdir) };
      } catch { return null; }
    }
    const up = dirname(d);
    if (up === d) return null;
    d = up;
  }
  return null;
}

export async function collectGit({ start, end, dirs = [] }) {
  const startMs = start.getTime();
  const endMs = end.getTime();
  const repos = new Map(); // 같은 저장소의 worktree 는 한 번만 본다
  const looked = new Set();
  for (const d of dirs) {
    if (!d || looked.has(d)) continue;
    looked.add(d);
    const r = repoOf(d);
    if (r && !repos.has(r.common.toLowerCase())) repos.set(r.common.toLowerCase(), r);
  }
  const commits = [];
  const seen = new Set();
  for (const r of repos.values()) {
    const out = await git(r.top, ['log', '-g', '--all', '--date=iso-strict', '--format=%H%x09%gd%x09%gs%x09%s']);
    const mine = [];
    for (const line of out.split('\n')) {
      const [hash, gd, gs, subject] = line.split('\t');
      if (!hash || !gs || !/^commit( \((amend|initial|merge)\))?:/.test(gs)) continue;
      const m = /@\{([^}]+)\}/.exec(gd ?? '');
      const t = m ? Date.parse(m[1]) : NaN;
      if (!(t >= startMs && t < endMs) || seen.has(hash)) continue;
      seen.add(hash);
      mine.push({ hash, t, subject: subject ?? '' });
    }
    if (!mine.length) continue;
    // 바뀐 양은 커밋마다 따로 묻지 않고 한 번에 받는다.
    const stats = new Map();
    const raw = await git(r.top, ['show', '--shortstat', '--format=%x01%H', ...mine.map((c) => c.hash)]);
    for (const block of raw.split('\x01').slice(1)) {
      const nl = block.indexOf('\n');
      stats.set(block.slice(0, nl < 0 ? undefined : nl).trim(), nl < 0 ? '' : block.slice(nl));
    }
    const n = (re, s) => Number((re.exec(s) ?? [])[1] ?? 0);
    for (const c of mine) {
      const s = stats.get(c.hash) ?? '';
      commits.push({
        repo: r.top.split(/[\\/]/).pop(), repoPath: r.top, hash: c.hash.slice(0, 8), t: c.t, subject: c.subject,
        files: n(/(\d+) files? changed/, s), added: n(/(\d+) insertions?/, s), removed: n(/(\d+) deletions?/, s),
      });
    }
  }
  commits.sort((a, b) => a.t - b.t);
  return { available: true, repos: repos.size, commits };
}
