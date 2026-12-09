// 세션이 돌린 명령을 종류로 가르고, 그 결과가 성공이었는지 본다.
// AI 가 "시험 통과했어요", "푸시했어요"라고 한 말을 나중에 이 기록과 맞춰 본다(src/checks.mjs).
//   t 시험·검사  p 푸시  d 배포  c 커밋  x 되돌릴 수 없는 명령  r 통째로 지우기  n 검사를 건너뛴 커밋
import { redact } from '../redact.mjs';

const clip = (s, n) => { const one = String(s).replace(/\s+/g, ' ').trim(); return one.length > n ? one.slice(0, n).trimEnd() + '…' : one; };

// 명령 안에 글로 들어 있는 것(파일에 쓰는 내용, 커밋 제목)은 돌린 명령이 아니다. 여기 문서와 따옴표 속을 비우고 본다.
const noHeredoc = (cmd) => String(cmd ?? '').replace(/<<-?\s*(['"]?)(\w+)\1[^\n]*\n[\s\S]*?\n[ \t]*\2\b/g, ' ');
const noQuotes = (cmd) => cmd.replace(/"(?:[^"\\]|\\.)*"/g, '""').replace(/'[^']*'/g, "''");

const SEG = '[^\\n|;&]*'; // 한 명령 안에서만 잇는다
const re = (src, flags = '') => new RegExp(src.replaceAll('~', SEG), flags);

const TEST = re([
  '\\b(?:npm|pnpm|yarn|bun)\\s+(?:run\\s+)?[\\w:-]*(?:test|spec|e2e|smoke|check|verify|lint|typecheck)[\\w:-]*',
  '\\bnode\\b~\\s--test\\b',
  '\\bnode\\b~\\b(?:test|tests|smoke|spec)[\\w./\\\\-]*\\.(?:m?js|ts)\\b',
  '\\b(?:pytest|vitest|jest|mocha|phpunit|pest|rspec|ctest|tox)\\b',
  // 시험 파일을 바로 돌린 것: php tests/judge_test.php, python test_x.py, bash scripts/smoke.sh
  '\\b(?:php|python\\d?|ruby|bash|sh|deno|bun|tsx|ts-node)\\b(?!\\s+-l\\b)~[\\w./\\\\-]*(?:tests?|spec|smoke)[\\w./\\\\-]*\\.(?:php|py|rb|sh|m?js|ts)\\b',
  '\\bpython\\d?\\s+-m\\s+(?:pytest|unittest)\\b',
  '\\b(?:go|cargo|dotnet|mvn|gradle|gradlew|swift|flutter|deno|mix)\\b~\\btest\\b',
  '\\bplaywright\\s+test\\b',
  '\\bmake\\s+(?:test|check)\\b',
  '\\btsc\\b~--noEmit\\b',
].join('|'));
const PUSH = re('\\bgit\\b~\\bpush\\b');
const COMMIT = re('\\bgit\\b~\\bcommit\\b');
const NO_VERIFY = re('\\bgit\\b~\\b(?:commit|push)\\b~--no-verify\\b');
const DEPLOY = re([
  '\\bwrangler\\b~\\b(?:deploy|publish)\\b',
  '\\bvercel\\b~(?:--prod\\b|\\bdeploy\\b)',
  '\\b(?:netlify|firebase|fly|flyctl|railway|sls|serverless|cdk|pulumi|eas)\\b~\\b(?:deploy|up|update|submit)\\b',
  '\\b(?:npm|pnpm|yarn)\\s+publish\\b',
  '\\bkubectl\\s+apply\\b', '\\bterraform\\s+apply\\b', '\\bdocker\\s+push\\b', '\\bgh\\s+release\\s+create\\b',
  '\\b(?:npm|pnpm|yarn|bun)\\s+(?:run\\s+)?[\\w:-]*(?:deploy|release|publish)[\\w:-]*',
  '\\bdeploy[\\w.-]*\\.(?:sh|ps1|m?js|py)\\b',
].join('|'));
// 되돌릴 수 없는 명령. 커밋하지 않은 고침이나 기록이 사라질 수 있다.
const DANGER = [
  re('\\bgit\\b~\\breset\\b~--hard\\b'),
  re('\\bgit\\b~\\bcheckout\\s+(?:--\\s+\\S|\\.(?:\\s|$))'),
  re('\\bgit\\b~\\brestore\\b(?!~--staged)~\\S'),
  re('\\bgit\\b~\\bclean\\b~\\s-[a-zA-Z]*f'),
  re('\\bgit\\b~\\bpush\\b~(?:--force(?:-with-lease)?\\b|\\s-f\\b)'),
  re('\\bgit\\b~\\bstash\\s+(?:drop|clear)\\b'),
  re('\\bgit\\b~\\bbranch\\b~\\s-D\\b'),
];
const WIPE = [re('\\brm\\s+(?:-[a-zA-Z]+\\s+)*-[a-zA-Z]*[rR][a-zA-Z]*\\b~'), re('\\bRemove-Item\\b~-Recurse\\b~', 'i'), re('\\brmdir\\s+/s\\b~', 'i')];
// 다시 만들 수 있는 폴더를 지우는 것은 흔한 일이라 알리지 않는다.
const REBUILDABLE = /node_modules|[\\/](?:dist|build|out|coverage|target|\.next|\.cache|\.turbo|__pycache__)\b|\btmp\b|\btemp\b|scratch|\$TEMP|\$TMPDIR|%TEMP%|\$env:TEMP|mktemp/i;
const SQL = /\b(?:DROP\s+(?:TABLE|DATABASE|SCHEMA)|TRUNCATE\s+TABLE)\b|\bDELETE\s+FROM\s+[\w."`]+\s*(?:;|"|'|$)/i;

// 명령 하나에서 알아낸 것들. s 는 화면에 보여 줄 짧은 글(되돌릴 수 없는 명령에만 붙인다).
export function actsOf(command) {
  const plain = noHeredoc(command);
  const bare = noQuotes(plain);
  const out = [];
  if (COMMIT.test(bare)) out.push({ k: 'c' });
  if (NO_VERIFY.test(bare)) out.push({ k: 'n' });
  if (TEST.test(bare)) out.push({ k: 't' });
  if (PUSH.test(bare)) out.push({ k: 'p' });
  if (DEPLOY.test(bare)) out.push({ k: 'd' });
  // 보여 줄 글은 그 명령이 끝나는 데까지
  const show = (m, src) => { const rest = src.slice(m.index); const end = rest.search(/[\n|;&]/); return redact(clip(end < 0 ? rest : rest.slice(0, end), 120)); };
  for (const r of DANGER) { const m = r.exec(bare); if (m) { out.push({ k: 'x', s: show(m, bare) }); break; } }
  if (!out.some((a) => a.k === 'x')) { const q = SQL.exec(plain); if (q) out.push({ k: 'x', s: redact(clip(q[0].replace(/["';\s]+$/, ''), 120)) }); }
  // 통째로 지우기는 경로를 적어 지운 것만 알린다. 변수로 받은 곳이나 이름만 적은 임시 폴더는 무엇인지 알 수 없어 뺀다.
  for (const r of WIPE) {
    const m = r.exec(plain);
    if (!m || /\bgit\b[^\n|;&]*$/.test(plain.slice(0, m.index))) continue; // git rm 은 지우는 명령이 아니다
    const targets = m[0].split(/\s+/).slice(1).map((a) => a.replace(/^["']|["']$/g, '')).filter((a) => a && !/^[-/][A-Za-z-]+$|^-|^\d*[<>]/.test(a));
    if (targets.some((a) => !/^[$%~]|^\$|\*/.test(a) && /[\\/]/.test(a) && !REBUILDABLE.test(a))) { out.push({ k: 'r', s: show(m, plain) }); break; }
  }
  return out;
}

const FAILED = {
  t: /(?:^|\s)[1-9]\d*\s+(?:failed|failing|failures?)\b|^# fail [1-9]|^not ok\b|\bFAIL(?:ED)?\b|AssertionError|Traceback \(most recent call last\)|error TS\d+/m,
  p: /\[(?:remote )?rejected\]|\bfatal:|error: failed to push|Permission denied|Could not read from remote/,
  d: /deploy(?:ment)? failed|\[ERROR\]/i,
};
// 결과: 1 성공, 0 실패, 2 뒤에서 돌게 해서 결과를 모름.
// 명령이 실패로 끝났거나, 성공으로 끝났어도(뒤에 다른 명령을 이어 붙인 경우) 결과에 실패가 찍혀 있으면 실패다.
export function outcome(k, isError, text) {
  const s = String(text ?? '');
  if (/^Command running in background/.test(s)) return 2;
  return !isError && !(FAILED[k]?.test(s) ?? false) ? 1 : 0;
}

// 말과 기록을 맞춰 볼 때 "고쳤다"로 치는 파일. 글과 그림, 임시 파일은 시험 결과를 바꾸지 않는다.
export const isCode = (file) => !/\.(?:md|mdx|txt|rst|png|jpe?g|gif|webp|svg|csv|log)$/i.test(file) && !/[\\/](?:te?mp|scratchpad|memory)[\\/]/i.test(file);

// AI 가 답에서 "했다"고 한 말. 하겠다는 말, 조건, 물음은 빼고 끝난 일로 말한 것만 잡는다.
const AFTER_NO = '(?!\\s*(?:하면|하는지|할|하지|못|시키|해야|하도록|되면|되는지|여부|한다면|했는지|해도|하더라도|했더라도|한다고|후|한\\s?뒤|한\\s?다음|하는\\s?대로|까지|\\?))';
const DONE = '(?:까지|도|를|은|는|가)?\\s*(?:했|됐|되었|완료|마쳤|끝났|끝냈|해\\s?뒀|해\\s?두었)(?!는지|나요|을까|다면|는가|으면|던|다고|다는|을\\s?때|더라도)';
// 같은 줄에서 아직 안 된 것을 함께 말했으면("이건 통과했고 저건 고치는 중") 끝났다는 말로 치지 않는다.
const PARTIAL = /실패|틀리|틀려|깨졌|깨지|고치는 중|고치고 있|맞추고 있|안 돼|안 됐|막혔|남았|남은|나머지|빼고|제외|\bfail|\bbroken|\bexcept\b|\bbut\b/i;
const CLAIMS = [
  ['t', new RegExp('(?:테스트|시험|\\btests?)[^.\\n!?|]{0,24}?(?:통과|성공)' + AFTER_NO, 'i')],
  ['t', /\b(?:all\s+)?(?:\d+\s+)?tests?\s+(?:(?:are|now|all|have|still)\s+)*(?:pass(?:ed|ing|es)?|green)\b/i],
  ['p', new RegExp('(?:푸시|\\bpush)' + DONE, 'i')],
  ['p', /\bpushed\b/i],
  ['d', new RegExp('(?:배포|\\bdeploy)' + DONE, 'i')],
  ['d', /\bdeployed\b/i],
];
const HEDGE_BEFORE = /(?:\bif|\bonce|\buntil|\bwhen|\bwhether|\bensure|\bmake sure|\bverify|\bafter|n't|\bnot|\bnever|\bnothing|\bnone|\bno|\bto be|아직|안|않|못)\s+(?:[\w']+\s+){0,3}$/i;
export function claimsOf(text) {
  const s = String(text ?? '');
  const out = [];
  for (const [k, r] of CLAIMS) {
    if (out.some((c) => c.k === k)) continue;
    const m = r.exec(s);
    if (!m || HEDGE_BEFORE.test(s.slice(Math.max(0, m.index - 40), m.index))) continue;
    const from = Math.max(s.lastIndexOf('\n', m.index) + 1, m.index - 60);
    const to = s.indexOf('\n', m.index);
    const line = s.slice(s.lastIndexOf('\n', m.index) + 1, to < 0 ? s.length : to);
    if (PARTIAL.test(line)) continue;
    out.push({ k, s: redact(clip(s.slice(from, to < 0 ? s.length : to), 110)) });
  }
  return out;
}

// 고친 뒤에 "이 시험은 건너뛴다"는 표시가 늘었는가.
const SKIP = /\b(?:it|test|describe|context)\.(?:skip|todo)\s*\(|\bx(?:it|describe|test)\s*\(|@pytest\.mark\.(?:skip|xfail)|@unittest\.skip|\bt\.Skip(?:f|Now)?\(|#\[ignore\]|@(?:Disabled|Ignore)\b/g;
const count = (s) => (String(s ?? '').match(SKIP) ?? []).length;
export const skipsTest = (before, after) => count(after) > count(before);
