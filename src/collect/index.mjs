// 하루치를 모아 저장한다. 저장하기 전에 열쇠 값과 연락처를 지운다.
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { loadConfig, SUMMARIZER_CWD, DATA_DIR } from '../config.mjs';
import { rangeOf } from '../day.mjs';
import { redactDeep } from '../redact.mjs';
import { readDay, writeDay } from '../store.mjs';
import { tagProjects } from '../project.mjs';
export { countsOf } from '../store.mjs';
import { collectClaudeCode } from './claude-code.mjs';
import { collectGit } from './git.mjs';
import { collectBrowser } from './browser.mjs';
import { collectRemote } from './remote.mjs';
import { loadOwners, mineOn, saveOwners, sift } from './shared.mjs';

// onStep: 지금 무엇을 하는지 알린다(화면의 진행 표시용).
export async function collectDay(day, cfg = loadConfig(), onStep = () => {}) {
  const kept = readDay(day);
  if (kept?.trimmed) return kept; // 보관 기간이 지나 자세한 기록을 지운 날은 다시 모으지 않는다
  const { start, end } = rangeOf(day, cfg.dayStartsAt);
  const range = { start, end };
  const sources = {};
  if (cfg.sources.claudeCode) onStep('sessions');
  const ignore = [SUMMARIZER_CWD, DATA_DIR, join(homedir(), '.worklog')]; // 정리용으로 띄운 세션은 뺀다(예전 이름 폴더 것도)
  const { found = [], ...cc } = cfg.sources.claudeCode
    ? await collectClaudeCode({ ...range, day, ignoreCwdUnder: ignore })
    : { available: false, sessions: [] };
  sources.claudeCode = cc;
  // SSH 로 접속해 Claude Code 를 쓰는 서버의 세션과 커밋. 대화 기록이 그 서버에만 남아서 따로 읽어 온다.
  const useRemote = (cfg.remotes ?? []).length && (cfg.sources.claudeCode || cfg.sources.git);
  if (useRemote) onStep('remote');
  const remote = useRemote
    ? await collectRemote({ ...range, hosts: cfg.remotes, wantSessions: cfg.sources.claudeCode, wantCommits: cfg.sources.git })
    : null;
  // 여럿이 같은 계정을 쓰는 서버에서는 내 것만 남긴다. 이 컴퓨터의 접속에서 열린 세션과, 그 세션이 만든 커밋의 표시로 가른다.
  // 누구 것인지 모르는 세션은 내용을 버리고 가려 둔 목록에만 적는다.
  const owners = useRemote ? loadOwners() : {};
  const whose = { mine: cfg.remoteMarks ?? [], yes: cfg.remoteMine ?? [], no: cfg.remoteNotMine ?? [] };
  if (remote) {
    const held = [];
    for (const h of remote.hosts.filter((x) => x.ok)) {
      const mineOf = (list) => list.filter((x) => x.host === h.host);
      const r = sift({ sessions: mineOf(remote.sessions), commits: mineOf(remote.commits) }, { ...whose, known: (owners[h.host] ??= {}), who: remote.who?.[h.host] });
      if (!r.shared) continue;
      remote.sessions = [...remote.sessions.filter((s) => s.host !== h.host), ...r.sessions];
      remote.commits = [...remote.commits.filter((c) => c.host !== h.host), ...r.commits].sort((a, b) => a.t - b.t);
      Object.assign(h, { shared: true, sessions: r.sessions.length, commits: r.commits.length, held: r.held.length, others: r.others });
      held.push(...r.held);
    }
    saveOwners(owners);
    sources.remote = { hosts: remote.hosts, held };
    found.push(...remote.found);
    if (remote.sessions.length) { cc.available = true; cc.sessions = [...cc.sessions, ...remote.sessions].sort((a, b) => a.first - b.first); }
  }
  if (cfg.sources.claudeCode) {
    // 대화 기록 파일이 지워진 세션(앱에서 지웠거나 Claude Code 보관 기간이 지남)과 이번에 접속하지 못한 서버의 세션은 전에 모아 둔 것을 그대로 둔다. 다시 모았다고 기록이 줄면 안 된다.
    const have = new Set([...found, ...cc.sessions.map((s) => s.id)]);
    const under = ignore.map((d) => resolve(d).toLowerCase());
    const lost = (kept?.sources?.claudeCode?.sessions ?? []).filter((s) => s.id && !have.has(s.id) && !(s.cwd && under.some((d) => resolve(s.cwd).toLowerCase().startsWith(d))))
      .filter((s) => !s.host || mineOn(owners[s.host], whose).session(s)); // 전에 모아 둔 것에 남의 세션이 섞여 있었으면 이번에 뺀다
    if (lost.length) cc.sessions = [...cc.sessions, ...lost].sort((a, b) => a.first - b.first);
  }
  // 저장소는 세션을 연 폴더와, 세션이 고친 파일이 있는 폴더에서 찾는다(세션을 다른 폴더에서 열고 저장소를 고치는 경우가 많다).
  const here = sources.claudeCode.sessions.filter((s) => !s.host); // 서버에서 한 세션의 폴더는 이 컴퓨터에 없다
  const touched = here.flatMap((s) => s.files.map((f) => dirname(f)));
  const dirs = [...new Set([...here.map((s) => s.cwd).filter(Boolean), ...touched, ...(cfg.git.extraRepos ?? [])])];
  if (cfg.sources.git) onStep('git');
  sources.git = cfg.sources.git ? await collectGit({ ...range, dirs }) : { available: false, commits: [] };
  if (cfg.sources.git) {
    // 이번에 읽어 온 서버의 커밋을 더하고, 읽지 못한 서버의 커밋은 전에 모아 둔 것을 둔다.
    const ok = new Set((remote?.hosts ?? []).filter((h) => h.ok).map((h) => h.host));
    const before = (kept?.sources?.git?.commits ?? []).filter((c) => c.host && !ok.has(c.host) && mineOn(owners[c.host], whose).commit(c));
    const more = [...(remote?.commits ?? []), ...before];
    if (more.length) { sources.git.available = true; sources.git.commits = [...sources.git.commits, ...more].sort((a, b) => a.t - b.t); }
  }
  if (cfg.sources.browser) onStep('browser');
  sources.browser = cfg.sources.browser
    ? await collectBrowser({ ...range, accounts: cfg.browser.accounts ?? [], profileIds: cfg.browser.profiles ?? [], excludeDomains: cfg.browser.excludeDomains })
    : { available: false, searches: [], pages: [], profiles: [] };
  const prev = readDay(day);
  const rec = redactDeep(tagProjects({ v: 5, day, worker: cfg.worker, range: { start: start.getTime(), end: end.getTime() }, collectedAt: Date.now(), sources }));
  if (prev?.summary) rec.summary = prev.summary; // 다시 모아도 정리본은 남긴다
  if (prev?.summaryError) rec.summaryError = prev.summaryError;
  writeDay(rec);
  return rec;
}

