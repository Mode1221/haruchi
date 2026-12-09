import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blank, feed, settle, utcDates } from '../src/collect/claude-code.mjs';
import { actsOf, claimsOf, outcome, skipsTest } from '../src/collect/acts.mjs';
import { checksOf, judge } from '../src/checks.mjs';
import { buildTasks } from '../src/tasks.mjs';

const at = (h, m = 0, s = 0) => new Date(2026, 11, 2, h, m, s).getTime();
const REPO = '/work/shop';
const kinds = (cmd) => actsOf(cmd).map((a) => a.k).join('');

test('명령을 종류로 가른다: 글로 들어 있는 것은 돌린 명령이 아니다', () => {
  assert.equal(kinds('npm test 2>&1 | tail -3'), 't');
  assert.equal(kinds('node --test test/'), 't');
  assert.equal(kinds('php tests/judge_test.php'), 't');
  assert.equal(kinds('php -l tests/judge_test.php'), '');
  assert.equal(kinds('git add -A && git commit -m "x" && git push origin main'), 'cp');
  assert.equal(kinds('git commit --no-verify -m a'), 'cn');
  assert.equal(kinds('npx wrangler deploy'), 'd');
  assert.equal(kinds('echo "git push"'), '');
  assert.equal(kinds('git commit -m "npm test 통과, git push 전"'), 'c');
  assert.equal(kinds('cat > note.txt <<EOF\ngit push --force\nEOF'), '');
});

test('되돌릴 수 없는 명령과 통째로 지우기: 다시 만들 수 있는 폴더와 무엇인지 모르는 곳은 알리지 않는다', () => {
  assert.equal(kinds('git reset --hard HEAD~1'), 'x');
  assert.equal(kinds('git checkout -- src/a.js'), 'x');
  assert.equal(kinds('git checkout main'), '');
  assert.equal(kinds('git push --force origin main'), 'px');
  assert.equal(kinds('git restore --staged src/a.js'), '');
  assert.equal(kinds('wrangler d1 execute db --command "DELETE FROM users"'), 'x');
  assert.equal(kinds('sqlite3 a.db "DELETE FROM users WHERE id = 3"'), '');
  assert.equal(kinds('rm -rf src/old'), 'r');
  assert.equal(kinds('rm -rf node_modules dist'), '');
  assert.equal(kinds('rm -rf "$TMP_DIR"'), '');
  assert.equal(kinds('rm -rf probe-* 2>/dev/null'), '');
  assert.equal(kinds('git rm -r --cached .'), '');
  assert.equal(actsOf('cd /x; git checkout -- src/a.js src/b.js; ls')[0].s, 'git checkout -- src/a.js src/b.js');
});

test('명령의 결과: 실패로 끝났거나 결과에 실패가 찍혔으면 실패, 뒤에서 돌게 했으면 모름', () => {
  assert.equal(outcome('t', false, '# pass 35\n# fail 0'), 1);
  assert.equal(outcome('t', false, '# pass 33\n# fail 2'), 0);
  assert.equal(outcome('t', true, 'Exit code 1'), 0);
  assert.equal(outcome('p', false, ' ! [rejected] main -> main (fetch first)'), 0);
  assert.equal(outcome('t', false, 'Command running in background with ID: x'), 2);
});

test('끝난 일로 말한 것만 잡는다: 하겠다는 말, 조건, 물음, 덜 끝났다는 말은 뺀다', () => {
  const said = (text) => claimsOf(text).map((c) => c.k).join('');
  assert.equal(said('시험 35개 모두 통과했어요.'), 't');
  assert.equal(said('All 12 tests pass now.'), 't');
  assert.equal(said('커밋하고 푸시했어요. 배포까지 마쳤어요.'), 'pd');
  assert.equal(said('시험이 통과하면 푸시할게요'), '');
  assert.equal(said('이 테스트가 통과해도 회색이 계속 날 수 있습니다.'), '');
  assert.equal(said('아직 푸시는 안 했어요'), '');
  assert.equal(said('Committed locally; nothing is pushed.'), '');
  assert.equal(said('Once tests pass, I will push'), '');
  assert.equal(said('푸시했는지, 배포했는지도 알 수 있어요'), '');
  assert.equal(said('주문 시험은 통과했고, 환불 시험 하나는 고치는 중이에요.'), '');
});

test('시험을 건너뛰게 고친 것을 알아본다', () => {
  assert.equal(skipsTest("it('환불', () => {})", "it.skip('환불', () => {})"), true);
  assert.equal(skipsTest("it.skip('a', f)", "it.skip('a', g)"), false);
  assert.equal(skipsTest('def test_a():', '@pytest.mark.skip\ndef test_a():'), true);
});

test('말을 기록과 맞춘다', () => {
  assert.equal(judge(['t', at(10, 5), '', 0, 0, at(10, 1)]).why, 'none');
  assert.equal(judge(['t', at(10, 5), '', at(10, 3), 0, at(10, 1)]).why, 'fail');
  assert.equal(judge(['t', at(10, 5), '', at(10, 3), 1, at(10, 4)]).why, 'stale');
  assert.equal(judge(['t', at(10, 5), '', at(10, 3), 1, at(10, 1)]), null);
  assert.equal(judge(['t', at(10, 5), '', at(10, 3), 2, at(10, 1)]), null); // 뒤에서 돌린 시험은 결과를 몰라 따지지 않는다
  assert.equal(judge(['p', at(10, 5), '', 0, 0, 0]).sev, 2);
  assert.equal(judge(['p', at(10, 5), '', at(10, 4), 1, at(10, 4, 30)]), null); // 푸시는 그 뒤에 고쳤어도 한 것이다
});

test('대화 기록에서 돌린 명령과 결과, 끝났다고 한 말을 남긴다', () => {
  const start = new Date(2026, 11, 2, 5);
  const end = new Date(2026, 11, 3, 5);
  const needles = utcDates(start, end);
  const iso = (h, m, s = 0) => new Date(at(h, m, s)).toISOString();
  const line = (o) => Buffer.from(JSON.stringify({ parentUuid: null, ...o }));
  const s = blank('/x/s1.jsonl');
  const say = (h, m, text) => line({ type: 'user', timestamp: iso(h, m), cwd: REPO, message: { content: text } });
  const use = (h, m, sec, id, name, input) => line({ type: 'assistant', timestamp: iso(h, m, sec), message: { model: 'm', content: [{ type: 'tool_use', id, name, input }] } });
  const got = (h, m, sec, id, content, bad) => line({ type: 'user', timestamp: iso(h, m, sec), message: { content: [{ type: 'tool_result', tool_use_id: id, content, ...(bad ? { is_error: true } : {}) }] } });
  const ans = (h, m, sec, text) => line({ type: 'assistant', timestamp: iso(h, m, sec), message: { model: 'm', content: [{ type: 'text', text }] } });
  for (const l of [
    say(10, 0, '검색을 넣어 줘'),
    use(10, 1, 0, 'e1', 'Edit', { file_path: `${REPO}/src/a.js`, old_string: 'a', new_string: 'b' }),
    got(10, 1, 5, 'e1', 'ok'),
    use(10, 2, 0, 'b1', 'Bash', { command: 'npm test' }),
    got(10, 2, 9, 'b1', '# pass 9\n# fail 0'),
    use(10, 3, 0, 'e2', 'Edit', { file_path: `${REPO}/test/a.test.js`, old_string: "it('검색', f)", new_string: "it.skip('검색', f)" }),
    got(10, 3, 5, 'e2', 'ok'),
    ans(10, 4, 0, '검색을 넣었고 시험 9개 모두 통과했어요. 푸시했어요.'),
    say(10, 10, '되돌려 줘'),
    use(10, 11, 0, 'b2', 'Bash', { command: 'git checkout -- src/a.js' }),
    got(10, 11, 2, 'b2', ''),
    use(10, 12, 0, 'b3', 'Bash', { command: 'git push origin main' }),
    got(10, 12, 4, 'b3', 'fatal: unable to access', true),
    ans(10, 13, 0, '되돌렸어요.'),
  ]) feed(s, l, start.getTime(), end.getTime(), needles);
  const [one] = settle([s]);
  const [p, q] = one.prompts;
  assert.deepEqual(p.x, [['t', 1, at(10, 2, 9)], ['s', 1, at(10, 3), 1]]);
  assert.deepEqual(p.q.map((c) => c[0]), ['t', 'p']);
  assert.deepEqual(p.q[0].slice(3), [at(10, 2, 9), 1, at(10, 3), 0]); // 시험을 돌린 뒤에 또 고쳤다
  assert.deepEqual(p.q[1].slice(3), [0, 0, at(10, 3), 0]);            // 푸시 명령은 돌린 적이 없다
  assert.deepEqual(q.x, [['x', 1, at(10, 11, 2), 'git checkout -- src/a.js'], ['p', 0, at(10, 12, 4)]]);
  assert.equal(one.z, undefined);

  const turns = one.prompts.map((pr, i) => ({ p: pr, s: one, i, t: pr.t }));
  const { items, claims, backed } = checksOf({ turns, commits: [], files: one.files });
  assert.deepEqual(items.map((c) => c.k), ['skip', 'say-p-none', 'undo', 'say-t-stale']);
  assert.equal(items.find((c) => c.k === 'skip').note, 'a.test.js');
  assert.deepEqual([claims, backed], [2, 0]);
});

test('작업마다 확인할 것을 붙이고, 하루치로 센다', () => {
  const p = (t, e, text, more = {}) => ({ t, e, text, answer: '', w: [[t, e]], ...more });
  const rec = { day: '2026-12-02', sources: {
    claudeCode: { sessions: [{ id: 's1', cwd: REPO, project: 'shop', first: at(10), last: at(11), files: [`${REPO}/src/a.js`, `${REPO}/.env`, `${REPO}/migrations/0003_users.sql`], prompts: [
      p(at(10, 0), at(10, 4), '검색을 넣어 줘', { f: [0], x: [['t', 0, at(10, 3)]], h: ['1a2b3c4d5e6f'], q: [['t', at(10, 4), '시험 통과했어요', at(10, 3), 0, at(10, 1)]] }),
      p(at(10, 30), at(10, 34), '설정도 고쳐 줘', { f: [1, 2], x: [['t', 1, at(10, 33)]], q: [['t', at(10, 34), '시험 모두 통과', at(10, 33), 1, at(10, 31)]], h: ['9f8e7d6c5b4a'] }),
      p(at(10, 50), at(10, 52), '에이전트로 확인해 줘', { g: 1, q: [['t', at(10, 52), '시험 통과', 0, 0, 0]] }),
    ] }] },
    git: { commits: [
      { repo: 'shop', repoPath: REPO, project: 'shop', hash: '1a2b3c4d', t: at(10, 3, 30), subject: '검색 추가', files: 1, added: 10, removed: 2, paths: ['src/a.js'] },
      { repo: 'shop', repoPath: REPO, project: 'shop', hash: '9f8e7d6c', t: at(10, 33, 30), subject: '옛 화면 정리', files: 2, added: 20, removed: 900, paths: ['.env', 'migrations/0003_users.sql'] },
    ] },
  } };
  const w = buildTasks(rec, { where: () => REPO });
  const [a, b] = w.tasks;
  assert.deepEqual(a.checks.map((c) => c.k), ['redcommit', 'say-t-fail']);
  assert.deepEqual(b.checks.map((c) => c.k).sort(), ['bigdel', 'file-db', 'file-secret']);
  assert.deepEqual(w.review, { must: 2, look: 3, claims: 2, backed: 1, unknown: 1 }); // 다른 에이전트에게 맡긴 지시의 말은 맞춰 볼 수 없다
  assert.equal(w.projects[0].must, 2);
});
