// 브라우저 방문 기록(Chrome 계열). 이 기기에서 한 방문만 읽는다.
// 계정 동기화로 다른 기기에서 넘어온 방문은 originator_cache_guid 가 채워져 있어서 뺀다.
import { copyFileSync, existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { homedir, platform, tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';

const CHROME_EPOCH_MS = 11644473600000n; // 1601-01-01 ~ 1970-01-01

function roots() {
  const h = homedir();
  if (platform() === 'win32') {
    const l = process.env.LOCALAPPDATA || join(h, 'AppData', 'Local');
    return { Chrome: join(l, 'Google', 'Chrome', 'User Data'), Edge: join(l, 'Microsoft', 'Edge', 'User Data'), Brave: join(l, 'BraveSoftware', 'Brave-Browser', 'User Data') };
  }
  if (platform() === 'darwin') {
    const a = join(h, 'Library', 'Application Support');
    return { Chrome: join(a, 'Google', 'Chrome'), Edge: join(a, 'Microsoft Edge'), Brave: join(a, 'BraveSoftware', 'Brave-Browser') };
  }
  const c = process.env.XDG_CONFIG_HOME || join(h, '.config');
  return { Chrome: join(c, 'google-chrome'), Chromium: join(c, 'chromium'), Edge: join(c, 'microsoft-edge'), Brave: join(c, 'BraveSoftware', 'Brave-Browser') };
}

const SEARCH = [
  [/(^|\.)google\.[a-z.]+$/, '/search', 'q', 'Google'],
  [/(^|\.)search\.naver\.com$/, '/search.naver', 'query', '네이버'],
  [/(^|\.)bing\.com$/, '/search', 'q', 'Bing'],
  [/(^|\.)duckduckgo\.com$/, '/', 'q', 'DuckDuckGo'],
  [/(^|\.)youtube\.com$/, '/results', 'search_query', 'YouTube'],
  [/(^|\.)github\.com$/, '/search', 'q', 'GitHub'],
  [/(^|\.)search\.daum\.net$/, '/search', 'q', '다음'],
];

// 로그인, 본인 확인, 은행, 결제 화면은 처음부터 기록하지 않는다.
const ALWAYS_SKIP = new RegExp('(^|\\.)(' + [
  'accounts\\.google\\.com', 'login\\.microsoftonline\\.com', 'login\\.live\\.com', 'appleid\\.apple\\.com', 'nid\\.naver\\.com', 'accounts\\.kakao\\.com', 'auth0\\.com', 'okta\\.com',
  'kmcert\\.com', 'niceid\\.co\\.kr', 'checkplus\\.co\\.kr', 'mobile-ok\\.com', 'kcp\\.co\\.kr', 'inicis\\.com', 'tosspayments\\.com', 'kakaopay\\.com', 'pay\\.naver\\.com',
  'kbstar\\.com', 'shinhan\\.com', 'wooribank\\.com', 'kebhana\\.com', 'nonghyup\\.com', 'ibk\\.co\\.kr', 'kakaobank\\.com', 'tossbank\\.com', 'kbanknow\\.com', 'hometax\\.go\\.kr',
].join('|') + ')$');
const SKIP_HOST_START = /^(login|signin|auth|sso|cert|secure|pay|bank|ekyc|kyc|accounts?|id|verify|certify)\./;
const SKIP_PATH = /\/(login|signin|sign-in|logout|oauth|authorize|sso|password|2fa|mfa|checkout|payment)(\/|$)/i;
// 사이트 목록에 없어도 제목이 본인 확인, 로그인, 결제 화면이면 뺀다.
const SKIP_TITLE = /(인증서|본인\s?인증|본인\s?확인|간편\s?인증|로그인|비밀번호|결제하기|주문\/결제|Sign in|Log in|Verify your)/i;
// 메일함은 제목 줄에 남의 이름과 주소가 실려서, 들른 횟수만 남기고 제목은 버린다.
const NO_TITLE = /(^|\.)(mail\.google\.com|mail\.naver\.com|mail\.daum\.net|outlook\.live\.com|outlook\.office\.com|mail\.kakao\.com)$/;

export function parseVisit(rawUrl, title) {
  let u;
  try { u = new URL(rawUrl); } catch { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  const host = u.hostname.replace(/^www\./, '');
  if (ALWAYS_SKIP.test(host) || SKIP_HOST_START.test(host) || SKIP_PATH.test(u.pathname) || SKIP_TITLE.test(title || '')) return null;
  for (const [hostRe, path, param, engine] of SEARCH) {
    if (hostRe.test(host) && u.pathname.startsWith(path)) {
      const q = u.searchParams.get(param);
      if (q && q.trim()) return { kind: 'search', engine, q: q.trim().slice(0, 200) };
    }
  }
  // 주소의 ? 뒤는 버린다. 토큰이나 개인 값이 실리는 자리라서.
  // 제목이 없는 페이지는 브라우저가 주소를 제목 자리에 넣는다. 그런 제목에서도 ? 뒤는 버린다.
  const t = (title || '').trim();
  const shown = /^(https?:\/\/)?[\w.-]+(:\d+)?\/\S*$/.test(t) ? t.replace(/[?#].*$/, '') : t;
  return { kind: 'page', host, url: `${u.origin}${u.pathname}`.slice(0, 300), title: NO_TITLE.test(host) ? '' : shown.slice(0, 160) };
}

function readHistory(file, startMs, endMs, DatabaseSync) {
  const tmp = join(tmpdir(), `haruchi-${randomBytes(6).toString('hex')}.db`);
  copyFileSync(file, tmp); // 브라우저가 켜져 있으면 원본이 잠겨 있어서 복사본을 읽는다
  const rows = [];
  try {
    const db = new DatabaseSync(tmp, { readOnly: true });
    const cols = db.prepare('PRAGMA table_info(visits)').all().map((c) => c.name);
    const local = cols.includes('originator_cache_guid') ? "AND (v.originator_cache_guid IS NULL OR v.originator_cache_guid = '')" : '';
    const stmt = db.prepare(`SELECT u.url url, u.title title, v.visit_time t FROM visits v JOIN urls u ON u.id = v.url WHERE v.visit_time >= ? AND v.visit_time < ? ${local} ORDER BY v.visit_time`);
    stmt.setReadBigInts(true);
    const a = (BigInt(startMs) + CHROME_EPOCH_MS) * 1000n;
    const b = (BigInt(endMs) + CHROME_EPOCH_MS) * 1000n;
    for (const r of stmt.all(a, b)) rows.push({ url: r.url, title: r.title, t: Number(BigInt(r.t) / 1000n - CHROME_EPOCH_MS) });
    db.close();
  } finally { rmSync(tmp, { force: true }); }
  return rows;
}

// 브라우저가 프로필마다 적어 둔 이름과 로그인한 계정(크롬은 구글 계정).
function infoOf(root) {
  try { return JSON.parse(readFileSync(join(root, 'Local State'), 'utf8')).profile?.info_cache ?? {}; } catch { return {}; }
}
export const accountOf = (info) => String(info?.user_name ?? '').trim().toLowerCase().slice(0, 120);

// 이 컴퓨터에 있는 브라우저 프로필 목록. 방문 기록은 읽지 않고 이름과 계정만 본다.
export function listProfiles() {
  const out = [];
  for (const [browser, root] of Object.entries(roots())) {
    if (!existsSync(root)) continue;
    const names = infoOf(root);
    let dirs = [];
    try { dirs = readdirSync(root, { withFileTypes: true }); } catch { continue; }
    for (const dir of dirs) {
      if (!dir.isDirectory() || !(dir.name === 'Default' || /^Profile \d+$/.test(dir.name))) continue;
      if (!existsSync(join(root, dir.name, 'History'))) continue;
      out.push({ id: `${browser}/${dir.name}`, browser, name: String(names[dir.name]?.name ?? dir.name).slice(0, 60), account: accountOf(names[dir.name]) });
    }
  }
  return out;
}

// accounts: 읽을 계정(메일 주소), profileIds: 로그인하지 않은 프로필 가운데 읽을 것. 고르지 않은 것은 읽지 않는다.
export async function collectBrowser({ start, end, accounts = [], profileIds = [], excludeDomains = [] }) {
  let DatabaseSync;
  try { ({ DatabaseSync } = await import('node:sqlite')); } catch { return { available: false, reason: 'Node 22.13 이상이 필요해요.', searches: [], pages: [], profiles: [] }; }
  const startMs = start.getTime();
  const endMs = end.getTime();
  const skipHost = (h) => excludeDomains.some((d) => h === d || h.endsWith(`.${d}`));
  const searches = [];
  const pages = [];
  const profiles = [];
  for (const [browser, root] of Object.entries(roots())) {
    if (!existsSync(root)) continue;
    const names = infoOf(root);
    for (const dir of readdirSync(root, { withFileTypes: true })) {
      if (!dir.isDirectory() || !(dir.name === 'Default' || /^Profile \d+$/.test(dir.name))) continue;
      const file = join(root, dir.name, 'History');
      if (!existsSync(file)) continue;
      const id = `${browser}/${dir.name}`;
      const account = accountOf(names[dir.name]);
      if (!(account ? accounts.includes(account) : profileIds.includes(id))) continue;
      let rows = [];
      try { rows = readHistory(file, startMs, endMs, DatabaseSync); } catch { continue; }
      let n = 0;
      for (const r of rows) {
        const v = parseVisit(r.url, r.title);
        if (!v) continue;
        if (v.kind === 'search') { searches.push({ t: r.t, engine: v.engine, q: v.q, profile: id }); n++; }
        else if (!skipHost(v.host)) { pages.push({ t: r.t, host: v.host, url: v.url, title: v.title, profile: id }); n++; }
      }
      profiles.push({ id, name: names[dir.name]?.name ?? dir.name, visits: n });
    }
  }
  searches.sort((a, b) => a.t - b.t);
  pages.sort((a, b) => a.t - b.t);
  return { available: true, profiles, searches, pages };
}
