// 설치, 지우기, 뒤에서 띄우기, 새 버전 받기.
// 설치하면 프로그램을 ~/.haruchi/app 에 두고, 컴퓨터를 켤 때 저절로 뜨게 하고, Claude Code에 연결을 등록한다.
import { execFileSync, execSync, spawn } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, platform, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DATA_DIR, ensureDirs, getToken, loadConfig } from './config.mjs';

export const APP_DIR = resolve(join(DATA_DIR, 'app'));
const SELF = resolve(fileURLToPath(new URL('..', import.meta.url)));
const PARTS = ['bin', 'src', 'package.json', 'README.md', 'LICENSE'];
const WIN = platform() === 'win32';
const MAC = platform() === 'darwin';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const scriptOf = (dir) => join(dir, 'bin', 'haruchi.mjs');
const pkgOf = (dir) => { try { return JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')); } catch { return {}; } };
export const versionOf = (dir = SELF) => pkgOf(dir).version ?? '?';
const q = (s) => (WIN ? `"${s}"` : `'${String(s).replace(/'/g, `'\\''`)}'`);

// AI 세션 안에서 불렸을 때 그 세션의 표시가 딸려 가지 않게 한다. 로그인 설정은 건드리지 않는다.
export function cleanEnv() {
  const e = { ...process.env };
  for (const k of Object.keys(e)) if (/^(CLAUDECODE|CLAUDE_PID|CLAUDE_EFFORT|CLAUDE_AGENT_SDK_.*|CLAUDE_CODE_(SESSION_ID|CHILD_SESSION|HOST_SESSION_ID|MESSAGING_SOCKET|CHILD_NOTES_DIR|ENTRYPOINT|SDK_HAS_HOST_AUTH_REFRESH|SESSION_ATTENDED))$/.test(k)) delete e[k];
  return e;
}

// ---- 떠 있는지 보기, 띄우기, 끄기 ----
const base = () => `http://127.0.0.1:${loadConfig().port}`;
// 캘린더는 이 계정의 열쇠를 가진 요청에만 답한다.
const key = () => ({ 'content-type': 'application/json', 'x-haruchi': '1', 'x-haruchi-key': getToken() });

export async function ping() {
  try {
    const r = await fetch(`${base()}/api/ping`, { headers: key(), signal: AbortSignal.timeout(1500) });
    const j = await r.json().catch(() => ({}));
    return j.app === 'haruchi' ? j : { other: true };
  } catch { return null; }
}

export async function start(dir = SELF) {
  const p = await ping();
  if (p?.app) return { already: true, url: base() };
  if (p?.other) throw new Error(`포트 ${loadConfig().port} 를 다른 프로그램이 쓰고 있어요.`);
  ensureDirs();
  const log = openSync(join(DATA_DIR, 'server.log'), 'a');
  spawn(process.execPath, [scriptOf(dir), 'serve'], { detached: true, stdio: ['ignore', log, log], windowsHide: true, cwd: DATA_DIR, env: cleanEnv() }).unref();
  for (let i = 0; i < 40; i++) { await sleep(250); if ((await ping())?.app) return { started: true, url: base() }; }
  throw new Error(`캘린더가 뜨지 않았어요. ${join(DATA_DIR, 'server.log')} 를 봐 주세요.`);
}

export async function stop() {
  if (!(await ping())?.app) return false;
  try { await fetch(`${base()}/api/quit`, { method: 'POST', headers: key(), body: '{}', signal: AbortSignal.timeout(3000) }); } catch { /* 꺼지면서 끊긴다 */ }
  for (let i = 0; i < 20; i++) { await sleep(200); if (!(await ping())) return true; }
  return false;
}

// 브라우저로 들어갈 주소. 60초 동안 한 번만 쓸 수 있는 번호가 붙어서, 방문 기록에 남아도 다시 쓸 수 없다.
export async function enterUrl() {
  const r = await fetch(`${base()}/api/code`, { method: 'POST', headers: key(), body: '{}', signal: AbortSignal.timeout(3000) });
  const j = await r.json().catch(() => ({}));
  if (!j.code) throw new Error('캘린더가 들어갈 주소를 주지 않았어요.');
  return `${base()}/enter?c=${j.code}`;
}

export function openBrowser(url) {
  try {
    if (WIN) spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    else spawn(MAC ? 'open' : 'xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
  } catch { /* 못 열면 주소만 알려 준다 */ }
}

// ---- 컴퓨터를 켤 때 저절로 뜨기 ----
const RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
const PLIST = join(homedir(), 'Library', 'LaunchAgents', 'local.haruchi.plist');
const DESKTOP = join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'autostart', 'haruchi.desktop');
const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function autostartOn(dir) {
  const node = process.execPath;
  const script = scriptOf(dir);
  if (WIN) {
    execFileSync('reg', ['add', RUN_KEY, '/v', 'haruchi', '/t', 'REG_SZ', '/d', `"${node}" "${script}" start`, '/f'], { stdio: 'ignore' });
    return 'Windows 시작 프로그램';
  }
  if (MAC) {
    mkdirSync(join(homedir(), 'Library', 'LaunchAgents'), { recursive: true });
    writeFileSync(PLIST, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>local.haruchi</string>
  <key>ProgramArguments</key><array><string>${xml(node)}</string><string>${xml(script)}</string><string>start</string></array>
  <key>RunAtLoad</key><true/>
</dict></plist>
`);
    return 'macOS 로그인 항목(LaunchAgent)';
  }
  mkdirSync(join(DESKTOP, '..'), { recursive: true });
  writeFileSync(DESKTOP, `[Desktop Entry]\nType=Application\nName=haruchi\nExec="${node}" "${script}" start\nX-GNOME-Autostart-enabled=true\n`);
  return '로그인할 때 자동 실행(autostart)';
}

export function autostartOff() {
  try {
    if (WIN) execFileSync('reg', ['delete', RUN_KEY, '/v', 'haruchi', '/f'], { stdio: 'ignore' });
    else rmSync(MAC ? PLIST : DESKTOP, { force: true });
  } catch { /* 등록된 적이 없으면 그대로 둔다 */ }
}

// ---- 짧은 명령 ----
// 어느 Node 로 깔았든(컴퓨터의 것이든 하루치 전용이든) 같은 명령으로 부를 수 있게, 기록 폴더에 실행 파일 하나를 둔다.
export const LAUNCHER = join(DATA_DIR, WIN ? 'haruchi.cmd' : 'haruchi');
export function launcherOn(dir) {
  const text = WIN ? `@echo off\r\n"${process.execPath}" --no-warnings "${scriptOf(dir)}" %*\r\n`
    : `#!/bin/sh\nexec ${q(process.execPath)} --no-warnings ${q(scriptOf(dir))} "$@"\n`;
  // 이 파일로 불린 채 update 가 도는 수가 있어서, 내용이 같으면 다시 쓰지 않는다(Windows 는 돌고 있는 .cmd 를 고치면 꼬인다).
  let had = '';
  try { had = readFileSync(LAUNCHER, 'utf8'); } catch { /* 처음 만든다 */ }
  if (had !== text) writeFileSync(LAUNCHER, text, { mode: 0o755 });
  if (!WIN) chmodSync(LAUNCHER, 0o755);
  return LAUNCHER;
}

// ---- Claude Code에 연결 등록 ----
const sh = (cmd, opt = {}) => execSync(cmd, { stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8', timeout: 40000, env: cleanEnv(), windowsHide: true, ...opt });
export const hasClaude = () => { try { sh('claude --version'); return true; } catch { return false; } };
export const claudeLoggedIn = () => { try { return JSON.parse(sh('claude auth status')).loggedIn === true; } catch { return null; } };
export function mcpOff() { try { sh('claude mcp remove --scope user haruchi'); } catch { /* 없으면 그대로 */ } }
export function mcpOn(dir) {
  mcpOff();
  sh(`claude mcp add --scope user haruchi -- ${q(process.execPath)} ${q(scriptOf(dir))} mcp`);
}

// ---- 새 버전 받기 ----
function slugOf(dir) {
  const r = pkgOf(dir).repository;
  const m = /github(?:\.com)?[:/]([\w.-]+)\/([\w.-]+?)(?:\.git)?$/.exec(typeof r === 'string' ? r : r?.url ?? '');
  return m ? `${m[1]}/${m[2]}` : '';
}

// 받아 올 곳. 처음 설치(install)와 새 버전 받기(update)는 릴리스에 올린 묶음을 받는다.
// 릴리스에는 자동 검사를 통과한 버전만 올라가고, GitHub 가 묶음마다 받은 횟수를 세어 준다(하루치가 따로 보내는 것은 없다).
// 릴리스가 없거나 못 받으면 main 의 코드를 받는다. 자동 검사(CI)와 HARUCHI_FROM=main 은 처음부터 main 을 받아서 횟수에 섞이지 않는다.
// HARUCHI_FROM 에 커밋 번호(40자)를 적으면 바로 그 커밋을 받는다. main 묶음은 올린 뒤 몇 분 동안 예전 것이 나올 수 있어서, 자동 검사는 이것으로 검사할 커밋을 정확히 받는다.
export function sourcesOf(slug, kind, env = process.env) {
  const main = `https://codeload.github.com/${slug}/tar.gz/refs/heads/main`;
  const from = env.HARUCHI_FROM ?? '';
  if (/^[0-9a-f]{40}$/.test(from)) return [`https://codeload.github.com/${slug}/tar.gz/${from}`, main];
  return env.CI || from === 'main' ? [main] : [`https://github.com/${slug}/releases/latest/download/haruchi-${kind}.tgz`, main];
}

async function download(slug, kind) {
  if (!slug) throw new Error('받아 올 곳이 적혀 있지 않아요.');
  let res = null;
  for (const url of sourcesOf(slug, kind)) {
    try { res = await fetch(url, { signal: AbortSignal.timeout(30000) }); } catch { res = null; }
    if (res?.ok) break;
  }
  if (!res?.ok) throw new Error(`새 버전을 받지 못했어요 (${res?.status ?? '연결 안 됨'}).`);
  const tmp = mkdtempSync(join(tmpdir(), 'haruchi-'));
  const tgz = join(tmp, 'app.tgz');
  const out = join(tmp, 'x');
  mkdirSync(out);
  writeFileSync(tgz, Buffer.from(await res.arrayBuffer()));
  // Windows 는 기본으로 들어 있는 tar 를 쓴다(다른 tar 는 C: 를 서버 이름으로 읽는다).
  const tar = WIN ? join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
  execFileSync(tar, ['-xzf', tgz, '-C', out, '--strip-components=1'], { stdio: 'ignore' });
  if (!existsSync(scriptOf(out))) { rmSync(tmp, { recursive: true, force: true }); throw new Error('받은 파일이 이상해요.'); }
  return { dir: out, cleanup: () => rmSync(tmp, { recursive: true, force: true }) };
}

function copyApp(from) {
  mkdirSync(APP_DIR, { recursive: true });
  for (const part of PARTS) {
    if (!existsSync(join(from, part))) continue;
    rmSync(join(APP_DIR, part), { recursive: true, force: true });
    cpSync(join(from, part), join(APP_DIR, part), { recursive: true });
  }
}

// ---- 명령 ----
export async function install({ here = false, open = true } = {}) {
  ensureDirs();
  const out = [];
  await stop();
  let dir = SELF;
  if (!here && SELF !== APP_DIR) {
    // 가장 새 것을 받아 본다. 못 받으면(인터넷 없음, 비공개 저장소) 지금 가진 것을 쓴다.
    let src = SELF;
    let cleanup = () => {};
    // 이미 깔려 있는 컴퓨터에 다시 설치하는 것은 새 버전 받기로 센다.
    try { const d = await download(slugOf(SELF), existsSync(scriptOf(APP_DIR)) ? 'update' : 'install'); src = d.dir; cleanup = d.cleanup; } catch { /* 지금 가진 것으로 */ }
    copyApp(src);
    cleanup();
    dir = APP_DIR;
  }
  out.push(`프로그램: ${dir} (버전 ${versionOf(dir)})`);
  out.push(`기록: ${join(DATA_DIR, 'days')}`);
  try { out.push(`명령: ${launcherOn(dir)} (뒤에 open, update, uninstall 을 붙여 써요)`); }
  catch (e) { out.push(`명령: 만들지 못했어요 (${e.message}).`); }

  try { out.push(`저절로 뜨기: ${autostartOn(dir)}에 등록했어요.`); }
  catch (e) { out.push(`저절로 뜨기: 등록하지 못했어요 (${e.message}).`); }

  if (hasClaude()) {
    try { mcpOn(dir); out.push('Claude Code: 연결을 등록했어요. 새로 연 세션에서 "오늘 작업 정리해 줘"라고 하면 돼요.'); }
    catch (e) { out.push(`Claude Code: 연결을 등록하지 못했어요 (${String(e.message).split('\n')[0]}).`); }
    if (claudeLoggedIn() === false) out.push('  터미널용 Claude Code에 로그인되어 있지 않아요. 정한 시각의 자동 정리를 쓰려면 터미널에서 claude 를 열고 /login 을 한 번 해 주세요.');
  } else out.push('Claude Code: 이 컴퓨터에 없어서 건너뛰었어요. 정리는 캘린더의 "정리하기"에서 글을 복사해 쓰는 AI에게 넘기면 돼요.');

  const s = await start(dir);
  out.push(`캘린더: ${s.url}`);
  out.push('  이 계정만 볼 수 있어요. 다른 브라우저에서 열 때는 open 명령을 쓰면 돼요.');
  if (open) openBrowser(await enterUrl());
  return out;
}

export async function uninstall() {
  autostartOff();
  if (hasClaude()) mcpOff();
  await stop();
  return ['저절로 뜨기와 Claude Code 연결을 지우고 캘린더를 껐어요.', `모은 기록과 프로그램은 ${DATA_DIR} 에 그대로 있어요. 필요 없으면 그 폴더를 지우면 돼요.`];
}

export async function update() {
  if (SELF !== APP_DIR) return ['여기는 설치된 자리가 아니에요. 이 폴더의 코드를 직접 고치거나 git pull 로 받으면 돼요.'];
  const before = versionOf(APP_DIR);
  const d = await download(slugOf(APP_DIR), 'update');
  await stop();
  copyApp(d.dir);
  d.cleanup();
  try { launcherOn(APP_DIR); } catch { /* 없어도 캘린더는 뜬다 */ }
  const s = await start(APP_DIR);
  return [`버전 ${before} → ${versionOf(APP_DIR)}`, `캘린더: ${s.url}`];
}
