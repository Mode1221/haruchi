// 예전 이름(worklog)으로 설치한 컴퓨터에서 새로 설치할 때: 기록 폴더와 등록을 새 이름으로 옮긴다.
import { execFileSync, execSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { homedir, platform } from 'node:os';
import { join } from 'node:path';

const OLD = 'worklog';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function adoptLegacy() {
  if (process.env.HARUCHI_HOME) return null;
  const from = join(homedir(), `.${OLD}`);
  const to = join(homedir(), '.haruchi');
  if (!existsSync(from)) return null;
  if (existsSync(to)) {
    // 새 폴더가 빈 틀(기록도 설정도 프로그램도 없음)일 때만 치우고 옮긴다. 뭐라도 들어 있으면 손대지 않는다.
    const used = ['config.json', 'token', 'app'].some((f) => existsSync(join(to, f))) || (existsSync(join(to, 'days')) && readdirSync(join(to, 'days')).length > 0);
    if (used) return null;
  }

  // 예전 캘린더가 떠 있으면 끈다(폴더를 붙잡고 있어서 이름을 바꿀 수 없다).
  let port = 4747;
  let token = '';
  try { port = Number(JSON.parse(readFileSync(join(from, 'config.json'), 'utf8')).port) || 4747; } catch { /* 기본 포트 */ }
  try { token = readFileSync(join(from, 'token'), 'utf8').trim(); } catch { /* 열쇠 없이 진행 */ }
  const url = `http://127.0.0.1:${port}/api`;
  const up = async () => { try { return (await (await fetch(`${url}/ping`, { signal: AbortSignal.timeout(1000) })).json()).app === OLD; } catch { return false; } };
  if (await up()) {
    try { await fetch(`${url}/quit`, { method: 'POST', headers: { 'content-type': 'application/json', [`x-${OLD}`]: '1', [`x-${OLD}-key`]: token }, body: '{}', signal: AbortSignal.timeout(3000) }); } catch { /* 꺼지면서 끊긴다 */ }
    for (let i = 0; i < 20 && (await up()); i++) await sleep(200);
  }

  // 예전 이름으로 걸어 둔 자동 실행과 Claude Code 연결을 지운다. 새 이름으로는 설치가 다시 건다.
  try {
    if (platform() === 'win32') execFileSync('reg', ['delete', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', '/v', OLD, '/f'], { stdio: 'ignore' });
    else if (platform() === 'darwin') rmSync(join(homedir(), 'Library', 'LaunchAgents', `local.${OLD}.plist`), { force: true });
    else rmSync(join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'autostart', `${OLD}.desktop`), { force: true });
  } catch { /* 없으면 그대로 */ }
  try { execSync(`claude mcp remove --scope user ${OLD}`, { stdio: 'ignore', timeout: 40000, windowsHide: true }); } catch { /* 없으면 그대로 */ }

  // 폴더 이름을 바꾼다. Windows 는 방금 꺼진 프로그램이 잡고 있던 파일을 조금 늦게 놓는다.
  for (let i = 0; i < 15; i++) {
    try { rmSync(to, { recursive: true, force: true }); renameSync(from, to); return `예전 이름(${OLD})으로 모은 기록을 ${to} 로 옮겼어요.`; } catch { await sleep(400); }
  }
  return `예전 기록 폴더(${from})를 옮기지 못했어요. 캘린더를 끄고 폴더 이름을 .haruchi 로 바꾼 뒤 다시 설치해 주세요.`;
}
