// 하루치를 모아 저장한다. 저장하기 전에 열쇠 값과 연락처를 지운다.
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { loadConfig, SUMMARIZER_CWD, DATA_DIR } from '../config.mjs';
import { rangeOf } from '../day.mjs';
import { redactDeep } from '../redact.mjs';
import { readDay, writeDay } from '../store.mjs';
import { tagProjects } from '../project.mjs';
export { countsOf } from '../store.mjs';
import { collectClaudeCode } from './claude-code.mjs';
import { collectGit } from './git.mjs';
import { collectBrowser } from './browser.mjs';

export async function collectDay(day, cfg = loadConfig()) {
  const kept = readDay(day);
  if (kept?.trimmed) return kept; // 보관 기간이 지나 자세한 기록을 지운 날은 다시 모으지 않는다
  const { start, end } = rangeOf(day, cfg.dayStartsAt);
  const range = { start, end };
  const sources = {};
  sources.claudeCode = cfg.sources.claudeCode
    ? await collectClaudeCode({ ...range, day, ignoreCwdUnder: [SUMMARIZER_CWD, DATA_DIR, join(homedir(), '.worklog')] }) // 예전 이름 폴더에서 돌린 정리용 세션도 뺀다
    : { available: false, sessions: [] };
  // 저장소는 세션을 연 폴더와, 세션이 고친 파일이 있는 폴더에서 찾는다(세션을 다른 폴더에서 열고 저장소를 고치는 경우가 많다).
  const touched = sources.claudeCode.sessions.flatMap((s) => s.files.map((f) => dirname(f)));
  const dirs = [...new Set([...sources.claudeCode.sessions.map((s) => s.cwd).filter(Boolean), ...touched, ...(cfg.git.extraRepos ?? [])])];
  sources.git = cfg.sources.git ? collectGit({ ...range, dirs }) : { available: false, commits: [] };
  sources.browser = cfg.sources.browser
    ? await collectBrowser({ ...range, accounts: cfg.browser.accounts ?? [], profileIds: cfg.browser.profiles ?? [], excludeDomains: cfg.browser.excludeDomains })
    : { available: false, searches: [], pages: [], profiles: [] };
  const prev = readDay(day);
  const rec = redactDeep(tagProjects({ day, worker: cfg.worker, range: { start: start.getTime(), end: end.getTime() }, collectedAt: Date.now(), sources }));
  if (prev?.summary) rec.summary = prev.summary; // 다시 모아도 정리본은 남긴다
  if (prev?.summaryError) rec.summaryError = prev.summaryError;
  writeDay(rec);
  return rec;
}

