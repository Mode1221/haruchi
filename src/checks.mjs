// 작업마다 "사람이 한 번 볼 것"을 추린다. AI 를 쓰지 않고, 세션이 실제로 돌린 명령과 그 결과만 본다.
//  - 말과 기록: AI 가 "시험 통과", "푸시했다", "배포했다"고 답했는데 그 명령을 돌린 기록이 없거나 실패였던 것
//  - 되돌릴 수 없는 명령, 검사를 건너뛴 커밋, 건너뛰게 고친 시험, 시험이 실패한 채로 한 커밋
//  - 비밀 값, 배포 설정, DB 구조처럼 사람이 봐야 하는 파일, 크게 지운 커밋
// sev 2 는 꼭 확인할 것, 1 은 살펴볼 것.

const SAID = { t: '시험이 통과했다고', p: '푸시했다고', d: '배포했다고' };
const RAN = { t: '시험을', p: '푸시 명령을', d: '배포 명령을' };
const LAST = { t: '마지막으로 돌린 시험은', p: '마지막 푸시는', d: '마지막 배포는' };

const FILES = [
  ['secret', /(?:^|[\\/])\.env(?:\.(?!example|sample|template)[\w-]+)?$|(?:^|[\\/])\.dev\.vars$|(?:^|[\\/])(?:secrets?|credentials?)\.[\w.]+$|\.(?:pem|p12|pfx|keystore)$|(?:^|[\\/])id_(?:rsa|ed25519)[\w.]*$/i, '비밀 값이 든 파일을 고쳤어요'],
  ['deploy', /[\\/]\.github[\\/]workflows[\\/]|(?:^|[\\/])(?:Dockerfile[\w.-]*|docker-compose[\w.-]*\.ya?ml|wrangler\.(?:toml|jsonc?)|vercel\.json|netlify\.toml|fly\.toml|\.gitlab-ci\.yml)$/i, '배포·자동 확인 설정을 고쳤어요'],
  ['db', /[\\/]migrations?[\\/][^\\/]+$|(?:^|[\\/])schema\.(?:prisma|sql)$/i, 'DB 구조를 바꾸는 파일을 고쳤어요'],
];
const baseOf = (f) => String(f).replace(/\\/g, '/').split('/').pop();

// 말 하나를 기록과 맞춘다. 맞으면 null.
// q: [종류, 말한 때, 그 말, 그 명령을 마지막으로 돌린 때, 그 결과(1 성공, 0 실패, 2 모름), 마지막으로 코드를 고친 때]
export function judge(q) {
  const [k, , , ranAt, ok, editAt] = q;
  if (!ranAt) return { why: 'none', sev: 2, text: `${SAID[k]} 답했는데, ${RAN[k]} 돌린 기록이 없어요` };
  if (ok === 0) return { why: 'fail', sev: 2, text: `${SAID[k]} 답했는데, ${LAST[k]} 실패였어요` };
  if (k === 't' && editAt > ranAt) return { why: 'stale', sev: 1, text: '시험이 통과했다고 답했는데, 그 뒤에 코드를 또 고치고 다시 돌리지 않았어요' };
  return null;
}

// turns: 그 작업의 지시들({ p 지시, s 세션, i 순번 }), commits: 그 작업의 커밋, files: 고친 파일.
export function checksOf({ turns = [], commits = [], files = [] }) {
  const items = [];
  const seen = new Set(); // 같은 말은 작업마다 한 번만 적는다
  const add = (k, sev, text, t, more = {}) => { const key = k.startsWith('say-') ? k : k + '|' + (more.note ?? ''); if (seen.has(key)) return; seen.add(key); items.push({ k, sev, text, t, ...more }); };
  let claims = 0;
  let backed = 0;
  let unknown = 0;

  for (const T of turns) {
    const p = T.p;
    const at = { sid: T.s.id, i: T.i };
    for (const q of p.q ?? []) {
      // 그 세션이 앞서 다른 에이전트에게 일을 맡겼으면, 그 에이전트가 돌린 명령은 이 기록에 없어서 맞춰 볼 수 없다.
      if ((p.g || q[6]) && !q[3]) { unknown++; continue; }
      claims++;
      const bad = judge(q);
      if (!bad) { backed++; continue; }
      add(`say-${q[0]}-${bad.why}`, bad.sev, bad.text, q[1], { note: q[2], ...at });
    }
    for (const e of p.x ?? []) {
      const [k, ok, t, more] = e;
      if (k === 'x' && ok !== 0) add('undo', 2, '되돌릴 수 없는 명령을 돌렸어요', t, { note: more, ...at });
      else if (k === 'r' && ok !== 0) add('wipe', 1, '폴더나 파일을 통째로 지웠어요', t, { note: more, ...at });
      else if (k === 'n' && ok !== 0) add('noverify', 2, '검사를 건너뛰고 커밋했어요(--no-verify)', t, at);
      else if (k === 's') add('skip', 2, '시험을 건너뛰게 고쳤어요', t, { note: baseOf(T.s.files?.[more] ?? ''), ...at });
    }
  }

  // 시험이 실패한 채로 커밋했는가: 커밋 바로 앞에 돌린 시험의 결과를 본다.
  const tests = turns.flatMap((T) => (T.p.x ?? []).filter((e) => e[0] === 't' && e[1] !== 2).map((e) => ({ ok: e[1], t: e[2] }))).sort((a, b) => a.t - b.t);
  for (const c of commits) {
    const last = tests.filter((x) => x.t <= c.t + 2000).at(-1);
    if (last && last.ok === 0 && c.t - last.t < 30 * 60e3) add('redcommit', 2, '시험이 실패한 채로 커밋했어요', c.t, { note: c.subject });
    const added = c.added ?? 0;
    const removed = c.removed ?? 0;
    if (removed >= 300 && removed >= added * 3) add('bigdel', 1, `${removed.toLocaleString('en-US')}줄을 지웠어요(더한 것은 ${added.toLocaleString('en-US')}줄)`, c.t, { note: c.subject });
  }

  const paths = [...new Set([...files, ...commits.flatMap((c) => c.paths ?? [])])];
  for (const [k, re, text] of FILES) {
    const hit = paths.filter((f) => re.test(f));
    if (hit.length) add('file-' + k, 1, text, turns.at(-1)?.t ?? commits.at(-1)?.t ?? 0, { note: [...new Set(hit.map(baseOf))].slice(0, 4).join(', ') });
  }

  items.sort((a, b) => b.sev - a.sev || a.t - b.t);
  return { items, claims, backed, unknown };
}
