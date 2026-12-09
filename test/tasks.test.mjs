import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blank, feed, settle, utcDates } from '../src/collect/claude-code.mjs';
import { statOf } from '../src/collect/git.mjs';
import { buildTasks, findTask, linkCommit, measure, stripRefs, turnsOf, unionLen } from '../src/tasks.mjs';
import { carryOver } from '../src/carry.mjs';
import { condense } from '../src/condense.mjs';
import { buildPrompt } from '../src/summarize.mjs';

const at = (h, m = 0, s = 0) => new Date(2026, 11, 2, h, m, s).getTime();
const REPO = '/work/shop';
const where = (file) => (String(file).replace(/\\/g, '/').toLowerCase().startsWith(REPO) ? REPO : ''); // 저장소 안의 파일인지

// 세션 하나: 고치고, 확인하고, 커밋하고, 다른 파일을 고치다 말고, 한참 뒤에 묻기만 한다. 손으로 만든 커밋이 하나 따로 있다.
function sample() {
  const p = (t, e, text, more = {}) => ({ t, e, text, answer: '', w: [[t, e]], ...more });
  return {
    day: '2026-12-02', worker: 'me',
    sources: {
      claudeCode: { sessions: [{
        id: 's1', title: '상점', cwd: REPO, project: 'shop', first: at(10), last: at(13, 1), files: [`${REPO}/src/a.js`, `${REPO}/docs/b.md`],
        prompts: [
          p(at(10, 0), at(10, 4), '회원 목록에 검색을 넣어 줘', { f: [0] }),
          p(at(10, 5), at(10, 6), '잘 되는지 확인해 줘'),
          p(at(10, 10), at(10, 11), '커밋해 줘', { c: [[at(10, 10, 30), at(10, 10, 31)]], h: ['1a2b3c4d5e6f'] }),
          p(at(10, 20), at(10, 25), '안내 문서도 고쳐 줘', { f: [1] }),
          p(at(13, 0), at(13, 1), '배포는 언제 하는 게 좋을까?'),
        ],
      }] },
      git: { commits: [
        { repo: 'shop', repoPath: REPO, project: 'shop', hash: '1a2b3c4d', t: at(10, 10, 30), subject: '회원 목록에 검색 추가', files: 1, added: 10, removed: 2, paths: ['src/a.js'] },
        { repo: 'shop', repoPath: REPO, project: 'shop', hash: '9f8e7d6c', t: at(11, 0), subject: '손으로 고친 설정', files: 1, added: 1, removed: 1, paths: ['lib/z.js'] },
      ] },
      browser: {
        searches: [{ t: at(10, 2), q: 'sqlite like 검색' }],
        pages: [
          { t: at(10, 3), host: 'sqlite.org', title: 'LIKE' },
          ...Array.from({ length: 6 }, (_, i) => ({ t: at(15, i * 2), host: 'admin.example.com', title: '주문 목록' })),
        ],
      },
    },
  };
}

test('대화 기록에서 지시마다 고친 파일, 일한 구간, 커밋 번호를 남긴다', () => {
  const start = new Date(2026, 11, 2, 5);
  const end = new Date(2026, 11, 3, 5);
  const needles = utcDates(start, end);
  const iso = (h, m, s = 0) => new Date(at(h, m, s)).toISOString();
  const line = (o) => Buffer.from(JSON.stringify({ parentUuid: null, ...o })); // 진짜 기록처럼 type 이 맨 앞에 오지 않게 한다
  const s = blank('/x/s1.jsonl');
  const say = (h, m, text) => line({ type: 'user', timestamp: iso(h, m), cwd: REPO, message: { content: text } });
  const use = (h, m, sec, id, name, input) => line({ type: 'assistant', timestamp: iso(h, m, sec), message: { model: 'm', content: [{ type: 'tool_use', id, name, input }] } });
  const got = (h, m, sec, id, content) => line({ type: 'user', timestamp: iso(h, m, sec), message: { content: [{ type: 'tool_result', tool_use_id: id, content }] } });
  for (const l of [
    say(10, 0, '검색을 넣어 줘'),
    use(10, 1, 0, 'e1', 'Edit', { file_path: `${REPO}/src/a.js` }),
    got(10, 1, 5, 'e1', 'ok'),
    use(10, 2, 0, 'b1', 'Bash', { command: 'git add -A && git commit -m "검색 추가"' }),
    got(10, 2, 3, 'b1', '[main 1a2b3c4] 검색 추가\n 1 file changed, 10 insertions(+), 2 deletions(-)'),
    use(10, 30, 0, 'e2', 'Write', { file_path: `${REPO}/docs/b.md` }), // 5분 넘게 쉰 뒤의 일은 새 구간이다
    say(10, 40, '다음 일'),
  ]) feed(s, l, start.getTime(), end.getTime(), needles);
  const [one] = settle([s]);
  const p = one.prompts[0];
  assert.deepEqual(one.files, [`${REPO}/src/a.js`, `${REPO}/docs/b.md`]);
  assert.deepEqual(p.f, [0, 1]);
  assert.ok(p.h.includes('1a2b3c4'));
  assert.deepEqual(p.c, [[at(10, 2), at(10, 2, 3)]]);
  assert.equal(p.e, at(10, 30));
  assert.deepEqual(p.w, [[at(10, 0), at(10, 2, 3)], [at(10, 30), at(10, 30)]]);
  assert.equal(one.pend, undefined);
});

test('커밋이 바꾼 파일 이름과 양을 읽는다', () => {
  const s = statOf('\n10\t2\tsrc/a.js\n-\t-\timg/한글 이름.png\n 2 files changed, 10 insertions(+), 2 deletions(-)\n');
  assert.deepEqual(s, { files: 2, added: 10, removed: 2, paths: ['src/a.js', 'img/한글 이름.png'] });
});

test('겹친 시간은 한 번만 센다', () => {
  assert.equal(unionLen([[0, 10], [5, 20], [30, 40], [40, 41]]), 31);
});

test('세션과 커밋을 작업으로 묶는다', () => {
  const w = buildTasks(sample(), { where });
  const by = (id) => findTask(w.tasks, id);
  // 고친 지시, 그 사이의 확인, 커밋한 지시가 한 작업이다.
  const done = by('1a2b3c4');
  assert.equal(done.status, 'done');
  assert.deepEqual(done.sessions, [{ id: 's1', i: [0, 1, 2] }]);
  assert.equal(done.title, '회원 목록에 검색 추가');
  assert.equal(done.commits[0].how, 'hash');
  assert.equal(done.minutes, 11); // 10:00~10:11 (답이 끝나고 5분 안의 다음 지시까지 잇는다)
  assert.deepEqual(done.searches, ['sqlite like 검색']);
  assert.deepEqual(done.hosts, [{ host: 'sqlite.org', n: 1 }]);
  // 커밋에 들어가지 않은 고침은 따로, "커밋 전"으로 남는다.
  const open = w.tasks.find((t) => t.status === 'open');
  assert.deepEqual(open.sessions, [{ id: 's1', i: [3] }]);
  assert.deepEqual(open.open, [`${REPO}/docs/b.md`]);
  assert.equal(open.title, '안내 문서도 고쳐 줘');
  // 한참 뒤에 묻기만 한 것은 어느 작업에도 붙이지 않는다.
  const talk = w.tasks.find((t) => t.status === 'talk');
  assert.deepEqual(talk.sessions, [{ id: 's1', i: [4] }]);
  // 세션 없이 손으로 만든 커밋도 작업 하나다.
  const hand = by('9f8e7d6');
  assert.equal(hand.prompts, 0);
  assert.equal(hand.commits[0].how, 'none');
  // 어느 작업 때도 아닌 방문이 몰려 있으면 웹에서 한 일이다.
  const web = w.tasks.find((t) => t.status === 'web');
  assert.equal(web.visits, 6);
  assert.equal(web.hosts[0].host, 'admin.example.com');
  assert.equal(w.tasks.length, 5);
  assert.equal(w.open, 1);
  assert.deepEqual(w.links, { hash: 1, run: 0, files: 0, time: 0, none: 1 });
  const shop = w.projects.find((p) => p.name === 'shop');
  assert.equal(shop.tasks, 4);
  assert.equal(shop.minutes, 17); // 11분 + 5분 + 1분
});

test('모을 때 이미 커밋할 것이 없던 파일은 커밋 전으로 치지 않는다', () => {
  const rec = sample();
  rec.sources.git.dirty = { at: 1, files: [], dirs: [] };
  assert.equal(buildTasks(rec, { where }).open, 0);
  rec.sources.git.dirty = { at: 1, files: [], dirs: [`${REPO}/docs/`] }; // 폴더째 새로 만든 경우
  assert.equal(buildTasks(rec, { where }).open, 1);
  // 저장소 밖의 파일도 아니다.
  assert.equal(buildTasks(sample(), { where: () => '' }).open, 0);
});

test('번호를 못 봐도 고친 파일과 시간으로 커밋을 세션에 잇는다', () => {
  const rec = sample();
  const lists = turnsOf(rec.sources.claudeCode.sessions);
  const c = { ...rec.sources.git.commits[0], npaths: ['/src/a.js'], nrepo: REPO };
  const hit = linkCommit(c, lists, { hints: false });
  assert.equal(hit.how, 'files');
  assert.equal(hit.T.i, 2);
  assert.deepEqual(measure(rec), { commits: 2, known: 1, session: 1, turn: 1, missed: 0 });
});

test('지시마다 고친 파일을 남기기 전에 모은 날도 묶인다', () => {
  const rec = sample();
  for (const p of rec.sources.claudeCode.sessions[0].prompts) { delete p.f; delete p.w; delete p.e; delete p.c; delete p.h; }
  const w = buildTasks(rec, { where });
  assert.equal(findTask(w.tasks, '1a2b3c4').status, 'done');
  assert.ok(w.minutes > 0);
});

test('정리본의 근거 표시를 떼고, 번호로 작업을 찾는다', () => {
  assert.equal(stripRefs('   - 검색 추가 [#1a2b3c4] [#u1abc2d]\n2. 기타'), '   - 검색 추가\n2. 기타');
  const { tasks } = buildTasks(sample(), { where });
  assert.equal(findTask(tasks, '1a2b3c4d').id, '1a2b3c4'); // 길이가 달라도 앞자리가 같으면 같은 커밋
  assert.equal(findTask(tasks, 'zzzzzzz'), undefined);
});

test('AI에게 넘기는 글은 작업마다 번호를 달고, 줄 끝에 번호를 붙이라고 시킨다', () => {
  const rec = sample();
  const text = condense(rec);
  assert.ok(text.includes('[#1a2b3c4] 프로젝트 shop'));
  assert.ok(text.includes('커밋 10:10: 회원 목록에 검색 추가'));
  assert.ok(text.includes('10:00 지시: 회원 목록에 검색을 넣어 줘'));
  assert.ok(text.includes('## 세션 없이 웹에서만 한 일'));
  const { prompt } = buildPrompt(rec, {});
  assert.ok(prompt.includes('[#1a2b3c4]'));
  assert.ok(prompt.includes('번호를 기록에 적힌 그대로 붙인다'));
});

test('하다 만 일: 지금도 커밋 전인 파일만, 오늘 다시 손댄 파일은 빼고 돌려준다', async () => {
  const days = { '2026-12-02': sample() };
  days['2026-12-02'].sources.git.dirty = { at: 1, files: [`${REPO}/docs/b.md`], dirs: [] };
  const opts = (dirtyNow) => ({ read: (d) => days[d] ?? null, repo: (dir) => (where(dir + '/x') ? { top: REPO } : null), dirty: async () => ({ files: dirtyNow, dirs: [] }) });
  // tasksOf 는 이 컴퓨터의 폴더를 보므로, 여기서는 저장소가 있다고 알려 주는 buildTasks 결과와 같은지 따로 본다.
  const open = buildTasks(days['2026-12-02'], { where }).tasks.find((t) => t.status === 'open');
  const read = (d) => (days[d] ? { ...days[d] } : null);
  const still = await carryOver(['2026-12-02'], null, { ...opts([`${REPO}/docs/b.md`]), read, tasks: (rec) => buildTasks(rec, { where }) });
  assert.deepEqual(still.map((x) => [x.day, x.id, x.files]), [['2026-12-02', open.id, [`${REPO}/docs/b.md`]]]);
  const committed = await carryOver(['2026-12-02'], null, { ...opts([]), read, tasks: (rec) => buildTasks(rec, { where }) });
  assert.deepEqual(committed, []);
  const today = { sources: { claudeCode: { sessions: [{ files: [`${REPO}/docs/b.md`] }] } } };
  const resumed = await carryOver(['2026-12-02'], today, { ...opts([`${REPO}/docs/b.md`]), read, tasks: (rec) => buildTasks(rec, { where }) });
  assert.deepEqual(resumed, []);
});
