// 밖으로 나가기 전에 지우는 것: 열쇠 값, 비밀번호, 연락처, 주민등록번호, 카드 번호.
// 저장할 때 한 번, AI 에게 보내기 직전에 한 번 더 돌린다.
const RULES = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '[개인 키]'],
  [/\b(sk-ant-|sk-proj-|sk-|rk_live_|sk_live_|pk_live_|ghp_|gho_|ghs_|github_pat_|glpat-|xox[abprs]-|AIza|AKIA|ASIA|ya29\.|hf_|npm_)[A-Za-z0-9_\-.]{12,}/g, '[열쇠 값]'],
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{6,}/g, '[토큰]'],
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{16,}/g, '$1 [토큰]'],
  [/((?:password|passwd|pwd|secret|token|api[_-]?key|apikey|access[_-]?key|client[_-]?secret|authorization|비밀번호|암호)["']?\s*[:=]\s*["']?)[^\s"',;&]{4,}/gi, '$1[가림]'],
  [/([?&](?:key|token|code|sig|signature|password|secret|access_token|id_token|state)=)[^&\s#"']+/gi, '$1[가림]'],
  // "비번은 abc123!" 처럼 말로 적은 비밀번호. 숫자나 기호가 섞인 낱말만 가린다(그냥 낱말까지 가리면 문장이 망가진다).
  [/((?:비밀번호|비번|암호|패스워드|password|passwd|pw)\s*(?:는|은|가|이|is)?\s+)(?=\S*[\d!@#$%^&*])\S{4,}/gi, '$1[가림]'],
  [/https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9/]+/g, '[웹훅 주소]'],
  [/https:\/\/discord(?:app)?\.com\/api\/webhooks\/[\w/-]+/g, '[웹훅 주소]'],
  // 주소에 끼워 넣은 아이디와 비밀번호 (https://user:pass@host)
  [/(\b[a-z][a-z0-9+.-]*:\/\/)[^\s/:@]+:[^\s/@]+@/gi, '$1[가림]@'],
  [/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+\b/g, '[메일 주소]'],
  [/\b\d{6}[- ]?[1-8]\d{6}\b/g, '[주민등록번호]'],
  [/\b(?:\d{4}[- ]){3}\d{4}\b/g, '[카드 번호]'],
  [/\b01[016789][- .]?\d{3,4}[- .]?\d{4}\b/g, '[전화번호]'],
  [/\b[a-f0-9]{40,}\b/gi, '[긴 값]'],
];

export function redact(text) {
  if (typeof text !== 'string' || !text) return text;
  let s = text;
  for (const [re, to] of RULES) s = s.replace(re, to);
  return s;
}

// 객체 안의 모든 글자 값에 적용한다.
export function redactDeep(v) {
  if (typeof v === 'string') return redact(v);
  if (Array.isArray(v)) return v.map(redactDeep);
  if (v && typeof v === 'object') { const o = {}; for (const [k, x] of Object.entries(v)) o[k] = redactDeep(x); return o; }
  return v;
}
