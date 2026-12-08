// 캘린더 화면을 이 컴퓨터 안에서만 연다(127.0.0.1). 밖에서는 접속할 수 없다.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadConfig, saveConfig } from './config.mjs';
import { isDay, today } from './day.mjs';
import { collectDay, countsOf } from './collect/index.mjs';
import { listDays, readDay, saveSummary, saveSummaryError } from './store.mjs';
import { headerOf, summarize } from './summarize.mjs';

const UI = fileURLToPath(new URL('./ui.html', import.meta.url));
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const VERSION = (() => { try { return JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version; } catch { return '?'; } })();

let busy = Promise.resolve(); // 모으기가 겹치지 않게 한 줄로 세운다
const queue = (fn) => { const p = busy.then(fn, fn); busy = p.catch(() => {}); return p; };

const json = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); };

function readBody(req) {
  return new Promise((resolve, reject) => {
    let s = '';
    req.on('data', (d) => { s += d; if (s.length > 200000) { reject(new Error('too large')); req.destroy(); } });
    req.on('end', () => { try { resolve(s ? JSON.parse(s) : {}); } catch { reject(new Error('bad json')); } });
    req.on('error', reject);
  });
}

async function doSummarize(day, cfg) {
  const rec = await queue(() => collectDay(day, cfg));
  let r;
  try { r = await summarize(rec, cfg); }
  catch (e) { saveSummaryError(day, e?.message ?? e); throw e; }
  if (r.ok) return { ok: true, rec: saveSummary(day, r.text, r.by) };
  return { ok: false, needsSession: true, prompt: r.prompt, rec };
}

export function serve(cfg0 = loadConfig()) {
  const port = cfg0.port;
  const origins = new Set([`http://127.0.0.1:${port}`, `http://localhost:${port}`]);

  const server = createServer(async (req, res) => {
    try {
      // 다른 사이트가 이 캘린더를 몰래 부르지 못하게 막는다.
      if (!origins.has(`http://${req.headers.host}`)) return json(res, 403, { error: 'forbidden' });
      if (req.method === 'POST') {
        const o = req.headers.origin;
        if ((o && !origins.has(o)) || req.headers['x-worklog'] !== '1') return json(res, 403, { error: 'forbidden' });
      }
      const url = new URL(req.url, `http://${req.headers.host}`);
      const cfg = loadConfig();

      if (req.method === 'GET' && url.pathname === '/') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': "default-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'" });
        return res.end(readFileSync(UI));
      }
      if (req.method === 'GET' && url.pathname === '/api/month') {
        const ym = url.searchParams.get('ym') ?? '';
        if (!/^\d{4}-\d{2}$/.test(ym)) return json(res, 400, { error: 'bad month' });
        const days = {};
        for (const d of listDays(ym)) { const rec = readDay(d); if (rec) days[d] = { counts: countsOf(rec), summary: rec.summary?.text ?? null, collectedAt: rec.collectedAt }; }
        return json(res, 200, { today: today(cfg.dayStartsAt), worker: cfg.worker, days });
      }
      if (req.method === 'GET' && url.pathname === '/api/day') {
        const d = url.searchParams.get('d');
        if (!isDay(d)) return json(res, 400, { error: 'bad day' });
        return json(res, 200, { day: d, header: headerOf(d), rec: readDay(d) });
      }
      if (req.method === 'GET' && url.pathname === '/api/config') return json(res, 200, cfg);
      if (req.method === 'GET' && url.pathname === '/api/ping') return json(res, 200, { app: 'worklog', version: VERSION, dir: ROOT });

      if (req.method === 'POST') {
        const body = await readBody(req);
        if (url.pathname === '/api/config') return json(res, 200, saveConfig(body));
        if (url.pathname === '/api/quit') { json(res, 200, { ok: true }); setTimeout(() => process.exit(0), 100); return; }
        if (!isDay(body.d)) return json(res, 400, { error: 'bad day' });
        if (url.pathname === '/api/collect') return json(res, 200, { rec: await queue(() => collectDay(body.d, cfg)) });
        if (url.pathname === '/api/summarize') return json(res, 200, await doSummarize(body.d, cfg));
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

  // 켜 둔 동안: 15분마다 오늘 치를 모으고, 정한 시각이 되면 한 번 정리한다.
  let lastCollect = 0;
  let autoDone = '';
  const tick = async () => {
    const cfg = loadConfig();
    const day = today(cfg.dayStartsAt);
    const now = new Date();
    const hm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    try {
      if (cfg.summarizeAt && hm === cfg.summarizeAt && autoDone !== day) {
        autoDone = day;
        lastCollect = Date.now();
        if (cfg.summarizer === 'session') await queue(() => collectDay(day, cfg)); // 정리할 AI 가 없으면 모으기만
        else await doSummarize(day, cfg);
      } else if (Date.now() - lastCollect > 15 * 60e3) {
        lastCollect = Date.now();
        await queue(() => collectDay(day, cfg));
      }
    } catch (e) { console.error('자동 작업 실패:', e?.message ?? e); }
  };
  setInterval(tick, 30e3).unref?.();
  tick();

  server.on('error', (e) => {
    console.error(e.code === 'EADDRINUSE' ? `포트 ${port} 를 이미 쓰고 있어요. 캘린더가 이미 떠 있는지 확인해 주세요.` : `캘린더를 띄우지 못했어요: ${e.message}`);
    process.exit(1);
  });
  server.listen(port, '127.0.0.1', () => console.log(`업무 캘린더: http://127.0.0.1:${port}`));
  return server;
}
