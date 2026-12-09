// 설정과 저장 위치. 기록은 프로젝트 폴더가 아니라 사용자 홈 아래에만 둔다.
import { homedir, platform, userInfo } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

export const DATA_DIR = process.env.HARUCHI_HOME || join(homedir(), '.haruchi');
export const DAYS_DIR = join(DATA_DIR, 'days');
export const CACHE_DIR = join(DATA_DIR, 'cache');
export const SUMMARIZER_CWD = join(DATA_DIR, 'summarizer');
const CONFIG_FILE = join(DATA_DIR, 'config.json');
const TOKEN_FILE = join(DATA_DIR, 'token');

const safeUser = () => { try { return userInfo().username; } catch { return 'me'; } };

export const DEFAULTS = {
  worker: safeUser(),          // 보고서 주인 이름. 컴퓨터 로그인 이름이 기본.
  dayStartsAt: 5,              // 하루의 경계(시). 새벽 5시 전 작업은 전날로 친다.
  summarizeAt: '',             // 자동 정리 시각 'HH:MM'. 비우면 자동 정리 안 함.
  summarizer: 'session',       // session | claude-cli
  detail: 'projects',          // projects(프로젝트별로 묶어 한 일을 하나씩) | titles(제목만) | brief(제목 + 한두 줄)
  extra: '',                   // 정리할 때 더할 말 (예: "프로젝트별로 묶어 줘")
  keepDays: 0,                 // 자세한 기록 보관 기간(일). 0 이면 계속 둔다. 정리본은 지우지 않는다.
  sources: { claudeCode: true, git: true, browser: true },
  browser: {
    accounts: [],              // 방문 기록을 모을 계정 (브라우저에 로그인한 메일 주소). 비어 있으면 모으지 않는다.
    profiles: [],              // 로그인하지 않은 프로필 가운데 모을 것 (예: "Chrome/Profile 3")
    excludeDomains: [],        // 기록에서 뺄 사이트
  },
  git: { extraRepos: [] },     // AI 세션에 안 잡힌 저장소 경로
  remotes: [],                 // SSH 로 접속해 Claude Code 를 쓰는 서버. ~/.ssh/config 의 이름이나 user@host.
  remoteMarks: [],             // 여럿이 같은 서버 계정을 쓸 때 내 커밋 표시(제목 끝의 "- JSH" 또는 커밋한 사람 이름). 비워 두면 알아서 알아낸다
  remoteMine: [],              // 손으로 "내 것"이라고 한 서버 세션
  remoteNotMine: [],           // 손으로 "내 것 아님"이라고 한 서버 세션
  guided: false,               // 처음 안내를 끝냈는지
  port: 4747,
};

// 홈 폴더 아래라 Windows 에서는 다른 계정이 못 읽는다. macOS·Linux 에서는 권한을 직접 좁힌다.
const lock = (p, mode) => { if (platform() !== 'win32') { try { chmodSync(p, mode); } catch { /* 못 바꿔도 계속 */ } } };

export function ensureDirs() {
  for (const d of [DATA_DIR, DAYS_DIR, CACHE_DIR, SUMMARIZER_CWD]) if (!existsSync(d)) mkdirSync(d, { recursive: true, mode: 0o700 });
  lock(DATA_DIR, 0o700);
}

// 캘린더를 열 수 있는 열쇠. 이 파일을 읽을 수 있는 사람(이 계정)만 캘린더를 본다.
export function getToken() {
  ensureDirs();
  if (existsSync(TOKEN_FILE)) { const t = readFileSync(TOKEN_FILE, 'utf8').trim(); if (/^[a-f0-9]{64}$/.test(t)) return t; }
  const t = randomBytes(32).toString('hex');
  writeFileSync(TOKEN_FILE, t, { mode: 0o600 });
  lock(TOKEN_FILE, 0o600);
  return t;
}

export function loadConfig() {
  let saved = {};
  if (existsSync(CONFIG_FILE)) { try { saved = JSON.parse(readFileSync(CONFIG_FILE, 'utf8')); } catch { saved = {}; } }
  return {
    ...DEFAULTS, ...saved,
    sources: { ...DEFAULTS.sources, ...(saved.sources ?? {}) },
    browser: { ...DEFAULTS.browser, ...(saved.browser ?? {}) },
    git: { ...DEFAULTS.git, ...(saved.git ?? {}) },
  };
}

const EDITABLE = ['worker', 'dayStartsAt', 'summarizeAt', 'summarizer', 'detail', 'extra', 'keepDays', 'sources', 'browser', 'git', 'remotes', 'remoteMarks', 'guided'];
// ssh 에 그대로 넘기는 이름이라 모양을 좁게 잡는다. "-" 로 시작하면 ssh 가 옵션으로 읽는다.
export const HOST_OK = /^[A-Za-z0-9][A-Za-z0-9._@-]{0,99}$/;
const strings = (a, max) => (Array.isArray(a) ? a.filter((x) => typeof x === 'string' && x.length <= max).slice(0, 200) : []);

export function saveConfig(patch) {
  ensureDirs();
  const cur = loadConfig();
  const next = { ...cur };
  for (const k of EDITABLE) if (patch?.[k] !== undefined) next[k] = patch[k];
  if (typeof next.worker !== 'string' || !next.worker.trim()) next.worker = DEFAULTS.worker;
  next.worker = next.worker.trim().slice(0, 40);
  next.dayStartsAt = Math.min(12, Math.max(0, Number(next.dayStartsAt) || 0));
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(next.summarizeAt ?? '')) next.summarizeAt = '';
  if (!['session', 'claude-cli'].includes(next.summarizer)) next.summarizer = 'session';
  if (!['projects', 'titles', 'brief'].includes(next.detail)) next.detail = 'projects';
  next.extra = typeof next.extra === 'string' ? next.extra.replace(/\s+/g, ' ').trim().slice(0, 300) : '';
  next.keepDays = [0, 30, 90, 180, 365].includes(Number(next.keepDays)) ? Number(next.keepDays) : 0;
  // 밖에서 들어온 값은 모양을 다시 맞춘다. 모르는 값이 설정 파일에 섞이지 않게.
  next.sources = { claudeCode: next.sources?.claudeCode !== false, git: next.sources?.git !== false, browser: next.sources?.browser !== false };
  next.guided = next.guided === true;
  next.browser = { accounts: strings(next.browser?.accounts, 120).map((a) => a.trim().toLowerCase()).filter(Boolean), profiles: strings(next.browser?.profiles, 80), excludeDomains: strings(next.browser?.excludeDomains, 120) };
  next.git = { extraRepos: strings(next.git?.extraRepos, 400) };
  next.remotes = [...new Set(strings(next.remotes, 100).map((h) => h.trim()).filter((h) => HOST_OK.test(h)))].slice(0, 20);
  next.remoteMarks = [...new Set(strings(next.remoteMarks, 40).map((m) => m.trim()).filter(Boolean))].slice(0, 10);
  const ids = (a) => [...new Set((Array.isArray(a) ? a : []).filter((x) => typeof x === 'string' && /^[A-Za-z0-9_-]{8,80}$/.test(x)))].slice(-2000);
  next.remoteMine = ids(patch?.claim?.mine === true ? [...(cur.remoteMine ?? []), patch.claim.id] : cur.remoteMine).filter((x) => !(patch?.claim?.mine === false && x === patch.claim.id));
  next.remoteNotMine = ids(patch?.claim?.mine === false ? [...(cur.remoteNotMine ?? []), patch.claim.id] : cur.remoteNotMine).filter((x) => !(patch?.claim?.mine === true && x === patch.claim.id));
  writeFileSync(CONFIG_FILE, JSON.stringify(next, null, 2), { mode: 0o600 });
  lock(CONFIG_FILE, 0o600);
  return next;
}
