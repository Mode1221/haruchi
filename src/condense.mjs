// 하루치 기록을 AI 가 읽을 만한 크기로 추린다.
// 하루 대화 기록은 수백 MB 지만, 정리에 필요한 것은 "시킨 말, 바뀐 파일, 커밋, 검색어" 정도다.
import { hhmm } from './day.mjs';
import { redact } from './redact.mjs';

const clip = (s, n) => { const one = String(s).replace(/\s+/g, ' ').trim(); return one.length > n ? one.slice(0, n).trimEnd() + '…' : one; };
const tail = (p) => String(p).split(/[\\/]/).slice(-2).join('/');

// 지시가 많은 세션은 처음 몇 개와 마지막 몇 개만 남긴다.
function pick(arr, head, last) {
  if (arr.length <= head + last) return { items: arr, skipped: 0 };
  return { items: [...arr.slice(0, head), ...arr.slice(-last)], skipped: arr.length - head - last, cut: head };
}

export function condense(rec, { maxChars = 14000, head = 4, last = 5, titles = 3 } = {}) {
  const out = [];
  const sessions = rec.sources?.claudeCode?.sessions ?? [];
  const commits = rec.sources?.git?.commits ?? [];
  const searches = rec.sources?.browser?.searches ?? [];
  const pages = rec.sources?.browser?.pages ?? [];

  if (sessions.length) {
    out.push('## AI 세션 (Claude Code)');
    const perSession = Math.max(1200, Math.floor((maxChars * 0.7) / sessions.length));
    for (const s of sessions) {
      const lines = [`- 세션: ${s.title ? `"${clip(s.title, 60)}"` : '(제목 없음)'} · ${s.project && s.project !== '기타' ? `프로젝트 ${s.project}` : s.project ? '프로젝트 표시 없음' : `폴더 ${tail(s.cwd) || '?'}`}${s.host ? ` · 서버 ${s.host}` : ''}${s.branch ? ` · 브랜치 ${s.branch}` : ''} · ${hhmm(s.first)}~${hhmm(s.last)} · 지시 ${s.prompts.length}번`];
      const { items, skipped, cut } = pick(s.prompts, head, last);
      items.forEach((p, i) => {
        if (skipped && i === cut) lines.push(`  (가운데 지시 ${skipped}번 줄임)`);
        lines.push(`  ${hhmm(p.t)} 지시: ${clip(p.text, 220)}`);
      });
      const lastAnswer = [...s.prompts].reverse().find((p) => p.answer)?.answer;
      if (lastAnswer) lines.push(`  마지막 답: ${clip(lastAnswer, 300)}`);
      if (s.files.length) lines.push(`  바꾼 파일 ${s.files.length}개: ${s.files.slice(0, 12).map(tail).join(', ')}${s.files.length > 12 ? ' 외' : ''}`);
      if (s.commits) lines.push(`  세션 안에서 커밋 ${s.commits}번`);
      out.push(clip(lines.join('\n').replace(/\n/g, '\u0001'), perSession).replace(/\u0001/g, '\n'));
    }
  }

  if (commits.length) {
    out.push('', commits.some((c) => c.host) ? '## 이 컴퓨터와 서버에서 만든 커밋' : '## 이 컴퓨터에서 만든 커밋');
    for (const c of commits.slice(0, 40)) out.push(`- ${hhmm(c.t)} [${c.project && c.project !== c.repo ? `${c.project} · ${c.repo}` : c.repo}] ${clip(c.subject, 120)} (파일 ${c.files}개, +${c.added} -${c.removed})`);
    if (commits.length > 40) out.push(`- 외 ${commits.length - 40}건`);
  }

  if (searches.length || pages.length) {
    out.push('', '## 웹');
    const qs = [...new Set(searches.map((s) => s.q))].slice(0, 25);
    if (qs.length) out.push(`- 검색어: ${qs.map((q) => clip(q, 60)).join(' / ')}`);
    const hosts = new Map();
    // 사이트마다 많이 본 화면(제목)부터 몇 개를 붙인다. 세션 없이 웹에서만 한 일은 이것이 유일한 근거다.
    for (const p of pages) { const h = hosts.get(p.host) ?? { n: 0, titles: new Map() }; h.n++; if (p.title) { const k = clip(p.title, 60); h.titles.set(k, (h.titles.get(k) ?? 0) + 1); } hosts.set(p.host, h); }
    const top = [...hosts.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 12);
    for (const [host, h] of top) {
      const seen = [...h.titles.entries()].sort((a, b) => b[1] - a[1]).slice(0, titles).map(([t, n]) => (n > 1 && titles > 3 ? `${t} (${n}번)` : t));
      out.push(`- ${host} ${h.n}번: ${seen.join(' | ')}`);
    }
  }

  if (!out.length) return '';
  let text = out.join('\n');
  if (text.length > maxChars) text = text.slice(0, maxChars) + '\n(길어서 여기까지만)';
  return redact(text); // 나가기 직전에 한 번 더
}
