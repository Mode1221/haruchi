import { test } from 'node:test';
import assert from 'node:assert/strict';
import { labelOf, markOf, mineOn, sift } from '../src/collect/shared.mjs';

const at = (h, m = 0) => new Date(2026, 11, 9, h, m).getTime();
const HOST = 'office';
const REPO = '/srv/app';
// 세션 하나: 지시 하나에서 커밋을 만들었고, 그 결과에 커밋 번호가 찍혔다.
const session = (id, h, hash, text) => ({ id, host: HOST, project: 'app', cwd: REPO, first: at(h), last: at(h, 30), files: [`${REPO}/src/${id}.php`],
  prompts: [{ t: at(h), e: at(h, 20), w: [[at(h), at(h, 20)]], text, answer: '', f: [0], ...(hash ? { h: [hash + '0000'], c: [[at(h, 19), at(h, 20)]] } : {}) }] });
const commit = (hash, h, subject, author = 'deploy') => ({ host: HOST, repo: 'app', repoPath: REPO, project: 'app', hash, t: at(h, 19), subject, author, files: 1, added: 3, removed: 1, paths: [] });

test('커밋 표시: 제목 끝의 이니셜, 없으면 커밋한 사람 이름', () => {
  assert.equal(markOf('261209 AI 과금 작업중 - KSH'), 'KSH');
  assert.equal(markOf('로그인 수정 -JSH'), 'JSH');
  assert.equal(markOf('로그인 수정 - done'), '');
  assert.equal(markOf('fix: 검색 추가'), '');
  assert.equal(markOf('feat: re-run'), '');
  assert.equal(labelOf({ subject: '검색 추가', author: 'Kim' }), 'Kim');
  assert.equal(labelOf({ subject: '검색 추가 - JSH', author: 'deploy' }), 'JSH');
});

test('혼자 쓰는 서버는 그대로 둔다', () => {
  const input = { sessions: [session('s1', 10, '1a2b3c4d', '검색 넣어 줘')], commits: [commit('1a2b3c4d', 10, '검색 추가')] };
  const r = sift(input, { known: {} });
  assert.equal(r.shared, false);
  assert.equal(r.sessions.length, 1);
  assert.equal(r.commits.length, 1);
});

test('여럿이 쓰는 서버 계정: 내 표시의 커밋과 그 커밋을 만든 세션만 남긴다', () => {
  const sessions = [
    session('mine', 10, '1a2b3c4d', '로그인 고쳐 줘'),
    session('theirs', 11, '9f8e7d6c', '과금 계획 세워 줘'),
    session('nobody', 14, '', '테이블 이름 추천해 줘'),
  ];
  const commits = [commit('1a2b3c4d', 10, '로그인 수정 - JSH'), commit('9f8e7d6c', 11, '과금 작업중 - KSH'), commit('77777777', 16, '손으로 올린 것 - JSH')];
  const known = {};
  const r = sift({ sessions, commits }, { mine: ['jsh'], known });
  assert.equal(r.shared, true);
  assert.deepEqual(r.sessions.map((s) => s.id), ['mine']);
  assert.deepEqual(r.commits.map((c) => c.hash), ['1a2b3c4d', '77777777']);
  // 누구 것인지 모르는 세션은 내용 없이 시각과 첫 말 앞머리만 남는다. 남의 것으로 드러난 세션은 목록에도 없다.
  assert.deepEqual(r.held.map((h) => [h.id, h.prompts, h.hint]), [['nobody', 1, '테이블 이름 추천해 줘']]);
  assert.equal(r.held[0].text, undefined);
  assert.deepEqual(known.sessions, { mine: 'JSH', theirs: 'KSH' });

  // 다음 날 그 세션이 커밋 없이 이어져도, 알아 둔 주인대로 가른다.
  const next = sift({ sessions: [session('mine', 10, '', '이어서'), session('theirs', 11, '', '이어서')], commits: [] }, { mine: ['JSH'], known });
  assert.deepEqual(next.sessions.map((s) => s.id), ['mine']);
  assert.equal(next.held.length, 0);
});

test('내 표시를 아직 적지 않았으면 여럿이 쓰는 서버의 기록은 하나도 넣지 않는다', () => {
  const r = sift({ sessions: [session('a', 10, '1a2b3c4d', '로그인'), session('b', 14, '', '질문')], commits: [commit('1a2b3c4d', 10, '로그인 - JSH'), commit('9f8e7d6c', 11, '과금 - KSH')] }, { known: {} });
  assert.equal(r.sessions.length, 0);
  assert.equal(r.commits.length, 0);
  assert.deepEqual(r.held.map((h) => h.id), ['b']);
});

test('손으로 고른 것이 먼저다: 내 것, 내 것 아님', () => {
  const sessions = [session('a', 10, '1a2b3c4d', '로그인'), session('b', 14, '', '질문'), session('c', 15, '', '다른 질문')];
  const commits = [commit('1a2b3c4d', 10, '로그인 - JSH'), commit('9f8e7d6c', 11, '과금 - KSH')];
  const r = sift({ sessions, commits }, { mine: ['JSH'], yes: ['b'], no: ['a', 'c'], known: {} });
  assert.deepEqual(r.sessions.map((s) => s.id), ['b']);
  assert.equal(r.held.length, 0);
});

test('전에 모아 둔 기록에서 남의 것을 가려낸다', () => {
  const known = { labels: ['JSH', 'KSH'], sessions: { mine: 'JSH', theirs: 'KSH' } };
  const who = mineOn(known, { mine: ['JSH'] });
  assert.deepEqual(['mine', 'theirs', 'nobody'].map((id) => who.session({ id })), [true, false, false]);
  assert.deepEqual([who.commit({ subject: 'a - JSH' }), who.commit({ subject: 'b - KSH' })], [true, false]);
  assert.equal(mineOn(undefined, {}).session({ id: 'x' }), true); // 여럿이 쓰는 서버로 드러난 적이 없으면 모두 둔다
});
