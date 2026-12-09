// 캘린더 화면을 이 컴퓨터 안에서만 연다(127.0.0.1). 밖에서는 접속할 수 없다.
// 127.0.0.1 은 같은 컴퓨터의 다른 로그인 계정도 닿을 수 있어서, 이 계정만 읽을 수 있는 열쇠가 있어야 내용을 내준다.
import { createServer } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { getToken, loadConfig, saveConfig } from './config.mjs';
import { dayOf, isDay, rangeOf, today } from './day.mjs';
import { collectDay } from './collect/index.mjs';
import { listProfiles } from './collect/browser.mjs';
import { checkRemotes } from './collect/remote.mjs';
import { tagProjects } from './project.mjs';
import { countsOf, deleteDay, listDays, pruneCache, readDay, saveSummary, saveSummaryError, stampOf, trimOlderThan, usage } from './store.mjs';
import { tasksOf } from './tasks.mjs';
import { carryOver } from './carry.mjs';
import { headerOf, summarize } from './summarize.mjs';
import { search } from './search.mjs';

const UI = fileURLToPath(new URL('./ui.html', import.meta.url));
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const VERSION = (() => { try { return JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version; } catch { return '?'; } })();

let busy = Promise.resolve(); // 모으기가 겹치지 않게 한 줄로 세운다
const queue = (fn) => { const p = busy.then(fn, fn); busy = p.catch(() => {}); return p; };

const SAFE = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY', 'cache-control': 'no-store' };
const CSP = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
const json = (res, code, body) => { res.writeHead(code, { ...SAFE, 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(body)); };
const html = (res, code, body, extra = {}) => { res.writeHead(code, { ...SAFE, 'content-type': 'text/html; charset=utf-8', 'content-security-policy': CSP, ...extra }); res.end(body); };

const LOCKED = `<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>하루치</title>
<style>body{margin:0;background:#f5f4f0;color:#2b2a27;font:14px/1.6 "Pretendard","Malgun Gothic",system-ui,sans-serif;display:grid;place-items:center;min-height:100vh}
div{background:#fff;border:1px solid #e7e4dd;border-radius:16px;padding:22px 26px;max-width:460px}h1{font-size:16px;margin:0 0 8px}code{background:#f3f1ec;border-radius:6px;padding:2px 6px;word-break:break-all}a{color:#3d7a6c}</style>
<div><h1>이 브라우저에서는 아직 열 수 없어요</h1>
<p>하루치는 설치한 계정만 볼 수 있어요. 터미널에서 아래 명령을 한 번 돌리면 이 브라우저에서 열려요.</p>
<p><code>node ~/.haruchi/app/bin/haruchi.mjs open</code></p>
<p>방금 열었는데 이 화면이 보이면 <a href="/">다시 열기</a>를 눌러 주세요.</p></div></html>`;

function readBody(req) {
  return new Promise((resolve, reject) => {
    let s = '';
    req.on('data', (d) => { s += d; if (s.length > 200000) { reject(new Error('too large')); req.destroy(); } });
    req.on('end', () => { try { resolve(s ? JSON.parse(s) : {}); } catch { reject(new Error('bad json')); } });
    req.on('error', reject);
  });
}

// 날짜마다 지금 하고 있는 일. 화면이 물어 와서 진행을 보여 준다.
const jobs = new Map();
function track(day, kind, cfg) {
  const steps = [
    cfg.sources.claudeCode && 'sessions',
    (cfg.remotes ?? []).length && (cfg.sources.claudeCode || cfg.sources.git) && 'remote',
    cfg.sources.git && 'git',
    cfg.sources.browser && 'browser',
    ...(kind === 'summarize' && cfg.summarizer === 'claude-cli' ? ['send', 'write'] : []),
  ].filter(Boolean);
  const job = { kind, steps, step: 'wait', chars: 0, startedAt: Date.now() };
  jobs.set(day, job);
  return { step: (s) => { job.step = s; }, chars: (n) => { job.chars = n; }, done: () => { if (jobs.get(day) === job) jobs.delete(day); } };
}
const progressOf = (day) => {
  const j = jobs.get(day);
  return j ? { kind: j.kind, step: j.step, i: j.steps.indexOf(j.step), n: j.steps.length, ai: j.steps.includes('send'), chars: j.chars, elapsed: Date.now() - j.startedAt } : null;
};

async function doCollect(day, cfg) {
  const t = track(day, 'collect', cfg);
  try { return await queue(() => collectDay(day, cfg, t.step)); } finally { t.done(); }
}

async function doSummarize(day, cfg) {
  const t = track(day, 'summarize', cfg);
  try {
    const rec = await queue(() => collectDay(day, cfg, t.step));
    if (rec.trimmed) throw new Error('보관 기간이 지나 자세한 기록을 지운 날이라 다시 정리할 수 없어요.');
    let r;
    t.step('send');
    try { r = await summarize(rec, cfg, (p) => { t.step('write'); t.chars(p.chars); }); }
    catch (e) { saveSummaryError(day, e?.message ?? e); throw e; }
    if (r.ok) return { ok: true, rec: saveSummary(day, r.text, r.by) };
    return { ok: false, needsSession: true, prompt: r.prompt, rec };
  } finally { t.done(); }
}

// 그날 기록을 작업 단위로 묶은 것. 파일이 바뀐 날만 다시 계산한다.
const works = new Map();
function workOf(day, rec) {
  const stamp = stampOf(day);
  const had = works.get(day);
  if (had?.stamp === stamp) return had.work;
  const work = tasksOf(rec);
  works.set(day, { stamp, work });
  return work;
}

const hasMaterial = (rec) => { const c = countsOf(rec); return c.sessions + c.commits + c.searches + c.pages > 0; };
const backDays = (cfg, n) => Array.from({ length: n }, (_, i) => dayOf(new Date(Date.now() - (i + 1) * 86400e3), cfg.dayStartsAt));

export function serve(cfg0 = loadConfig()) {
  const port = cfg0.port;
  const origins = new Set([`http://127.0.0.1:${port}`, `http://localhost:${port}`]);
  const token = Buffer.from(getToken());
  const same = (v) => { const b = Buffer.from(String(v ?? '')); return b.length === token.length && timingSafeEqual(b, token); };
  const cookieOf = (req) => /(?:^|;\s*)haruchi_k=([a-f0-9]+)/.exec(req.headers.cookie ?? '')?.[1];
  const authed = (req) => same(cookieOf(req)) || same(req.headers['x-haruchi-key']);
  const codes = new Map(); // 한 번 쓰고 버리는 입장 번호. 주소창과 방문 기록에 열쇠가 남지 않게 한다.

  const server = createServer(async (req, res) => {
    try {
      // 다른 사이트가 이 캘린더를 몰래 부르지 못하게 막는다.
      if (!origins.has(`http://${req.headers.host}`)) return json(res, 403, { error: 'forbidden' });
      if (req.method === 'POST') {
        const o = req.headers.origin;
        if ((o && !origins.has(o)) || req.headers['x-haruchi'] !== '1') return json(res, 403, { error: 'forbidden' });
      } else if (req.method !== 'GET') return json(res, 405, { error: 'method' });
      const url = new URL(req.url, `http://${req.headers.host}`);

      // 열쇠 없이 되는 것은 둘뿐이다: 떠 있는지 묻기, 입장 번호로 들어오기.
      if (req.method === 'GET' && url.pathname === '/api/ping') return json(res, 200, authed(req) ? { app: 'haruchi', version: VERSION, dir: ROOT } : { app: 'haruchi', version: VERSION });
      if (req.method === 'GET' && url.pathname === '/enter') {
        const c = url.searchParams.get('c') ?? '';
        const until = codes.get(c);
        codes.delete(c);
        if (!until || until < Date.now()) return html(res, 403, LOCKED);
        return html(res, 302, '', { location: '/', 'set-cookie': `haruchi_k=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000` });
      }
      if (!authed(req)) return req.method === 'GET' && url.pathname === '/' ? html(res, 401, LOCKED) : json(res, 401, { error: '열쇠가 없어요.' });

      const cfg = loadConfig();
      if (req.method === 'GET' && url.pathname === '/') return html(res, 200, readFileSync(UI));
      if (req.method === 'GET' && url.pathname === '/api/month') {
        const ym = url.searchParams.get('ym') ?? '';
        if (!/^\d{4}-\d{2}$/.test(ym)) return json(res, 400, { error: 'bad month' });
        const days = {};
        for (const d of listDays(ym)) { const rec = readDay(d); if (rec) { const w = workOf(d, rec); days[d] = { counts: countsOf(rec), minutes: w.minutes, open: w.open, must: w.review?.must ?? 0, summary: rec.summary?.text ?? null, failed: !!rec.summaryError, collectedAt: rec.collectedAt }; } }
        return json(res, 200, { today: today(cfg.dayStartsAt), worker: cfg.worker, version: VERSION, days });
      }
      if (req.method === 'GET' && url.pathname === '/api/day') {
        const d = url.searchParams.get('d');
        if (!isDay(d)) return json(res, 400, { error: 'bad day' });
        const rec = tagProjects(readDay(d)); // 예전에 모은 날은 여기서 프로젝트를 붙인다
        return json(res, 200, { day: d, header: headerOf(d), rec, work: rec ? workOf(d, rec) : null });
      }
      if (req.method === 'GET' && url.pathname === '/api/carry') {
        const day = today(cfg.dayStartsAt);
        return json(res, 200, { items: await carryOver(backDays(cfg, 7), readDay(day)) });
      }
      if (req.method === 'GET' && url.pathname === '/api/search') return json(res, 200, search((url.searchParams.get('q') ?? '').slice(0, 100)));
      if (req.method === 'GET' && url.pathname === '/api/progress') return json(res, 200, { job: progressOf(url.searchParams.get('d') ?? '') });
      if (req.method === 'GET' && url.pathname === '/api/usage') return json(res, 200, usage());
      if (req.method === 'GET' && url.pathname === '/api/config') return json(res, 200, cfg);
      if (req.method === 'GET' && url.pathname === '/api/profiles') return json(res, 200, { profiles: listProfiles() });

      if (req.method === 'POST') {
        const body = await readBody(req);
        if (url.pathname === '/api/config') {
          const next = saveConfig(body);
          // 내 표시를 바꿨으면 지난 7일을 다시 모은다. 서버에서 읽어 온 기록 가운데 내 것만 남는다.
          if (JSON.stringify(next.remoteMarks) !== JSON.stringify(cfg.remoteMarks ?? []) && next.remotes.length) {
            for (const d of [today(next.dayStartsAt), ...backDays(next, 7)]) { const rec = readDay(d); if (rec && !rec.trimmed) queue(() => collectDay(d, next)).catch(() => {}); }
          }
          return json(res, 200, next);
        }
        if (url.pathname === '/api/remotes') return json(res, 200, { hosts: await checkRemotes(Array.isArray(body.hosts) ? body.hosts.filter((h) => typeof h === 'string') : []) });
        if (url.pathname === '/api/quit') { json(res, 200, { ok: true }); setTimeout(() => process.exit(0), 100); return; }
        if (url.pathname === '/api/code') {
          for (const [k, v] of codes) if (v < Date.now()) codes.delete(k);
          const c = randomBytes(24).toString('hex');
          codes.set(c, Date.now() + 60e3);
          return json(res, 200, { code: c });
        }
        if (!isDay(body.d)) return json(res, 400, { error: 'bad day' });
        if (url.pathname === '/api/collect') return json(res, 200, { rec: await doCollect(body.d, cfg) });
        if (url.pathname === '/api/claim') {
          // 서버에서 가려 둔 세션을 내 것으로(또는 내 것이 아닌 것으로) 정하고 그날을 다시 모은다.
          if (typeof body.id !== 'string') return json(res, 400, { error: 'bad id' });
          return json(res, 200, { rec: await doCollect(body.d, saveConfig({ claim: { id: body.id, mine: body.mine === true } })) });
        }
        if (url.pathname === '/api/summarize') return json(res, 200, await doSummarize(body.d, cfg));
        if (url.pathname === '/api/delete') return json(res, 200, { deleted: deleteDay(body.d) });
        if (url.pathname === '/api/summary') {
          if (typeof body.text !== 'string' || !body.text.trim()) return json(res, 400, { error: 'empty' });
          const rec = saveSummary(body.d, body.text, 'manual');
          return rec ? json(res, 200, { rec }) : json(res, 404, { error: 'no record' });
        }
      }
      json(res, 404, { error: 'not found' });
    } catch (e) {
      json(res, 500, { error: String(e?.message ?? e) });
    }
  });

  // 켜 둔 동안 하는 일.
  //  - 15분마다 오늘 치를 모은다.
  //  - 정한 시각이 지났는데 오늘 정리가 없으면 정리한다(그 시각에 컴퓨터가 꺼져 있었어도 켜지면 한다).
  //  - 하루에 한 번: 지난 7일 중 빠진 날(과 예전 방식으로 모은 날)을 모으고, 정리가 없는 날을 정리하고, 보관 기간이 지난 기록을 줄인다.
  let lastCollect = 0;
  let catchUpDay = '';
  let working = false;
  const auto = (cfg) => cfg.summarizer !== 'session' && !!cfg.summarizeAt;
  const tick = async () => {
    if (working) return;
    working = true;
    try {
      const cfg = loadConfig();
      const day = today(cfg.dayStartsAt);

      if (catchUpDay !== day) {
        catchUpDay = day;
        trimOlderThan(cfg.keepDays, day);
        for (const d of backDays(cfg, 7)) {
          let rec = readDay(d);
          // 없는 날은 모으고, 예전 방식으로 모은 날은 한 번 다시 모은다(지시마다 고친 파일, 일한 시간, 돌린 명령과 결과가 새 방식부터 남는다).
          if (!rec || (!rec.trimmed && (rec.v ?? 1) < 4)) rec = await queue(() => collectDay(d, cfg));
          if (auto(cfg) && !rec.summary && !rec.summaryError && !rec.trimmed && hasMaterial(rec)) { try { await doSummarize(d, cfg); } catch { /* 까닭은 그날 기록에 남는다 */ } }
        }
        pruneCache(backDays(cfg, 1)[0]); // 모으기용 임시 파일은 어제와 오늘 것만 남긴다
      }

      if (Date.now() - lastCollect > 15 * 60e3) {
        lastCollect = Date.now();
        await queue(() => collectDay(day, cfg));
      }

      if (auto(cfg)) {
        // 정한 시각이 이 "하루" 안에서 언제인지 구한다. 경계(새벽 5시)보다 이른 시각은 달력으로는 다음 날이다.
        const [h, m] = cfg.summarizeAt.split(':').map(Number);
        const due = new Date(rangeOf(day, cfg.dayStartsAt).start);
        due.setHours(h, m, 0, 0);
        if (h < cfg.dayStartsAt) due.setDate(due.getDate() + 1);
        const rec = readDay(day);
        const tried = Math.max(rec?.summary?.at ?? 0, rec?.summaryError?.at ?? 0);
        if (Date.now() >= due.getTime() && rec && tried < due.getTime() && hasMaterial(rec)) { lastCollect = Date.now(); try { await doSummarize(day, cfg); } catch { /* 까닭은 그날 기록에 남는다 */ } }
      }
    } catch (e) { console.error('자동 작업 실패:', e?.message ?? e); }
    finally { working = false; }
  };

  server.on('error', (e) => {
    console.error(e.code === 'EADDRINUSE' ? `포트 ${port} 를 이미 쓰고 있어요. 캘린더가 이미 떠 있는지 확인해 주세요.` : `캘린더를 띄우지 못했어요: ${e.message}`);
    process.exit(1);
  });
  server.listen(port, '127.0.0.1', () => {
    console.log(`하루치: http://127.0.0.1:${port}`);
    setInterval(tick, 30e3).unref?.();
    tick();
  });
  return server;
}
