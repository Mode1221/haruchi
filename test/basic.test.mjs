import test from 'node:test';
import assert from 'node:assert/strict';
import { redact } from '../src/redact.mjs';
import { cleanPrompt } from '../src/collect/claude-code.mjs';
import { dayOf, rangeOf, shortDay } from '../src/day.mjs';
import { condense } from '../src/condense.mjs';
import { parseVisit } from '../src/collect/browser.mjs';
import { summarize, tidy } from '../src/summarize.mjs';
import { fileURLToPath } from 'node:url';

test('열쇠 값과 연락처를 지운다', () => {
  const s = redact('key sk-ant-abcdefghijklmnop1234 mail a.b@example.co.kr tel 010-1234-5678 password=hunter22 url https://x.io/cb?code=abc123&x=1');
  assert.ok(!s.includes('sk-ant-abcdefghijklmnop1234'));
  assert.ok(!s.includes('a.b@example.co.kr'));
  assert.ok(!s.includes('010-1234-5678'));
  assert.ok(!s.includes('hunter22'));
  assert.ok(!s.includes('abc123'));
  assert.ok(s.includes('x=1'));
});

test('사람이 친 말만 남긴다', () => {
  assert.equal(cleanPrompt('<system-reminder>숨김</system-reminder>\n배포해'), '배포해');
  assert.equal(cleanPrompt([{ type: 'tool_result', content: 'x' }]), null);
  assert.equal(cleanPrompt('<agent-message from="a1">보고</agent-message>'), null);
  assert.equal(cleanPrompt('<task-notification>끝</task-notification>'), null);
  assert.equal(cleanPrompt('This session is being continued from a previous conversation'), null);
  assert.equal(cleanPrompt([{ type: 'text', text: '이거 고쳐 줘' }, { type: 'image' }]), '이거 고쳐 줘\n[이미지]');
});

test('본인 확인, 로그인, 결제 화면은 기록하지 않고 주소의 ? 뒤는 버린다', () => {
  assert.equal(parseVisit('https://ekyc.naver.com/sign/route', '네이버인증서'), null);
  assert.equal(parseVisit('https://nid.naver.com/nidlogin.login', '네이버'), null);
  assert.equal(parseVisit('https://shop.example.com/order', '주문/결제'), null);
  assert.equal(parseVisit('https://www.example.com/login', '예시'), null);
  assert.deepEqual(parseVisit('https://www.example.com/docs/a?token=abc&u=1', '문서'), { kind: 'page', host: 'example.com', url: 'https://www.example.com/docs/a', title: '문서' });
  assert.equal(parseVisit('https://mail.google.com/mail/u/0/', '받은편지함 (3) - someone@example.com').title, '');
  assert.deepEqual(parseVisit('https://www.google.com/search?q=node+sqlite', 'x'), { kind: 'search', engine: 'Google', q: 'node sqlite' });
});

const sample = () => {
  const t = new Date(2026, 11, 2, 10, 0).getTime();
  return { day: '2026-12-02', worker: 'me', sources: { claudeCode: { sessions: [{ title: 't', cwd: '/a/b', first: t, last: t, files: [], commits: 0, prompts: [{ t, text: '배포해', answer: '끝' }] }] }, git: { commits: [] }, browser: { searches: [], pages: [] } } };
};
const fake = `"${process.execPath}" "${fileURLToPath(new URL('../fixtures/fake-claude.mjs', import.meta.url))}"`;

test('이 컴퓨터의 Claude Code 로 정리: 기록을 표준 입력으로 넘기고, 군말을 떼고 첫 줄부터 남긴다', async () => {
  process.env.WORKLOG_CLAUDE_BIN = fake;
  delete process.env.FAKE_CLAUDE_FAIL;
  const r = await summarize(sample(), { summarizer: 'claude-cli', detail: 'titles' });
  assert.equal(r.ok, true);
  assert.equal(r.by, 'claude-cli');
  assert.equal(r.text, '26.12.02 업무 내용 정리\n1. 받은 글 있음\n\n2. 둘째 항목');
});

test('Claude Code 에 로그인이 안 되어 있으면 고칠 방법을 알려 준다', async () => {
  process.env.WORKLOG_CLAUDE_BIN = fake;
  process.env.FAKE_CLAUDE_FAIL = '1';
  await assert.rejects(() => summarize(sample(), { summarizer: 'claude-cli', detail: 'titles' }), /\/login/);
  delete process.env.FAKE_CLAUDE_FAIL;
});

test('말을 건 AI 세션 방식은 넘길 글만 돌려준다', async () => {
  const r = await summarize(sample(), { summarizer: 'session', detail: 'titles' });
  assert.equal(r.ok, false);
  assert.ok(r.prompt.includes('26.12.02 업무 내용 정리'));
});

test('앞뒤 군말과 코드 울타리를 뗀다', () => {
  assert.equal(tidy('```\n26.12.02 업무 내용 정리\n1. a\n```', '2026-12-02'), '26.12.02 업무 내용 정리\n1. a');
  assert.equal(tidy('26.12.02 업무 내용 정리\n\n1. a\n\n\n2. b', '2026-12-02'), '26.12.02 업무 내용 정리\n1. a\n\n2. b');
});

test('새벽 작업은 전날로 친다', () => {
  assert.equal(dayOf(new Date(2026, 11, 3, 2, 30), 5), '2026-12-02');
  assert.equal(dayOf(new Date(2026, 11, 3, 5, 0), 5), '2026-12-03');
  const { start, end } = rangeOf('2026-12-02', 5);
  assert.equal(start.getHours(), 5);
  assert.equal(end.getTime() - start.getTime(), 24 * 3600e3);
  assert.equal(shortDay('2026-12-02'), '26.12.02');
});

test('추린 기록은 정한 크기를 넘지 않고 열쇠 값을 담지 않는다', () => {
  const t = new Date(2026, 11, 2, 10, 0).getTime();
  const rec = { day: '2026-12-02', worker: 'me', sources: {
    claudeCode: { sessions: [{ title: 't', cwd: '/a/b', branch: 'main', first: t, last: t, files: ['/a/b/c.js'], commits: 1,
      prompts: Array.from({ length: 40 }, (_, i) => ({ t, text: `지시 ${i} token=abcd1234efgh ` + 'x'.repeat(500), answer: '끝' })) }] },
    git: { commits: [{ t, repo: 'r', subject: 's', files: 1, added: 2, removed: 3 }] },
    browser: { searches: [{ t, q: 'node sqlite' }], pages: [{ t, host: 'example.com', title: 'T' }] },
  } };
  const out = condense(rec, { maxChars: 3000 });
  assert.ok(out.length <= 3100);
  assert.ok(!out.includes('abcd1234efgh'));
  assert.ok(out.includes('가운데 지시'));
  assert.ok(out.includes('node sqlite'));
});
