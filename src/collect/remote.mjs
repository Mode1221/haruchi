// SSH 로 접속해 Claude Code 를 쓰는 서버에서 그날 대화 기록과 커밋을 읽어 온다.
// 서버에는 아무것도 설치하지 않고 아무것도 쓰지 않는다. 읽는 명령만 보내고, 받은 것은 이 컴퓨터에만 저장한다.
// 비밀번호를 묻지 않는다(BatchMode). 키로 접속되는 서버만 된다.
import { spawn } from 'node:child_process';
import { posix } from 'node:path';
import { HOST_OK } from '../config.mjs';
import { blank, eachLine, feed, settle, utcDates } from './claude-code.mjs';
import { statOf } from './git.mjs';
import { localLogins, readWho, WHO_SCRIPT } from './whose.mjs';

const SSH = ['-T', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', '-o', 'ServerAliveInterval=15', '-o', 'Compression=yes'];
const FILE = Buffer.from('@@haruchi-file ');
const starts = (buf, head) => buf.length >= head.length && buf.compare(head, 0, head.length, 0, head.length) === 0;
const pad = (n) => String(n).padStart(2, '0');
const utc = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())} UTC`;

// 명령은 인자가 아니라 표준 입력으로 보낸다. 운영체제마다 다른 따옴표 규칙을 타지 않는다.
function ssh(host, script, timeout = 120e3) {
  const child = spawn('ssh', [...SSH, '--', host, 'sh'], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  let err = '';
  child.stderr.on('data', (d) => { if (err.length < 4000) err += d; });
  const timer = setTimeout(() => { err += '\ntimed out'; child.kill(); }, timeout);
  const done = new Promise((res) => {
    child.on('error', (e) => res({ code: -1, err: e.code === 'ENOENT' ? 'ssh ENOENT' : String(e.message) }));
    child.on('close', (code) => res({ code, err }));
  }).finally(() => clearTimeout(timer));
  child.stdin.on('error', () => { /* 접속이 안 되면 입력이 먼저 닫힌다 */ });
  child.stdin.end(script);
  return { out: child.stdout, done };
}

// ssh 가 남긴 말을 사람이 알아볼 까닭으로 바꾼다.
export function why(err = '') {
  if (/ENOENT/.test(err)) return '이 컴퓨터에 ssh가 없어요.';
  if (/UNPROTECTED PRIVATE KEY|bad permissions/i.test(err)) return '키 파일 권한이 넓어서 ssh가 그 키를 쓰지 않았어요.';
  if (/Permission denied/i.test(err)) return '비밀번호 없이 키로 접속되지 않아요.';
  if (/Host key verification failed/i.test(err)) return '처음 접속하는 서버예요. 터미널에서 한 번 접속해 서버를 확인해 주세요.';
  if (/timed out|refused|Could not resolve|No route|unreachable/i.test(err)) return '서버에 연결하지 못했어요.';
  const last = err.split('\n').map((l) => l.trim()).filter(Boolean).pop() ?? '';
  return last ? `접속하지 못했어요: ${last.slice(0, 120)}` : '접속하지 못했어요.';
}

// 그날 이후로 바뀐 대화 기록 파일에서 그날 줄만 걸러 보낸다. 줄은 "{" 로 시작하므로 "@@" 표시와 섞이지 않는다.
const sessionScript = (start, needles) => `cd "\${CLAUDE_CONFIG_DIR:-$HOME/.claude}/projects" 2>/dev/null || { echo '@@haruchi-none'; exit 0; }
echo '@@haruchi-ok'
find . -mindepth 2 -maxdepth 2 -name '*.jsonl' -newermt '${utc(start)}' -print 2>/dev/null | while IFS= read -r f; do
  printf '\\n@@haruchi-file %s\\n' "$f"
  grep -a -F ${needles.map((n) => `-e '${n}'`).join(' ')} -e '{"type":"custom-title"' -e '{"type":"summary"' -- "$f" </dev/null
done
`;

// ssh 가 흘려 주는 줄을 세션으로 읽는다. 표시 줄이 나오기 전의 줄(서버가 접속할 때 찍는 말)은 버린다.
export async function readSessions(stream, host, { start, end }) {
  const startMs = start.getTime();
  const endMs = end.getTime();
  const needles = utcDates(start, end);
  const states = [];
  let reached = false;
  let s = null;
  await eachLine(stream, (line) => {
    if (line[0] === 64) {
      if (starts(line, FILE)) { s = blank(line.subarray(FILE.length).toString('utf8').trim()); s.host = host; states.push(s); return; }
      const mark = line.toString('utf8').trim();
      if (mark === '@@haruchi-ok' || mark === '@@haruchi-none') { reached = true; return; }
    }
    if (s) feed(s, line, startMs, endMs, needles);
  });
  return { reached: reached || states.length > 0, found: states.map((x) => x.id), sessions: settle(states) };
}

// 폴더마다 어느 저장소인지 알아내고, 저장소마다 그날 이 서버에서 만든 커밋(reflog 의 commit)과 바뀐 양을 보낸다.
const gitScript = (dirs, start, end) => `a=${Math.floor(start.getTime() / 1000)}; b=${Math.ceil(end.getTime() / 1000)}; seen='|'
while IFS= read -r d; do
  [ -d "$d" ] || continue
  top=$(git -C "$d" rev-parse --show-toplevel 2>/dev/null </dev/null) || continue
  [ -n "$top" ] || continue
  common=$(cd "$top" 2>/dev/null && cd "$(git rev-parse --git-common-dir 2>/dev/null </dev/null)" 2>/dev/null && pwd)
  printf '@@haruchi-dir %s\\t%s\\t%s\\n' "$d" "$top" "$common"
  case "$seen" in *"|$common|"*) continue;; esac
  seen="$seen$common|"
  lines=$(git -C "$top" log -g --all --date=unix --format='%H%x09%gd%x09%gs%x09%an%x09%s' 2>/dev/null </dev/null | awk -F'\\t' -v a="$a" -v b="$b" '$3 ~ /^commit/ { split($2, p, /[{}]/); t = p[2] + 0; if (t >= a && t < b && !s[$1]++) print }')
  [ -n "$lines" ] || continue
  printf '@@haruchi-repo %s\\n' "$top"
  printf '%s\\n' "$lines"
  printf '@@haruchi-stat\\n'
  git -C "$top" -c core.quotepath=false show --shortstat --numstat --no-renames --format='%x01%H' $(printf '%s\\n' "$lines" | cut -f1) 2>/dev/null </dev/null
  printf '\\n@@haruchi-end\\n'
done <<'HARUCHI_DIRS'
${dirs.join('\n')}
HARUCHI_DIRS
`;

const projectOf = (top, common) => (posix.basename(common || '') === '.git' ? posix.basename(posix.dirname(common)) : posix.basename(top));

export function readCommits(text, host, { start, end }) {
  const startMs = start.getTime();
  const endMs = end.getTime();
  const dirs = new Map(); // 폴더 → 프로젝트 이름
  const tops = new Map(); // 저장소 → 프로젝트 이름
  const commits = [];
  const seen = new Set();
  let top = '';
  let mine = [];
  let stat = null;
  const flush = () => {
    if (top && mine.length) {
      const stats = new Map();
      for (const block of (stat ?? '').split('\x01').slice(1)) {
        const nl = block.indexOf('\n');
        stats.set(block.slice(0, nl < 0 ? undefined : nl).trim(), nl < 0 ? '' : block.slice(nl));
      }
      for (const c of mine) {
        const s = stats.get(c.hash) ?? '';
        commits.push({
          repo: posix.basename(top), repoPath: top, project: tops.get(top) || posix.basename(top), host, hash: c.hash.slice(0, 8), t: c.t, subject: c.subject, author: c.author,
          ...statOf(s),
        });
      }
    }
    top = ''; mine = []; stat = null;
  };
  for (const line of text.split('\n')) {
    if (line.startsWith('@@haruchi-dir ')) {
      const [d, t, common] = line.slice(14).split('\t');
      if (d && t) { const name = projectOf(t, common); dirs.set(d, name); tops.set(t, name); }
    } else if (line.startsWith('@@haruchi-repo ')) { flush(); top = line.slice(15).trim(); }
    else if (line === '@@haruchi-stat') stat = '';
    else if (line === '@@haruchi-end') flush();
    else if (stat !== null) stat += line + '\n';
    else if (top) {
      const [hash, gd, gs, author, ...rest] = line.split('\t');
      const subject = rest.join('\t');
      if (!hash || !gs || !/^commit( \((amend|initial|merge)\))?:/.test(gs)) continue;
      const t = Number((/@\{(\d+)\}/.exec(gd ?? '') ?? [])[1]) * 1000;
      if (!(t >= startMs && t < endMs) || seen.has(hash)) continue;
      seen.add(hash);
      mine.push({ hash, t, subject: subject ?? '', author: author ?? '' });
    }
  }
  flush();
  commits.sort((a, b) => a.t - b.t);
  return { dirs, commits };
}

const clean = (d) => typeof d === 'string' && d.startsWith('/') && d.length < 400 && !/[\u0000-\u001f]/.test(d);

// 지금 서버에서 돌고 있는 세션이 이 컴퓨터의 접속에서 열렸는지. 알아내지 못하면 null.
async function whoOn(host, local) {
  if (!local) return null;
  const a = ssh(host, WHO_SCRIPT, 30e3);
  let text = '';
  try { for await (const chunk of a.out) { if (text.length < 4e6) text += chunk; } } catch { return null; }
  await a.done;
  const late = (Date.now() - local.at) / 1000;
  try { return readWho(text, (local.by.get(host) ?? []).map((age) => age + late)); } catch { return null; }
}

async function one(host, { start, end, wantSessions, wantCommits, local }) {
  const a = ssh(host, sessionScript(start, utcDates(start, end, true)));
  let got;
  try { got = await readSessions(a.out, host, { start, end }); } catch { got = { reached: false, found: [], sessions: [] }; }
  const r = await a.done;
  if (!got.reached) return { host, ok: false, error: why(r.err), sessions: [], found: [], commits: [] };
  const sessions = wantSessions ? got.sessions : [];
  let dirs = new Map();
  let commits = [];
  const ask = [...new Set(got.sessions.flatMap((s) => [s.cwd, ...s.files.map((f) => posix.dirname(f))]).filter(clean))].slice(0, 300);
  if (ask.length) {
    const b = ssh(host, gitScript(ask, start, end), 60e3);
    let text = '';
    try { for await (const chunk of b.out) { if (text.length < 8e6) text += chunk; } } catch { /* 커밋 없이 진행 */ }
    await b.done;
    ({ dirs, commits } = readCommits(text, host, { start, end }));
  }
  // 프로젝트는 고친 파일이 가장 많은 저장소, 없으면 연 폴더의 저장소, 그것도 없으면 폴더 이름.
  for (const s of sessions) {
    const votes = new Map();
    for (const f of s.files) { const name = dirs.get(posix.dirname(f)); if (name) votes.set(name, (votes.get(name) ?? 0) + 1); }
    s.project = [...votes.entries()].sort((x, y) => y[1] - x[1])[0]?.[0] || dirs.get(s.cwd) || posix.basename(s.cwd || '') || '기타';
  }
  return { host, ok: true, error: '', sessions, found: got.found, commits: wantCommits ? commits : [], who: await whoOn(host, local) };
}

export async function collectRemote({ start, end, hosts = [], wantSessions = true, wantCommits = true }) {
  const list = hosts.filter((h) => HOST_OK.test(h));
  const local = list.length ? await localLogins(list).catch(() => null) : null; // 내 ssh 를 띄우기 전에 본다
  const results = await Promise.all(list.map((h) => one(h, { start, end, wantSessions, wantCommits, local }).catch((e) => ({ host: h, ok: false, error: why(String(e?.message ?? e)), sessions: [], found: [], commits: [] }))));
  return {
    sessions: results.flatMap((r) => r.sessions),
    found: results.flatMap((r) => r.found),
    commits: results.flatMap((r) => r.commits),
    hosts: results.map((r) => ({ host: r.host, ok: r.ok, error: r.error, sessions: r.sessions.length, commits: r.commits.length })),
    who: Object.fromEntries(results.filter((r) => r.who).map((r) => [r.host, r.who])),
  };
}

// 설정 창의 "접속 확인": 접속되는지, Claude Code 대화 기록이 있는지만 본다.
export async function checkRemotes(hosts = []) {
  const script = `cd "\${CLAUDE_CONFIG_DIR:-$HOME/.claude}/projects" 2>/dev/null || { echo '@@haruchi-none'; exit 0; }
echo "@@haruchi-ok $(find . -mindepth 2 -maxdepth 2 -name '*.jsonl' 2>/dev/null | wc -l)"
`;
  return Promise.all(hosts.filter((h) => HOST_OK.test(h)).slice(0, 20).map(async (host) => {
    const a = ssh(host, script, 30e3);
    let text = '';
    try { for await (const chunk of a.out) { if (text.length < 1e5) text += chunk; } } catch { /* 아래에서 실패로 본다 */ }
    const r = await a.done;
    const m = /@@haruchi-(ok|none)\s*(\d*)/.exec(text);
    if (!m) return { host, ok: false, error: why(r.err), files: 0 };
    return { host, ok: true, error: '', files: m[1] === 'ok' ? Number(m[2] || 0) : 0 };
  }));
}
