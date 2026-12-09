// 예시 데이터로 채운 기록 폴더를 만든다. README 화면을 찍거나, 깔기 전에 화면을 둘러볼 때 쓴다.
//   node fixtures/sample-home.mjs <폴더>
//   HARUCHI_HOME=<폴더> node bin/haruchi.mjs serve     (포트 4757, 실제 기록은 건드리지 않는다)
// 지난달 1일부터 어제까지의 평일을 채우고, 오늘은 아직 정리하지 않은 날로 둔다. 내용은 모두 지어낸 것이다.
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const PROJECTS = {
  'shop-console': {
    name: '관리 콘솔',
    tasks: [
      ['회원 목록 화면 정리', '가입일 정렬과 이름 검색 추가', '탈퇴 회원이 목록에 남던 문제 수정', '목록 한 쪽에 50명씩 보이게 조정'],
      ['운영자 권한을 세 단계로 분리', '권한 표를 역할별로 다시 정의', '권한 없는 메뉴를 화면에서 제거', '권한을 바꾼 기록을 로그에 저장', '역할별 접근 시험 추가'],
      ['주문 내역 표 개선', '기간과 상태 필터 추가', '엑셀 내려받기에 배송 메모 열 추가', '환불 주문을 색으로 구분'],
      ['대시보드 첫 화면 구성', '오늘 주문과 매출 카드 배치', '지난 7일 주문 추이 그래프 추가', '숫자를 불러오는 동안 자리 표시 적용'],
      ['상품 등록 양식 개선', '옵션별 재고 입력 칸 추가', '사진 여러 장을 한 번에 올리기 지원', '필수 칸이 비었을 때 안내 문구 통일'],
      ['공지 작성 화면 추가', '공지 예약 게시 기능 추가', '미리 보기 창 연결', '지난 공지 목록에 검색 추가'],
      ['로그인 보안 강화', '다섯 번 틀리면 10분 잠금 적용', '운영자 2단계 인증 설정 화면 추가', '로그인 기록 화면에 접속 지역 표시'],
      ['쿠폰 관리 화면 추가', '쿠폰 발급과 회수 화면 구성', '사용 조건(최소 금액, 기간) 입력 칸 추가', '쿠폰별 사용 건수 집계'],
      ['문의 답변 화면 정리', '답변 대기 건을 맨 위로 정렬', '자주 쓰는 답변 저장 기능 추가', '답변 뒤 알림 메일 발송 연결'],
      ['화면 속도 개선', '주문 목록 조회에 색인 추가', '목록 그림을 작은 크기로 교체', '느린 조회 세 건의 원인 확인'],
      ['배송 상태 일괄 변경 추가', '여러 주문을 한 번에 고르는 체크 칸 추가', '송장 번호 엑셀 올리기 지원', '바꾸기 전 확인 창 추가'],
    ],
    files: ['src/pages/members/List.tsx', 'src/pages/orders/Table.tsx', 'src/lib/roles.ts', 'src/api/admin.ts', 'src/components/Filter.tsx', 'test/roles.test.ts'],
    web: [
      ['github.com', 'Pull requests · acme/shop-console'], ['github.com', 'Issues · acme/shop-console'],
      ['ko.react.dev', 'useMemo – React'], ['ko.react.dev', '목록 렌더링 – React'],
      ['developer.mozilla.org', 'Intl.DateTimeFormat - JavaScript | MDN'], ['tanstack.com', 'Column Filtering Guide | TanStack Table Docs'],
      ['stackoverflow.com', 'reactjs - How to debounce a search input - Stack Overflow'],
    ],
    asks: ['react 표 열 너비 고정', 'tanstack table 서버 정렬', '역할 기반 권한 설계 예시', '엑셀 내려받기 한글 깨짐'],
  },
  landing: {
    name: '랜딩 페이지',
    tasks: [
      ['가격 구역 다시 구성', '요금제 카드 세 개를 표 하나로 교체', '연간 결제 할인 표시 추가', '좁은 화면에서 표가 넘치던 문제 수정'],
      ['첫 화면 문구 교체', '제목을 한 줄로 축소', '버튼 문구를 "무료로 시작"으로 통일', '제품 화면 그림 교체'],
      ['고객 후기 구역 추가', '후기 카드 여섯 개 배치', '회사 로고 줄 추가', '후기 원문 링크 연결'],
      ['자주 묻는 질문 정리', '질문 열두 개를 여덟 개로 정리', '환불 규정 답변 수정', '접고 펴는 동작 추가'],
      ['검색 노출 정비', '쪽마다 제목과 설명 작성', '공유 그림 새로 제작', '사이트맵 자동 생성 연결'],
      ['속도 점검', '첫 화면 그림 용량 축소', '쓰지 않는 글꼴 굵기 제거', '측정 점수를 전후로 기록'],
      ['도입 문의 양식 추가', '회사 규모와 문의 내용 칸 구성', '제출한 내용을 담당자 메일로 전달', '스팸을 막는 확인 절차 추가'],
      ['블로그 목록 쪽 추가', '글 목록과 태그 묶음 구성', '글 본문 서식 통일', 'RSS 주소 추가'],
      ['영어 쪽 추가', '첫 화면과 가격 구역 번역', '언어를 바꾸는 버튼 추가', '주소를 /en 아래로 분리'],
      ['방문 통계 연결', '버튼 누름과 문의 제출 기록 추가', '유입 경로 표시 추가', '쿠키 동의 창 문구 수정'],
    ],
    files: ['src/pages/index.astro', 'src/components/Pricing.astro', 'src/components/Hero.astro', 'src/styles/base.css', 'public/og.png'],
    web: [
      ['github.com', 'acme/landing: 제품 소개 사이트'], ['tailwindcss.com', 'Grid Template Columns - Tailwind CSS'],
      ['docs.astro.build', 'Images | Docs'], ['web.dev', 'Largest Contentful Paint (LCP) | web.dev'],
      ['pagespeed.web.dev', 'PageSpeed Insights'], ['www.figma.com', '랜딩 v3 – Figma'],
    ],
    asks: ['가격 표 반응형 예시', 'astro 그림 최적화', 'og 그림 크기', 'LCP 줄이는 법'],
  },
  'billing-api': {
    name: '결제 API',
    tasks: [
      ['정기 결제 갱신 처리', '갱신일 하루 전 알림 발송 추가', '카드 승인이 실패하면 세 번까지 재시도 적용', '갱신 결과를 주문 기록에 저장'],
      ['환불 처리 흐름 정리', '부분 환불 금액 계산 수정', '환불 사유 필수 입력 적용', '환불 완료 알림 연결'],
      ['영수증 발급 추가', '영수증 PDF 서식 작성', '사업자 정보 입력 칸 추가', '메일로 영수증 재발송 지원'],
      ['웹훅 수신 안정화', '같은 알림이 두 번 와도 한 번만 처리하게 수정', '서명 검증 추가', '실패한 알림 재처리 명령 추가'],
      ['요금제 변경 처리', '올릴 때 남은 기간만큼 차액 계산', '내릴 때는 다음 결제일부터 적용', '변경 내역 조회 주소 추가'],
      ['쿠폰 할인 적용', '결제 금액에 쿠폰 할인 반영', '쿠폰 중복 사용 차단', '할인 금액을 영수증에 표시'],
      ['결제 수단 관리', '카드 추가와 삭제 주소 추가', '기본 카드 지정 지원', '만료가 가까운 카드 알림 추가'],
      ['매출 집계 작업', '하루 매출 집계 작업 추가', '환불 건을 집계에서 제외', '집계 결과 조회 주소 추가'],
      ['시험 보강', '갱신과 환불 시험 열여덟 개 추가', '시험용 결제 응답 정리', '느린 시험 두 개 분리'],
      ['오류 응답 정리', '오류 코드 표 작성', '응답 문구를 한국어로 통일', '한도 초과 응답에 재시도 시각 추가'],
    ],
    files: ['src/routes/subscriptions.ts', 'src/routes/refunds.ts', 'src/jobs/renew.ts', 'src/lib/webhook.ts', 'test/renew.test.ts', 'migrations/0042_refund_reason.sql'],
    web: [
      ['github.com', 'acme/billing-api: 결제와 구독'], ['www.postgresql.org', 'PostgreSQL: Documentation: 17: 11.8. Partial Indexes'],
      ['docs.stripe.com', 'Webhooks | Stripe Documentation'], ['docs.stripe.com', 'Prorations | Stripe Documentation'],
      ['hono.dev', 'Middleware - Hono'], ['stackoverflow.com', 'postgresql - Idempotent insert with ON CONFLICT - Stack Overflow'],
    ],
    asks: ['웹훅 중복 처리 멱등 키', 'postgres 부분 색인', '구독 일할 계산', '카드 승인 실패 재시도 간격'],
  },
  'mobile-app': {
    name: '모바일 앱',
    tasks: [
      ['주문 알림 추가', '새 주문 푸시 알림 연결', '알림을 켜고 끄는 설정 추가', '알림을 누르면 주문 상세가 열리게 연결'],
      ['주문 목록 화면', '당겨서 새로 고침 추가', '상태별 탭 구성', '빈 목록 안내 문구 추가'],
      ['로그인 화면', '자동 로그인 유지 적용', '비밀번호 찾기 연결', '입력 오류 문구 통일'],
      ['출시 준비', '스토어 소개 문구 작성', '화면 사진 다섯 장 준비', '개인정보 처리 안내 연결'],
      ['재고 확인 화면', '바코드로 상품 찾기 추가', '재고 수량 바로 수정 지원', '품절 상품 표시 추가'],
    ],
    files: ['app/(tabs)/orders.tsx', 'app/login.tsx', 'lib/push.ts', 'components/OrderCard.tsx'],
    web: [
      ['github.com', 'acme/mobile-app'], ['docs.expo.dev', 'Push notifications overview - Expo Documentation'],
      ['reactnative.dev', 'FlatList · React Native'], ['developer.apple.com', 'App Store Connect 도움말'],
    ],
    asks: ['expo 푸시 알림 설정', 'react native 당겨서 새로 고침', '앱 심사 화면 사진 크기'],
  },
};

const FOLLOW = ['시험도 같이 돌려 줘', '좁은 화면에서도 확인해 줘', '바꾼 곳을 짧게 정리해 줘', '이름은 기존 규칙에 맞춰 줘', '여기까지 커밋해 줘', '값이 비어 있을 때도 확인해 줘', '오류가 나면 어떤 문구가 뜨는지 보여 줘', '비슷한 코드가 다른 곳에도 있는지 찾아 줘', '전보다 느려지지 않았는지 재 줘', '되돌리기 쉽게 커밋을 나눠 줘', '문서에도 반영해 줘', '방금 바꾼 화면을 열어서 보여 줘'];
const COMMON_WEB = [['mail.google.com', '받은편지함 - Gmail'], ['calendar.google.com', 'Google Calendar - 이번 주'], ['acme.slack.com', '개발 채널 - Slack'], ['www.notion.so', '주간 회의록']];

const pad = (n) => String(n).padStart(2, '0');
const keyOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
// 날짜마다 늘 같은 값이 나오게 한다(다시 만들어도 화면이 바뀌지 않게).
function rng(seed) {
  let a = 0;
  for (const ch of seed) a = (Math.imul(a, 31) + ch.charCodeAt(0)) >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// 일을 하루 단위로 자른다. 줄이 넷이면 이틀에 걸친 일로 보고, 첫날 마지막 줄에 (진행 중)을 붙인다.
function chunksOf(key) {
  const out = [];
  PROJECTS[key].tasks.forEach(([title, ...lines], i) => {
    if (lines.length >= 4 || i % 2 === 1) {
      const cut = Math.ceil(lines.length / 2);
      out.push({ key, title, lines: lines.slice(0, cut), open: true }, { key, title, lines: lines.slice(cut) });
    } else out.push({ key, title, lines });
  });
  return out;
}

function dayRecord(day, chunks, { summarized, worker }) {
  const r = rng(day);
  const int = (lo, hi) => lo + Math.floor(r() * (hi - lo + 1));
  const pick = (list) => list[Math.floor(r() * list.length)];
  const [y, m, d] = day.split('-').map(Number);
  const at = (h, min) => new Date(y, m - 1, d, h, min, int(0, 59)).getTime();
  const sessions = [];
  const commits = [];
  const pages = [];
  const searches = [];
  const dirty = []; // 고쳐 놓고 커밋하지 않은 파일
  const span = 9 * 60 / chunks.length; // 09:30 부터 18:30 까지를 일 수만큼 나눈다
  chunks.forEach((c, i) => {
    const p = PROJECTS[c.key];
    const from = 9 * 60 + 30 + Math.round(span * i);
    const tm = (frac) => { const t = from + Math.round(span * frac) + int(-3, 3); return at(Math.floor(t / 60), t % 60); };
    const prompts = [];
    const follow = FOLLOW.map((text) => [r(), text]).sort((a, b) => a[0] - b[0]).map((x) => x[1]); // 한 세션 안에서는 같은 말을 되풀이하지 않는다
    const rel = p.files.slice(0, int(2, p.files.length));
    const files = rel.map((f) => `C:\\work\\${c.key}\\${f.replaceAll('/', '\\')}`);
    c.refs = [];
    c.lines.forEach((line, k) => {
      const base = k / c.lines.length;
      // 지시 하나: 고친 파일(f), 일한 구간(w), 그 일로 만든 커밋 번호(h)가 딸린다. 진짜 기록과 같은 모양이라 작업 단위로 묶인다.
      const t = tm(base + 0.02);
      const e = t + int(4, 11) * 60e3;
      const f = [...new Set([k % rel.length, (k + 1) % rel.length])].slice(0, int(1, 2));
      const ask = { t, e, w: [[t, e]], f, text: `${line}해 줘`, answer: `${line} 작업을 마쳤어요. 파일 ${f.length}개를 바꿨고 기존 시험은 모두 통과해요.` };
      // 돌린 명령(x)과 끝났다고 한 말(q). 대부분은 말과 기록이 맞고, 몇 개는 사람이 볼 것으로 남는다.
      const ran = e - 70e3;
      const said = '파일 ' + f.length + '개를 바꿨고 기존 시험은 모두 통과해요.';
      if (i === 1 && k === 0) ask.q = [['t', e, said, 0, 0, t + 60e3]]; // 시험을 돌리지 않고 통과했다고 답했다
      else if (i === 0 && k === 1) { ask.x = [['t', 1, t + 90e3]]; ask.q = [['t', e, said, t + 90e3, 1, e - 40e3]]; } // 통과 뒤에 또 고쳤다
      else { ask.x = [['t', 1, ran]]; ask.q = [['t', e, said, ran, 1, ran - 30e3]]; }
      if (i === 2 && k === 0) ask.x = [...(ask.x ?? []), ['x', 1, t + 120e3, 'git checkout -- ' + rel[f[0]]]]; // 고친 것을 되돌렸다
      prompts.push(ask);
      const extra = int(0, 2);
      for (let j = 0; j < extra; j++) { const ft = tm(base + (j + 1) * 0.8 / c.lines.length / (extra + 1)); prompts.push({ t: ft, e: ft + int(40, 150) * 1000, text: follow.pop(), answer: '확인했어요. 문제없이 끝났어요.' }); }
      if (c.open && k === c.lines.length - 1) {
        // 이틀에 걸친 일의 첫날 마지막 줄은 고치기만 하고 커밋하지 않았다.
        for (const x of f) dirty.push(files[x].replaceAll('\\', '/').toLowerCase());
        c.refs.push('u' + Math.floor(t / 1000).toString(36));
        return;
      }
      const hash = Array.from({ length: 8 }, () => '0123456789abcdef'[int(0, 15)]).join('');
      ask.h = [hash];
      c.refs.push(hash.slice(0, 7));
      commits.push({ repo: c.key, repoPath: `C:\\work\\${c.key}`, project: c.key, hash, t: tm(base + 0.85 / c.lines.length), subject: line, files: f.length, added: int(18, 190), removed: int(3, 60), paths: f.map((x) => rel[x]) });
    });
    prompts.sort((a, b) => a.t - b.t);
    sessions.push({ id: `sample-${day}-${i}`, title: c.title, cwd: `C:\\work\\${c.key}`, branch: 'main', entry: i % 2 ? 'cli' : 'claude-desktop', first: prompts[0].t, last: prompts.at(-1).t + int(60, 400) * 1000, prompts, files, commits: c.lines.length, tools: prompts.length * int(4, 9), models: ['claude-opus-5-5'], project: c.key });
    for (let j = int(6, 12); j > 0; j--) { const [host, title] = pick(p.web); pages.push({ t: tm(r()), host, url: `https://${host}/`, title, profile: 'Chrome/Default' }); }
    for (const q of p.asks.slice(0, int(1, 3))) searches.push({ t: tm(r()), q, engine: 'Google' });
  });
  for (let j = int(4, 9); j > 0; j--) { const [host, title] = pick(COMMON_WEB); pages.push({ t: at(int(9, 18), int(0, 59)), host, url: `https://${host}/`, title, profile: 'Chrome/Default' }); }
  const byT = (a, b) => a.t - b.t;
  const start = new Date(y, m - 1, d, 5).getTime();
  const rec = {
    v: 4, day, worker, range: { start, end: start + 24 * 3600e3 }, collectedAt: at(18, 35),
    sources: {
      claudeCode: { available: true, sessions },
      git: { available: true, repos: new Set(chunks.map((c) => c.key)).size, commits: commits.sort(byT), tops: [...new Set(chunks.map((c) => `c:/work/${c.key}`))], dirty: { at: at(18, 35), files: dirty, dirs: [] } },
      browser: { available: true, profiles: [{ id: 'Chrome/Default', name: worker, visits: pages.length }], searches: searches.sort(byT), pages: pages.sort(byT) },
    },
  };
  if (summarized) {
    const head = `${String(y).slice(2)}.${pad(m)}.${pad(d)} 업무 내용 정리`;
    // 정리본은 많이 한 프로젝트부터 적는다(화면의 프로젝트 순서와 같다).
    const weight = (c) => sessions[chunks.indexOf(c)].prompts.length + c.lines.length;
    const body = [...chunks].sort((a, b) => weight(b) - weight(a)).map((c, i) => [`${i + 1}. ${PROJECTS[c.key].name}: ${c.title}`, ...c.lines.map((l, k) => `   - ${l}${c.open && k === c.lines.length - 1 ? ' (진행 중)' : ''} [#${c.refs[k]}]`)].join('\n'));
    rec.summary = { text: `${head}\n${body.join('\n\n')}`, at: at(18, 40), by: 'claude-cli' };
  }
  return rec;
}

export function writeSample(dir, now = new Date()) {
  const home = resolve(dir);
  mkdirSync(join(home, 'days'), { recursive: true });
  const worker = '하루';
  // 실제 기록을 읽지 않도록 모으는 곳을 모두 끄고, 설치한 캘린더와 겹치지 않게 다른 포트를 쓴다.
  writeFileSync(join(home, 'config.json'), JSON.stringify({ worker, guided: true, port: 4757, summarizer: 'claude-cli', sources: { claudeCode: false, git: false, browser: false } }, null, 2));
  const tokenFile = join(home, 'token');
  if (!existsSync(tokenFile)) writeFileSync(tokenFile, randomBytes(32).toString('hex'));
  const queues = Object.fromEntries(Object.keys(PROJECTS).map((k) => [k, chunksOf(k)]));
  const used = Object.fromEntries(Object.keys(PROJECTS).map((k) => [k, 0]));
  const take = (k) => queues[k][used[k]++ % queues[k].length];
  const order = ['shop-console', 'landing', 'billing-api', 'shop-console', 'billing-api', 'landing', 'mobile-app'];
  const today = keyOf(now);
  const days = [];
  let turn = 0;
  for (const d = new Date(now.getFullYear(), now.getMonth() - 1, 1); keyOf(d) <= today; d.setDate(d.getDate() + 1)) {
    if (d.getDay() === 0 || d.getDay() === 6) continue;
    const day = keyOf(d);
    const n = days.length % 3 === 1 ? 3 : 2;
    const keys = [];
    while (keys.length < n) { const k = order[turn++ % order.length]; if (!keys.includes(k)) keys.push(k); }
    const rec = dayRecord(day, keys.map(take), { summarized: day !== today, worker });
    writeFileSync(join(home, 'days', `${day}.json`), JSON.stringify(rec));
    days.push(day);
  }
  return { home, days, token: readFileSync(tokenFile, 'utf8').trim(), port: 4757 };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2];
  if (!dir) { console.error('쓰는 법: node fixtures/sample-home.mjs <폴더>'); process.exit(1); }
  const r = writeSample(dir);
  console.log(`예시 기록 ${r.days.length}일치를 만들었어요: ${r.home}`);
}
