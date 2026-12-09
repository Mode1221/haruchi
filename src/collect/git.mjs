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

// git show --shortstat --numstat 한 덩이에서 바뀐 양과 파일 이름을 읽는다. 파일 이름은 작업을 묶을 때 세션이 고친 파일과 맞춰 본다.
export function statOf(s = '') {
  const n = (re) => Number((re.exec(s) ?? [])[1] ?? 0);
  const paths = [];
  for (const m of s.matchAll(/^(?:\d+|-)\t(?:\d+|-)\t(.+)$/gm)) if (paths.length < 60) paths.push(m[1].trim());
  return { files: n(/(\d+) files? changed/), added: n(/(\d+) insertions?/), removed: n(/(\d+) deletions?/), paths };
}

// 지금 커밋되지 않은 파일(고친 것, 새로 만든 것). git 이 무시하는 파일은 빠진다. 폴더째 새것이면 "폴더/"로 온다.
export async function dirtyOf(top) {
  const out = await git(top, ['status', '--porcelain', '-z']);
  const files = [];
  const dirs = [];
  const parts = out.split('\0');
  for (let i = 0; i < parts.length; i++) {
    const e = parts[i];
    if (e.length < 4) continue;
    if (e[0] === 'R' || e[0] === 'C') i++; // 이름을 바꾼 줄은 옛 이름이 뒤따른다
    const full = (top + '/' + e.slice(3)).replace(/\\/g, '/').toLowerCase();
    (full.endsWith('/') ? dirs : files).push(full);
  }
  return { files, dirs };
}

export async function collectGit({ start, end, dirs = [] }) {
  const startMs = start.getTime();
  const endMs = end.getTime();
  const repos = new Map(); // 같은 저장소의 worktree 는 한 번만 본다
  const looked = new Set();
  const tops = new Map(); // worktree 마다 커밋 전인 파일이 달라서 폴더는 따로 센다
  for (const d of dirs) {
    if (!d || looked.has(d)) continue;
    looked.add(d);
    const r = repoOf(d);
    if (r) tops.set(r.top.toLowerCase(), r.top);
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
    const raw = await git(r.top, ['-c', 'core.quotepath=false', 'show', '--shortstat', '--numstat', '--no-renames', '--format=%x01%H', ...mine.map((c) => c.hash)]);
    for (const block of raw.split('\x01').slice(1)) {
      const nl = block.indexOf('\n');
      stats.set(block.slice(0, nl < 0 ? undefined : nl).trim(), nl < 0 ? '' : block.slice(nl));
    }
    for (const c of mine) {
      commits.push({ repo: r.top.split(/[\\/]/).pop(), repoPath: r.top, hash: c.hash.slice(0, 8), t: c.t, subject: c.subject, ...statOf(stats.get(c.hash)) });
    }
  }
  commits.sort((a, b) => a.t - b.t);
  // 고쳤는데 아직 커밋하지 않은 파일. "하다 만 일"을 가릴 때 쓴다.
  const dirty = { at: Date.now(), files: [], dirs: [] };
  for (const top of tops.values()) {
    const d = await dirtyOf(top);
    if (dirty.files.length < 3000) dirty.files.push(...d.files.slice(0, 1000));
    dirty.dirs.push(...d.dirs.slice(0, 200));
  }
  // tops: 이날 손댄 저장소(와 worktree)의 맨 위 폴더. 파일이 저장소 안의 것인지를 나중에 폴더를 뒤지지 않고 알 수 있다.
  return { available: true, repos: repos.size, commits, dirty, tops: [...tops.values()].map((t) => t.replace(/\\/g, '/').toLowerCase()) };
}
