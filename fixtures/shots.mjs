// README 에 넣는 화면을 다시 찍는다. 예시 기록으로 캘린더를 띄우고, 창 없는 브라우저로 그림을 뜬다.
//   node fixtures/shots.mjs            (docs/ 아래 그림을 새로 쓴다)
// Edge 나 Chrome 이 있어야 한다. 다른 곳에 있으면 BROWSER_BIN 으로 알려 준다. 실제 기록 폴더는 건드리지 않는다.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeSample } from './sample-home.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'docs');

const BROWSERS = [
  process.env.BROWSER_BIN,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
].filter(Boolean);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// 프로그램이 내놓는 글에서 기다리던 줄이 나올 때까지 기다린다.
const until = (stream, re, ms = 15000) => new Promise((ok, no) => {
  let buf = '';
  const timer = setTimeout(() => no(new Error('기다리던 출력이 오지 않았어요: ' + re)), ms);
  stream.on('data', (d) => { buf += d; const m = re.exec(buf); if (m) { clearTimeout(timer); ok(m); } });
});

const bin = BROWSERS.find((p) => existsSync(p));
if (!bin) { console.error('Edge 나 Chrome 을 찾지 못했어요. BROWSER_BIN 으로 경로를 알려 주세요.'); process.exit(1); }

const tmp = mkdtempSync(join(tmpdir(), 'haruchi-shots-'));
const home = join(tmp, 'home');
const kids = [];
let quit = async () => {}; // 브라우저를 제 손으로 끄게 한다. 그냥 죽이면 Windows 에서는 딸린 프로세스가 남는다.
try {
  const sample = writeSample(home);
  const base = `http://127.0.0.1:${sample.port}`;
  const server = spawn(process.execPath, ['--no-warnings', join(ROOT, 'bin', 'haruchi.mjs'), 'serve'], { env: { ...process.env, HARUCHI_HOME: home }, stdio: ['ignore', 'pipe', 'inherit'] });
  kids.push(server);
  await until(server.stdout.setEncoding('utf8'), /127\.0\.0\.1:\d+/);
  await sleep(1500);   // 켜지자마자 도는 자동 모으기가 오늘 치를 빈 기록으로 바꾸므로, 끝난 뒤 다시 채운다
  writeSample(home);

  const profile = join(tmp, 'profile');
  const browser = spawn(bin, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--lang=ko', 'about:blank'], { stdio: 'ignore' });
  kids.push(browser);
  // 브라우저가 고른 포트는 프로필 폴더의 파일에 적힌다(Windows 에서는 화면에 내놓지 않는다).
  const portFile = join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 100 && !existsSync(portFile); i++) await sleep(150);
  if (!existsSync(portFile)) throw new Error('브라우저가 뜨지 않았어요.');
  const [port, path] = readFileSync(portFile, 'utf8').trim().split('\n').map((l) => l.trim());
  quit = () => new Promise((ok) => {
    const b = new WebSocket(`ws://127.0.0.1:${port}${path}`);
    b.onopen = () => b.send(JSON.stringify({ id: 1, method: 'Browser.close' }));
    b.onclose = ok; b.onerror = ok;
    setTimeout(ok, 3000);
  });
  const page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === 'page');
  const sock = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((ok, no) => { sock.onopen = ok; sock.onerror = () => no(new Error('브라우저에 붙지 못했어요.')); });
  let seq = 0;
  const waiting = new Map();
  sock.onmessage = (e) => { const m = JSON.parse(e.data); const w = waiting.get(m.id); if (w) { waiting.delete(m.id); m.error ? w.no(new Error(m.error.message)) : w.ok(m.result); } };
  const send = (method, params = {}) => new Promise((ok, no) => { const id = ++seq; waiting.set(id, { ok, no }); sock.send(JSON.stringify({ id, method, params })); });
  const run = async (expression) => {
    const r = await send('Runtime.evaluate', { expression: `(async () => { ${expression} })()`, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  const size = (width, height) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: false });
  // sel 로 고른 것의 아래 끝에서 pad 만큼 내려간 데까지만 찍는다(아래 빈 곳을 남기지 않는다).
  const shot = async (name, sel, pad) => {
    await sleep(400); // 창이 넓어지는 움직임이 끝난 뒤에 찍는다
    const box = await run(`return { w: innerWidth, h: Math.ceil(document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect().bottom) };`);
    const { data } = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: box.w, height: box.h + pad, scale: 1 } });
    mkdirSync(OUT, { recursive: true });
    writeFileSync(join(OUT, name), Buffer.from(data, 'base64'));
    console.log('찍었어요: docs/' + name);
  };

  await size(1200, 800);
  await send('Network.setCookie', { name: 'haruchi_k', value: sample.token, url: base + '/' });
  await send('Page.navigate', { url: base + '/' });
  await sleep(1200);

  // 1. 지난달 캘린더: 평일마다 정리가 쌓인 모습.
  const last = sample.days.filter((d) => d.slice(0, 7) === sample.days[0].slice(0, 7));
  await run(`st.ym = ${JSON.stringify(last[0].slice(0, 7))}; await loadMonth();`);
  await shot('calendar.png', '.cal', 20);

  // 2. 하루를 열고 프로젝트 하나를 펼친 모습. 일이 셋인 날 가운데 뒤쪽 날을 고른다.
  const day = await run(`
    const days = ${JSON.stringify(last)};
    let best = days.at(-1);
    for (const d of days) { const { rec } = await api('/api/day?d=' + d); if (rec.sources.claudeCode.sessions.length === 3) best = d; }
    return best;`);
  await size(1080, 860);
  await run(`
    await select(${JSON.stringify(day)});
    document.querySelector('.sum .ref').click();`); // 정리본 첫 줄의 근거를 누른 모습: 그 작업의 커밋, 요청, 고친 파일이 열린다
  await shot('day.png', '#day', 48);
  console.log('연 날: ' + day);
  sock.close();
} finally {
  await quit();
  for (const k of kids) { try { k.kill(); } catch { /* 이미 꺼졌다 */ } }
  await sleep(500);
  try { rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch { /* 브라우저가 잡고 있으면 임시 폴더는 운영체제가 치운다 */ }
}
