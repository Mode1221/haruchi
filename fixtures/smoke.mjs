// 빌린 기기(GitHub Actions)에서 설치부터 지우기까지를 실제로 해 본다. Windows, macOS, Linux 에서 같은 순서로 돈다.
// 홈 폴더에 진짜로 설치하므로 자기 컴퓨터에서는 돌리지 않는다(CI 가 아니면 바로 멈춘다).
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir, platform, release, userInfo } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

if (!process.env.CI) { console.error('CI 에서만 돌려요. 이 스크립트는 홈 폴더에 실제로 설치해요.'); process.exit(1); }
// 검사할 바로 그 커밋을 설치한다. main 묶음은 올린 직후 예전 것이 나올 수 있다.
if (/^[0-9a-f]{40}$/.test(process.env.GITHUB_SHA ?? '')) process.env.HARUCHI_FROM = process.env.GITHUB_SHA;

const OS = platform();
const WIN = OS === 'win32';
const MAC = OS === 'darwin';
const HOME = homedir();
const DATA = join(HOME, '.haruchi');
const BIN = join(DATA, 'app', 'bin', 'haruchi.mjs');
const BASE = 'http://127.0.0.1:4747';
const REPO = process.env.GITHUB_REPOSITORY || 'Mode1221/haruchi';
const LAUNCH = join(DATA, WIN ? 'haruchi.cmd' : 'haruchi');
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = process.env.SMOKE_INSTALL === 'script'; // install.ps1 / install.sh 로 깔아 본다
const where = `${OS} ${release()}, ${SCRIPT ? '설치 스크립트' : 'node ' + process.version}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const passed = [];
const failed = [];
// 한 단계가 틀려도 끝까지 가서, 무엇이 되고 무엇이 안 되는지 한 번에 본다.
async function step(name, fn) {
  try { const note = await fn(); passed.push(note ? `${name}: ${note}` : name); console.log(`ok   ${name}${note ? ' (' + note + ')' : ''}`); }
  catch (e) { const msg = String(e?.message ?? e).slice(0, 600); failed.push(`${name}: ${msg}`); console.log(`FAIL ${name}: ${msg}`); }
}
const must = (cond, msg) => { if (!cond) throw new Error(msg); };
function run(cmd, args = [], opt = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: 240000, ...opt });
  return { code: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim(), err: r.error?.message ?? '' };
}
// 설치가 만들어 주는 짧은 명령으로 부른다(전용 Node 로 깐 경우에도 같은 명령이다).
const cli = (...args) => (WIN ? run(`"${LAUNCH}"`, args, { shell: true }) : run(LAUNCH, args));
const isUp = () => /떠 있어요/.test(cli('status').out);
async function waitUp(want, ms = 15000) { for (let t = 0; t < ms; t += 500) { if (isUp() === want) return true; await sleep(500); } return isUp() === want; }

// ---- 모을 거리 만들기: 커밋 하나, Claude Code 대화 하나, 브라우저 방문 셋 ----
const work = join(HOME, 'haruchi-smoke', 'repo');
const now = new Date();
let profileId = '';

await step('모을 거리 만들기', async () => {
  mkdirSync(work, { recursive: true });
  writeFileSync(join(work, 'list.js'), 'export const list = [];\n');
  const git = (...a) => { const r = run('git', ['-C', work, '-c', 'user.name=smoke', '-c', 'user.email=smoke@example.com', ...a]); must(r.code === 0, `git ${a[0]}: ${r.out || r.err}`); };
  git('init', '-q');
  git('add', '.');
  git('commit', '-q', '-m', '회원 목록에 검색 추가');

  const dir = join(HOME, '.claude', 'projects', '-haruchi-smoke-repo');
  mkdirSync(dir, { recursive: true });
  const at = (sec) => new Date(now.getTime() - sec * 1000).toISOString();
  const lines = [
    { parentUuid: null, type: 'user', timestamp: at(120), cwd: work, gitBranch: 'main', message: { role: 'user', content: '회원 목록에 검색 넣어 줘' } },
    { parentUuid: 'p', type: 'assistant', timestamp: at(60), cwd: work, message: { model: 'm', content: [{ type: 'tool_use', name: 'Edit', input: { file_path: join(work, 'list.js') } }, { type: 'text', text: '넣었어요' }] } },
  ];
  writeFileSync(join(dir, '11111111-2222-3333-4444-555555555555.jsonl'), lines.map((l) => JSON.stringify(l)).join('\n') + '\n');

  // 크롬 방문 기록과 같은 모양의 파일을 크롬이 쓰는 자리에 둔다. 다른 기기에서 넘어온 방문 하나는 빠져야 한다.
  const root = WIN ? join(process.env.LOCALAPPDATA || join(HOME, 'AppData', 'Local'), 'Google', 'Chrome', 'User Data')
    : MAC ? join(HOME, 'Library', 'Application Support', 'Google', 'Chrome')
      : join(process.env.XDG_CONFIG_HOME || join(HOME, '.config'), 'google-chrome');
  const name = ['Default', 'Profile 1', 'Profile 2', 'Profile 3'].find((n) => !existsSync(join(root, n, 'History')));
  must(name, '빈 프로필 자리가 없어요.');
  mkdirSync(join(root, name), { recursive: true });
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(join(root, name, 'History'));
  db.exec('CREATE TABLE urls(id INTEGER PRIMARY KEY, url TEXT, title TEXT); CREATE TABLE visits(id INTEGER PRIMARY KEY, url INTEGER, visit_time INTEGER, originator_cache_guid TEXT);');
  const t = (BigInt(now.getTime() - 90000) + 11644473600000n) * 1000n;
  const url = db.prepare('INSERT INTO urls(id, url, title) VALUES (?, ?, ?)');
  const visit = db.prepare('INSERT INTO visits(url, visit_time, originator_cache_guid) VALUES (?, ?, ?)');
  url.run(1, 'https://example.com/docs/page', 'Example Docs'); visit.run(1, t, '');
  url.run(2, 'https://www.google.com/search?q=haruchi+smoke', 'haruchi smoke - Google'); visit.run(2, t + 1000n, '');
  url.run(3, 'https://example.org/synced', 'From another device'); visit.run(3, t + 2000n, 'other-device');
  db.close();
  profileId = `Chrome/${name}`;
  return profileId;
});

// ---- 설치: README 에 적힌 한 줄 그대로, 또는 Node 없는 컴퓨터용 설치 스크립트 ----
await step(SCRIPT ? '설치 스크립트(전용 Node 받기)' : '한 줄 설치', async () => {
  const env = { ...process.env, HARUCHI_OWN_NODE: '1' }; // 빌린 기기에 깔린 Node 를 쓰지 않고 받아 오는 길을 본다
  const r = !SCRIPT ? run('npx', ['-y', `github:${REPO}`, 'install', '--no-open'], { shell: true })
    : WIN ? run('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(ROOT, 'install.ps1'), '--no-open'], { env })
      : run('sh', [join(ROOT, 'install.sh'), '--no-open'], { env });
  console.log(r.out);
  must(r.code === 0, `끝난 값 ${r.code}: ${r.out.slice(-400) || r.err}`);
  must(existsSync(BIN), '프로그램이 ~/.haruchi/app 에 없어요.');
  must(/캘린더: http/.test(r.out), '캘린더 주소가 나오지 않았어요.');
  return (/버전 ([\d.]+)/.exec(r.out) ?? [])[1] ?? '';
});

await step('짧은 명령', async () => {
  must(existsSync(LAUNCH), '명령 파일이 없어요.');
  const own = join(DATA, 'node', WIN ? 'node.exe' : join('bin', 'node'));
  if (SCRIPT) {
    must(existsSync(own), '전용 Node 가 없어요.');
    must(readFileSync(LAUNCH, 'utf8').includes(own), `명령 파일이 전용 Node 를 쓰지 않아요: ${readFileSync(LAUNCH, 'utf8')}`);
    const v = run(own, ['-v']).out;
    must(/^v\d+\./.test(v), `전용 Node 가 돌지 않아요: ${v}`);
    return `전용 Node ${v}`;
  }
});

await step('캘린더가 떠 있는지', async () => { must(await waitUp(true), cli('status').out); });

if (!WIN) await step('열쇠와 기록 폴더 권한', async () => {
  const mode = (p) => (statSync(p).mode & 0o777).toString(8);
  must(mode(join(DATA, 'token')) === '600', `token ${mode(join(DATA, 'token'))}`);
  must(mode(DATA) === '700', `.haruchi ${mode(DATA)}`);
});

// ---- 켤 때 저절로 뜨기: 끈 다음, 등록된 그대로 다시 띄워 본다 ----
await step('저절로 뜨기 등록', async () => {
  must(/껐어요/.test(cli('stop').out) && await waitUp(false), '캘린더가 꺼지지 않았어요.');
  let how = '';
  if (WIN) {
    const q = run('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', '/v', 'haruchi']);
    const line = (/REG_SZ\s+(.+)/.exec(q.out) ?? [])[1];
    must(line, `시작 프로그램에 없어요: ${q.out}`);
    const r = run(line.trim(), [], { shell: true });
    must(r.code === 0, `등록된 줄이 돌지 않아요: ${r.out || r.err}`);
    how = '시작 프로그램에 적힌 줄을 실행';
  } else if (MAC) {
    const plist = join(HOME, 'Library', 'LaunchAgents', 'local.haruchi.plist');
    must(existsSync(plist), 'LaunchAgent 파일이 없어요.');
    const lint = run('plutil', ['-lint', plist]);
    must(lint.code === 0, `plist 가 틀렸어요: ${lint.out}`);
    const boot = run('launchctl', ['bootstrap', `gui/${userInfo().uid}`, plist]);
    must(boot.code === 0, `launchd 가 받아 주지 않아요: ${boot.out || boot.err}`);
    how = 'launchd 에 올려서 실행';
  } else {
    const file = join(process.env.XDG_CONFIG_HOME || join(HOME, '.config'), 'autostart', 'haruchi.desktop');
    must(existsSync(file), 'autostart 파일이 없어요.');
    const line = (/^Exec=(.+)$/m.exec(readFileSync(file, 'utf8')) ?? [])[1];
    must(line, 'Exec 줄이 없어요.');
    const r = run('sh', ['-c', line]);
    must(r.code === 0, `Exec 줄이 돌지 않아요: ${r.out || r.err}`);
    how = 'autostart 의 Exec 줄을 실행';
  }
  must(await waitUp(true, 20000), '등록된 방법으로 띄웠는데 캘린더가 뜨지 않았어요.');
  return how;
});
if (!isUp()) cli('start'); // 위 단계가 틀렸어도 뒤 단계는 이어서 본다

// ---- 화면과 설정 ----
const token = existsSync(join(DATA, 'token')) ? readFileSync(join(DATA, 'token'), 'utf8').trim() : '';
const keyed = { 'content-type': 'application/json', 'x-haruchi': '1', 'x-haruchi-key': token };
let cookie = '';

await step('열쇠 없이는 안 열림', async () => {
  must((await fetch(`${BASE}/`)).status === 401, '열쇠 없이 화면이 열렸어요.');
  must((await fetch(`${BASE}/api/config`)).status === 401, '열쇠 없이 설정이 읽혔어요.');
});

await step('들어가는 주소로 화면 열기', async () => {
  const link = cli('open', '--print').out.split(/\s+/).find((s) => s.startsWith('http'));
  must(link, '들어가는 주소가 나오지 않았어요.');
  const r = await fetch(link, { redirect: 'manual' });
  cookie = (r.headers.get('set-cookie') ?? '').split(';')[0];
  must(r.status === 302 && cookie.startsWith('haruchi_k='), `입장이 안 돼요 (${r.status}).`);
  const page = await fetch(`${BASE}/`, { headers: { cookie } });
  must(page.status === 200 && (await page.text()).includes('하루치'), '화면이 오지 않았어요.');
  must((await fetch(link, { redirect: 'manual' })).status === 403, '같은 주소가 두 번 쓰였어요.');
});

await step('브라우저 프로필 고르기', async () => {
  const { profiles } = await (await fetch(`${BASE}/api/profiles`, { headers: keyed })).json();
  must(profiles.some((p) => p.id === profileId), `프로필 목록에 없어요: ${JSON.stringify(profiles.map((p) => p.id))}`);
  const saved = await (await fetch(`${BASE}/api/config`, { method: 'POST', headers: keyed, body: JSON.stringify({ guided: true, browser: { accounts: [], profiles: [profileId], excludeDomains: [] } }) })).json();
  must(saved.browser?.profiles?.includes(profileId), '설정이 저장되지 않았어요.');
});

// 의견 보내기: 빈 글은 밖으로 나가지 않고 여기서 막힌다(시험에서 진짜 의견을 보내지는 않는다).
await step('의견 보내기는 빈 글을 보내지 않음', async () => {
  const r = await fetch(`${BASE}/api/feedback`, { method: 'POST', headers: keyed, body: JSON.stringify({ text: '   ' }) });
  const j = await r.json();
  must(r.status === 500 && /보낼 글/.test(j.error ?? ''), `응답 ${r.status}: ${JSON.stringify(j)}`);
});

// ---- 모으기 ----
let day = '';
await step('기록 모으기', async () => {
  const r = cli('collect');
  const m = /(\d{4}-\d{2}-\d{2}): 세션 (\d+)개\(지시 (\d+)번\), 커밋 (\d+)건, 검색 (\d+)번, 방문 (\d+)번/.exec(r.out);
  must(m, `모으기 결과가 이상해요: ${r.out || r.err}`);
  day = m[1];
  const [sessions, prompts, commits, searches, pages] = m.slice(2).map(Number);
  must(sessions === 1 && prompts === 1, `AI 세션 ${sessions}개, 지시 ${prompts}번 (1개, 1번이어야 해요)`);
  must(commits === 1, `커밋 ${commits}건 (1건이어야 해요)`);
  must(searches === 1 && pages === 1, `검색 ${searches}번, 방문 ${pages}번 (1번씩이어야 해요. 다른 기기 방문은 빠져야 해요)`);
  return m[0];
});

await step('캘린더에 그날이 보이는지', async () => {
  must(day && cookie, '앞 단계가 끝나지 않았어요.');
  const month = await (await fetch(`${BASE}/api/month?ym=${day.slice(0, 7)}`, { headers: { cookie } })).json();
  const c = month.days?.[day]?.counts;
  must(c && c.sessions === 1 && c.commits === 1 && c.pages === 1, `달 화면의 숫자: ${JSON.stringify(c)}`);
  const { rec } = await (await fetch(`${BASE}/api/day?d=${day}`, { headers: { cookie } })).json();
  const s = rec.sources.claudeCode.sessions[0];
  must(s.project === 'repo', `프로젝트 이름이 ${s.project} (repo 여야 해요)`);
  must(s.files.length === 1, `바꾼 파일 ${s.files.length}개`);
  must(rec.sources.git.commits[0].subject === '회원 목록에 검색 추가', `커밋 제목: ${rec.sources.git.commits[0].subject}`);
});

await step('AI에게 넘길 글', async () => {
  const r = cli('material', day);
  must(r.out.includes('회원 목록에 검색 넣어 줘') && r.out.includes('업무 내용 정리'), `넘길 글이 이상해요: ${r.out.slice(0, 200)}`);
});

await step('정리본 저장과 찾기', async () => {
  const text = `${day.slice(2).replaceAll('-', '.')} 업무 내용 정리\n1. repo: 회원 목록에 검색 추가`;
  const saved = await fetch(`${BASE}/api/summary`, { method: 'POST', headers: keyed, body: JSON.stringify({ d: day, text }) });
  must(saved.status === 200, `저장이 안 돼요 (${saved.status}).`);
  const found = await (await fetch(`${BASE}/api/search?q=${encodeURIComponent('검색 추가')}`, { headers: { cookie } })).json();
  must(JSON.stringify(found).includes(day), '찾기에 그날이 나오지 않아요.');
});

// ---- 새 버전 받기, 지우기 ----
await step('새 버전 받기', async () => {
  const r = cli('update');
  must(r.code === 0 && /버전 [\d.]+ → [\d.]+/.test(r.out), r.out || r.err);
  must(await waitUp(true), '받은 뒤 캘린더가 뜨지 않았어요.');
});

await step('설치 되돌리기', async () => {
  const r = cli('uninstall');
  must(r.code === 0, r.out || r.err);
  must(await waitUp(false), '캘린더가 꺼지지 않았어요.');
  if (WIN) must(run('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', '/v', 'haruchi']).code !== 0, '시작 프로그램에 남아 있어요.');
  else if (MAC) must(!existsSync(join(HOME, 'Library', 'LaunchAgents', 'local.haruchi.plist')), 'LaunchAgent 파일이 남아 있어요.');
  else must(!existsSync(join(process.env.XDG_CONFIG_HOME || join(HOME, '.config'), 'autostart', 'haruchi.desktop')), 'autostart 파일이 남아 있어요.');
  must(existsSync(join(DATA, 'days', `${day}.json`)), '모은 기록까지 지워졌어요.');
});
if (MAC) run('launchctl', ['bootout', `gui/${userInfo().uid}/local.haruchi`]);

// ---- 결과: 기록을 내려받지 않아도 보이게 실행 화면의 알림과 요약에 적는다 ----
const esc = (s) => String(s).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
const total = passed.length + failed.length;
if (failed.length) {
  const log = existsSync(join(DATA, 'server.log')) ? readFileSync(join(DATA, 'server.log'), 'utf8').trim().split('\n').slice(-8).join('\n') : '';
  for (const f of failed) console.log(`::error title=${esc(where)}::${esc(f)}`);
  if (log) console.log(`::warning title=server.log (${esc(where)})::${esc(log.slice(-900))}`);
} else console.log(`::notice title=${esc(where)}::${total}단계 모두 통과`);
if (process.env.GITHUB_STEP_SUMMARY) {
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, [`### ${where}`, '', ...passed.map((p) => `- 통과: ${p}`), ...failed.map((f) => `- **실패**: ${f}`), ''].join('\n'));
}
process.exit(failed.length ? 1 : 0);
