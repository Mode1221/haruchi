// 여럿이 같은 서버 계정을 쓸 때, 서버에서 돌고 있는 Claude Code 세션이 "이 컴퓨터에서 연 접속"에서 열렸는지 알아낸다.
//  1. 이 컴퓨터에서 그 서버로 나가 있는 ssh 프로세스가 언제 시작했는지 본다.
//  2. 서버에서 같은 주소로 들어온 접속 가운데 그때 시작한 것을 찾는다. 그것이 이 컴퓨터의 접속이다.
//  3. 돌고 있는 claude 프로세스마다, 그 접속 아래에서 떴는지(터미널) 그 접속에 붙은 편집기 창이 만든 터미널에서 떴는지 본다.
// 서버에는 아무것도 쓰지 않는다. 프로세스 목록과 접속 목록만 읽는다.
import { spawn } from 'node:child_process';
import { HOST_OK } from '../config.mjs';

function run(cmd, args, timeout = 10e3) {
  return new Promise((res) => {
    let child;
    try { child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }); } catch { return res(null); }
    let out = '';
    const timer = setTimeout(() => child.kill(), timeout);
    child.stdout.on('data', (d) => { if (out.length < 2e6) out += d; });
    child.on('error', () => { clearTimeout(timer); res(null); });
    child.on('close', (code) => { clearTimeout(timer); res(code === 0 ? out : null); });
  });
}

// "[[날-]시:]분:초" 를 초로.
export function secondsOf(etime) {
  const m = /^(?:(?:(\d+)-)?(\d+):)?(\d+):(\d+)$/.exec(String(etime).trim());
  return m ? Number(m[1] ?? 0) * 86400 + Number(m[2] ?? 0) * 3600 + Number(m[3]) * 60 + Number(m[4]) : NaN;
}

// ssh 명령줄에서 접속할 곳을 뽑는다. 값을 받는 옵션은 건너뛴다.
const WITH_VALUE = 'BbcDEeFIiJLlmOoPpQRSWw';
export function destOf(commandLine) {
  const tokens = [...String(commandLine ?? '').matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2]);
  if (!/(^|[\\/])ssh(\.exe)?$/i.test(tokens[0] ?? '')) return null;
  let port = '';
  for (let i = 1; i < tokens.length; i++) {
    const t = tokens[i];
    if (t === '--') return tokens[i + 1] ? { dest: tokens[i + 1], port } : null;
    if (!t.startsWith('-') || t === '-') return { dest: t, port };
    for (let j = 1; j < t.length; j++) {
      if (!WITH_VALUE.includes(t[j])) continue;
      const value = t.slice(j + 1) || tokens[++i] || '';
      if (t[j] === 'p') port = value;
      break;
    }
  }
  return null;
}

// 이 컴퓨터에서 돌고 있는 ssh 프로세스: [{ age(초), dest, port }]. 알아내지 못하면 null.
async function sshProcesses() {
  if (process.platform === 'win32') {
    const script = "$ErrorActionPreference='Stop'; '@@ok'; Get-CimInstance Win32_Process -Filter \"Name='ssh.exe'\" | ForEach-Object { [string][int]((Get-Date) - $_.CreationDate).TotalSeconds + [char]9 + $_.CommandLine }";
    const out = await run('powershell', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], 20e3);
    if (!out || !out.includes('@@ok')) return null;
    return out.split(/\r?\n/).map((l) => { const i = l.indexOf('\t'); return i < 0 ? null : { age: Number(l.slice(0, i)), ...destOf(l.slice(i + 1)) }; }).filter((p) => p?.dest && Number.isFinite(p.age));
  }
  const out = await run('ps', ['axo', 'etime=,args=']);
  if (out === null) return null;
  return out.split('\n').map((l) => { const m = /^\s*(\S+)\s+(.*)$/.exec(l); return m ? { age: secondsOf(m[1]), ...destOf(m[2]) } : null; }).filter((p) => p?.dest && Number.isFinite(p.age));
}

// 접속할 곳이 실제로 어느 서버 어느 포트인지(~/.ssh/config 를 거쳐서). 이름이 달라도 같은 서버면 같게 나온다.
async function resolve(dest, port, cache) {
  const key = `${dest} ${port}`;
  if (!cache.has(key)) {
    const out = HOST_OK.test(dest) ? await run('ssh', ['-G', ...(port && /^\d+$/.test(port) ? ['-p', port] : []), '--', dest]) : null;
    const get = (name) => (new RegExp(`^${name} (.+)$`, 'mi').exec(out ?? '') ?? [])[1]?.trim().toLowerCase() ?? '';
    cache.set(key, out && get('hostname') ? `${get('hostname')}:${get('port') || '22'}` : '');
  }
  return cache.get(key);
}

// 서버마다, 이 컴퓨터에서 그 서버로 나가 있는 ssh 가 몇 초 전에 시작했는지. 알아내지 못하면 null(그러면 아무것도 가르지 않는다).
export async function localLogins(hosts) {
  const procs = await sshProcesses();
  if (!procs) return null;
  const at = Date.now();
  const cache = new Map();
  const by = new Map();
  for (const host of hosts) {
    const target = await resolve(host, '', cache);
    const ages = [];
    if (target) for (const p of procs) if (await resolve(p.dest, p.port, cache) === target) ages.push(p.age);
    by.set(host, ages);
  }
  return { at, by };
}

export const WHO_SCRIPT = `echo "@@haruchi-who \${SSH_CLIENT%% *}"
echo '@@ps'
ps -eo pid=,ppid=,etimes=,comm= 2>/dev/null | head -20000
echo '@@tcp'
ss -tnpH 2>/dev/null | grep -F 'pid=' | head -5000
echo '@@unix'
ss -xlpH 2>/dev/null | grep -F 'vscode-git' | head -500
echo '@@claude'
d="\${CLAUDE_CONFIG_DIR:-$HOME/.claude}"
for p in $(pgrep -u "$(id -u)" -x claude 2>/dev/null | head -300); do
  [ -r "/proc/$p/environ" ] || continue
  sid=$(grep -o '"sessionId":"[^"]*"' "$d/sessions/$p.json" 2>/dev/null | head -1 | cut -d'"' -f4)
  [ -n "$sid" ] || continue
  sock=$(tr '\\0' '\\n' < "/proc/$p/environ" 2>/dev/null | grep '^VSCODE_GIT_IPC_HANDLE=' | head -1 | cut -d= -f2-)
  printf '%s\\t%s\\t%s\\n' "$p" "$sid" "$sock"
done
echo '@@haruchi-who-end'
`;

const bare = (addr) => String(addr ?? '').replace(/^\[|\]$/g, '').replace(/^::ffff:/i, '').replace(/%.*$/, '');
const split = (ap) => { const i = String(ap).lastIndexOf(':'); return i < 0 ? [bare(ap), ''] : [bare(ap.slice(0, i)), ap.slice(i + 1)]; };
const loop = (ip) => ip === '::1' || ip.startsWith('127.');

// 서버가 보낸 목록을 읽어 세션을 가른다. ages: 이 컴퓨터의 ssh 가 (서버가 답한 때 기준으로) 몇 초 전에 시작했는지.
// 돌려주는 것: { me: [세션], other: [세션] }. 어느 접속에서 열렸는지 알 수 없는 세션은 어디에도 넣지 않는다.
export function readWho(text, ages = []) {
  const head = /@@haruchi-who[ \t]*(\S*)/.exec(text);
  if (!head || !text.includes('@@haruchi-who-end')) return null;
  const myIp = bare(head[1]);
  const parts = {};
  let cur = '';
  for (const l of text.split(/\r?\n/)) { if (l.startsWith('@@')) cur = l.slice(2).trim(); else (parts[cur] ??= []).push(l); }
  const part = (name) => (parts[name] ?? []).join('\n');
  const ps = new Map();
  for (const l of part('ps').split('\n')) { const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)/.exec(l); if (m) ps.set(m[1], { pid: m[1], ppid: m[2], age: Number(m[3]), sshd: m[4].startsWith('sshd') }); }
  const tcp = part('tcp').split('\n').map((l) => { const c = l.trim().split(/\s+/); return c.length < 5 ? null : { local: c[3], peer: c[4], pids: [...l.matchAll(/pid=(\d+)/g)].map((m) => m[1]) }; }).filter(Boolean);

  // 밖에서 들어온 접속 하나 = sshd 가 쥔 소켓 하나. 접속이 시작한 때는 그 접속을 처음 받은 sshd 가 뜬 때다(로그인이 끝난 때가 아니다).
  const first = (pid) => { let p = ps.get(pid); while (p && ps.get(p.ppid)?.sshd && ps.get(ps.get(p.ppid).ppid)?.sshd) p = ps.get(p.ppid); return p; };
  const logins = [];
  for (const s of tcp) {
    const [ip] = split(s.peer);
    const pids = s.pids.filter((p) => ps.get(p)?.sshd);
    if (!pids.length || loop(ip)) continue;
    logins.push({ ip, pids: new Set(pids), age: Math.max(...pids.map((p) => first(p)?.age ?? 0)), mine: false });
  }
  // 이 컴퓨터의 ssh 하나에, 같은 주소에서 그때(서버가 몇 초 늦게 받는다) 들어온 접속 하나.
  for (const a of ages) {
    const near = logins.filter((g) => g.ip === myIp && a - g.age >= -3 && a - g.age <= 12).sort((x, y) => Math.abs(a - x.age) - Math.abs(a - y.age))[0];
    if (near) near.mine = true;
  }
  const proven = logins.some((g) => g.mine); // 이 컴퓨터의 접속을 하나라도 찾았을 때만, 같은 주소의 다른 접속을 남의 것으로 본다

  const loginOf = (pid) => { let p = ps.get(pid); for (let i = 0; p && i < 12; i++) { const g = logins.find((x) => x.pids.has(p.pid)); if (g) return g; p = ps.get(p.ppid); } return null; };
  // 편집기 창(확장 호스트)에 서버 안에서 붙어 있는 접속: 그 창이 쥔 소켓의 맞은편을 쥔 프로세스에서 위로 올라가 찾는다.
  const feeding = (pid) => {
    const found = new Set();
    for (const s of tcp) {
      if (!s.pids.includes(pid) || !loop(split(s.peer)[0])) continue;
      for (const o of tcp) if (o.local === s.peer && o.peer === s.local) for (const p of o.pids) { const g = loginOf(p); if (g) found.add(g); }
    }
    return found;
  };
  const listeners = new Map();
  for (const l of part('unix').split('\n')) { const path = (/(\S*vscode-git-\S+\.sock)/.exec(l) ?? [])[1]; if (path) listeners.set(path, [...l.matchAll(/pid=(\d+)/g)].map((m) => m[1])); }

  const out = { me: [], other: [] };
  for (const l of part('claude').split('\n')) {
    const [pid, sid, sock] = l.split('\t');
    if (!pid || !/^[A-Za-z0-9_-]{8,80}$/.test(sid ?? '')) continue;
    const under = loginOf(pid);
    const from = under ? new Set([under]) : new Set((listeners.get(sock) ?? []).flatMap((p) => [...feeding(p)]));
    if (!from.size) continue;
    const list = [...from];
    if (list.every((g) => g.mine)) out.me.push(sid);
    else if (list.every((g) => !g.mine && (g.ip !== myIp || proven))) out.other.push(sid);
  }
  return out;
}
