// 캘린더 서버를 따로 띄워서 누가 무엇을 볼 수 있는지 확인한다.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { request } from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PORT = 4791;
const base = `http://127.0.0.1:${PORT}`;
const home = mkdtempSync(join(tmpdir(), 'haruchi-test-'));
const bin = fileURLToPath(new URL('../bin/haruchi.mjs', import.meta.url));
let child;
let token = '';
const keyed = () => ({ 'content-type': 'application/json', 'x-haruchi': '1', 'x-haruchi-key': token });

before(async () => {
  // 모으기는 꺼 둔다(시험이 이 컴퓨터의 실제 기록을 읽지 않게).
  writeFileSync(join(home, 'config.json'), JSON.stringify({ port: PORT, sources: { claudeCode: false, git: false, browser: false } }));
  child = spawn(process.execPath, [bin, 'serve'], { env: { ...process.env, HARUCHI_HOME: home }, stdio: 'ignore' });
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(`${base}/api/ping`); if (r.ok) break; } catch { /* 아직 안 뜸 */ }
    await new Promise((r) => setTimeout(r, 150));
  }
  token = readFileSync(join(home, 'token'), 'utf8').trim();
});
after(() => { child?.kill(); rmSync(home, { recursive: true, force: true }); });

test('열쇠가 없으면 화면도 기록도 내주지 않는다', async () => {
  const page = await fetch(`${base}/`);
  assert.equal(page.status, 401);
  assert.ok(!(await page.text()).includes('id="grid"'));
  for (const path of ['/api/month?ym=2026-12', '/api/day?d=2026-12-02', '/api/config', '/api/profiles', '/api/search?q=test']) assert.equal((await fetch(base + path)).status, 401, path);
  const ping = await (await fetch(`${base}/api/ping`)).json();
  assert.deepEqual(Object.keys(ping).sort(), ['app', 'version']); // 설치 경로(계정 이름이 들어 있다)는 알려 주지 않는다
});

test('열쇠가 틀리면 끄기, 설정 바꾸기, 지우기가 안 된다', async () => {
  const bad = { 'content-type': 'application/json', 'x-haruchi': '1', 'x-haruchi-key': 'a'.repeat(64) };
  for (const path of ['/api/quit', '/api/config', '/api/delete', '/api/code']) assert.equal((await fetch(base + path, { method: 'POST', headers: bad, body: '{"d":"2026-12-02"}' })).status, 401, path);
  assert.equal((await fetch(`${base}/api/ping`)).status, 200); // 아직 떠 있다
});

test('다른 사이트에서 보낸 요청과 다른 이름으로 온 요청은 거절한다', async () => {
  assert.equal((await fetch(`${base}/api/config`, { method: 'POST', headers: { ...keyed(), origin: 'https://evil.example' }, body: '{}' })).status, 403);
  const noHeader = { 'content-type': 'application/json', 'x-haruchi-key': token };
  assert.equal((await fetch(`${base}/api/config`, { method: 'POST', headers: noHeader, body: '{}' })).status, 403);
  // 주소를 다른 이름으로 돌려 들어오는 수법(DNS 리바인딩): Host 가 다르면 열쇠가 맞아도 거절한다.
  const status = await new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: PORT, path: '/api/config', headers: { ...keyed(), host: 'evil.example' } }, (res) => { res.resume(); resolve(res.statusCode); });
    req.on('error', reject);
    req.end();
  });
  assert.equal(status, 403);
});

test('입장 번호는 한 번만 쓸 수 있고, 들어오면 쿠키로 화면이 열린다', async () => {
  const { code } = await (await fetch(`${base}/api/code`, { method: 'POST', headers: keyed(), body: '{}' })).json();
  const enter = await fetch(`${base}/enter?c=${code}`, { redirect: 'manual' });
  assert.equal(enter.status, 302);
  const cookie = enter.headers.get('set-cookie');
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Strict/);
  const page = await fetch(`${base}/`, { headers: { cookie: cookie.split(';')[0] } });
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
  assert.equal((await fetch(`${base}/enter?c=${code}`, { redirect: 'manual' })).status, 403); // 두 번째는 안 된다
  assert.equal((await fetch(`${base}/enter?c=nope`, { redirect: 'manual' })).status, 403);
});

test('설정은 모양을 맞춰 저장하고, 모르는 값은 버린다', async () => {
  const r = await (await fetch(`${base}/api/config`, { method: 'POST', headers: keyed(), body: JSON.stringify({ summarizer: 'rm -rf', keepDays: 7, extra: 'x'.repeat(999), port: 1, guided: 'yes', browser: { accounts: [' Me@Example.com ', 7], profiles: ['Chrome/Profile 3', 5], excludeProfiles: ['x'], excludeDomains: 'nope' }, hack: 1 }) })).json();
  assert.equal(r.summarizer, 'session');
  assert.equal(r.detail, 'projects');
  assert.equal(r.keepDays, 0);
  assert.equal(r.extra.length, 300);
  assert.equal(r.port, PORT);
  assert.deepEqual(r.browser, { accounts: ['me@example.com'], profiles: ['Chrome/Profile 3'], excludeDomains: [] });
  assert.equal(r.guided, false);
  assert.equal(r.hack, undefined);
  // 원격 서버 이름은 ssh 에 그대로 넘어가므로, 옵션으로 읽힐 모양("-" 로 시작)이나 빈칸, 기호가 든 것은 버린다.
  const post = async (body) => (await fetch(`${base}/api/config`, { method: 'POST', headers: keyed(), body: JSON.stringify(body) })).json();
  assert.deepEqual((await post({ remotes: ['my-server', ' user@example.com ', '-oProxyCommand=calc', 'a b', 'x;rm', 'my-server', 7] })).remotes, ['my-server', 'user@example.com']);
  assert.deepEqual((await post({ remotes: [] })).remotes, []);
  // 하는 일이 없을 때 진행을 물으면 비어 있다.
  assert.deepEqual(await (await fetch(`${base}/api/progress?d=2026-12-02`, { headers: keyed() })).json(), { job: null });
});

test('하루 기록: 정리본 저장, 손으로 고치기, 지우기', async () => {
  const d = '2026-12-02';
  await fetch(`${base}/api/collect`, { method: 'POST', headers: keyed(), body: JSON.stringify({ d }) });
  let r = await (await fetch(`${base}/api/summary`, { method: 'POST', headers: keyed(), body: JSON.stringify({ d, text: '26.12.02 업무 내용 정리\n1. a' }) })).json();
  assert.equal(r.rec.summary.by, 'manual');
  const month = await (await fetch(`${base}/api/month?ym=2026-12`, { headers: keyed() })).json();
  assert.equal(month.days[d].summary, '26.12.02 업무 내용 정리\n1. a');
  r = await (await fetch(`${base}/api/delete`, { method: 'POST', headers: keyed(), body: JSON.stringify({ d }) })).json();
  assert.equal(r.deleted, true);
  assert.equal((await (await fetch(`${base}/api/day?d=${d}`, { headers: keyed() })).json()).rec, null);
});

test('찾기: 띄어 쓴 말이 모두 든 줄을 날짜별로 돌려주고, 지운 날은 나오지 않는다', async () => {
  const d = '2026-12-03';
  await fetch(`${base}/api/collect`, { method: 'POST', headers: keyed(), body: JSON.stringify({ d }) });
  await fetch(`${base}/api/summary`, { method: 'POST', headers: keyed(), body: JSON.stringify({ d, text: '26.12.03 업무 내용 정리\n1. 결제 화면 수정\n\n2. 로그인 오류 확인' }) });
  const find = async (q) => (await fetch(`${base}/api/search?q=${encodeURIComponent(q)}`, { headers: keyed() })).json();
  let r = await find('화면 결제');
  assert.equal(r.total, 1);
  assert.deepEqual(r.days.map((x) => x.day), [d]);
  assert.equal(r.days[0].hits[0].kind, 'summary');
  assert.equal(r.days[0].hits[0].text, '결제 화면 수정');
  assert.equal((await find('결제 로그인')).total, 0); // 서로 다른 줄에 있으면 찾지 않는다
  assert.equal((await find('결')).total, 0); // 한 글자는 찾지 않는다
  await fetch(`${base}/api/delete`, { method: 'POST', headers: keyed(), body: JSON.stringify({ d }) });
  assert.equal((await find('화면 결제')).total, 0);
});
