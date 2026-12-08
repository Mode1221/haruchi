// 설정과 저장 위치. 기록은 프로젝트 폴더가 아니라 사용자 홈 아래에만 둔다.
import { homedir, userInfo } from 'node:os';
import { join } from 'node:path';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

export const DATA_DIR = process.env.WORKLOG_HOME || join(homedir(), '.worklog');
export const DAYS_DIR = join(DATA_DIR, 'days');
export const SUMMARIZER_CWD = join(DATA_DIR, 'summarizer');
const CONFIG_FILE = join(DATA_DIR, 'config.json');

const safeUser = () => { try { return userInfo().username; } catch { return 'me'; } };

export const DEFAULTS = {
  worker: safeUser(),          // 보고서 주인 이름. 컴퓨터 로그인 이름이 기본.
  dayStartsAt: 5,              // 하루의 경계(시). 새벽 5시 전 작업은 전날로 친다.
  summarizeAt: '',             // 자동 정리 시각 'HH:MM'. 비우면 자동 정리 안 함.
  summarizer: 'session',       // session | claude-cli
  detail: 'titles',            // titles(제목만) | brief(제목 + 한두 줄)
  sources: { claudeCode: true, git: true, browser: true },
  browser: {
    excludeProfiles: [],       // 업무가 아닌 브라우저 프로필 폴더 이름
    excludeDomains: [],        // 기록에서 뺄 사이트
  },
  git: { extraRepos: [] },     // AI 세션에 안 잡힌 저장소 경로
  port: 4747,
};

export function ensureDirs() {
  for (const d of [DATA_DIR, DAYS_DIR, SUMMARIZER_CWD]) if (!existsSync(d)) mkdirSync(d, { recursive: true });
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

const EDITABLE = ['worker', 'dayStartsAt', 'summarizeAt', 'summarizer', 'detail', 'sources', 'browser', 'git'];

export function saveConfig(patch) {
  ensureDirs();
  const cur = loadConfig();
  const next = { ...cur };
  for (const k of EDITABLE) if (patch[k] !== undefined) next[k] = patch[k];
  if (typeof next.worker !== 'string' || !next.worker.trim()) next.worker = DEFAULTS.worker;
  next.worker = next.worker.trim().slice(0, 40);
  next.dayStartsAt = Math.min(12, Math.max(0, Number(next.dayStartsAt) || 0));
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(next.summarizeAt ?? '')) next.summarizeAt = '';
  if (!['session', 'claude-cli'].includes(next.summarizer)) next.summarizer = 'session';
  if (!['titles', 'brief'].includes(next.detail)) next.detail = 'titles';
  writeFileSync(CONFIG_FILE, JSON.stringify(next, null, 2));
  return next;
}
