// 하루치 기록을 AI 가 읽을 만한 크기로 추린다.
// 하루 대화 기록은 수백 MB 지만, 정리에 필요한 것은 "시킨 말, 바뀐 파일, 커밋, 검색어" 정도다.
// 세션과 커밋은 따로 늘어놓지 않고 작업 단위로 묶어서 넘긴다(tasks.mjs).
import { hhmm } from './day.mjs';
import { redact } from './redact.mjs';
import { span, tasksOf } from './tasks.mjs';

const clip = (s, n) => { const one = String(s).replace(/\s+/g, ' ').trim(); return one.length > n ? one.slice(0, n).trimEnd() + '…' : one; };
const tail = (p) => String(p).split(/[\\/]/).slice(-2).join('/');

// 지시가 많은 세션은 처음 몇 개와 마지막 몇 개만 남긴다.
function pick(arr, head, last) {
  if (arr.length <= head + last) return { items: arr, skipped: 0 };
  return { items: [...arr.slice(0, head), ...arr.slice(-last)], skipped: arr.length - head - last, cut: head };
}

const STATUS = { done: '커밋됨', open: '커밋 전', edit: '고침', talk: '대화만' };

export function condense(rec, { maxChars = 14000, head = 4, last = 5, titles = 3 } = {}) {
  const out = [];
  const sessions = new Map((rec.sources?.claudeCode?.sessions ?? []).map((s) => [s.id, s]));
  const searches = rec.sources?.browser?.searches ?? [];
  const pages = rec.sources?.browser?.pages ?? [];
  // 세션과 커밋은 작업 단위로 묶어서 넘긴다. 줄마다 붙은 [#번호]를 AI가 정리본에 옮겨 적으면, 그 줄의 근거를 캘린더에서 열어 볼 수 있다.
  const { tasks, minutes } = tasksOf(rec);
  const work = tasks.filter((t) => t.status !== 'web');
  const web = tasks.filter((t) => t.status === 'web');

  if (work.length) {
    out.push(`## 작업 (기록을 계산으로 묶은 단위${minutes ? `, 하루 ${span(minutes)}` : ''})`);
    const per = Math.max(500, Math.floor((maxChars * 0.75) / work.length));
    for (const t of work) {
      const where = t.project && t.project !== '기타' ? `프로젝트 ${t.project}` : '프로젝트 표시 없음';
      const lines = [`- [#${t.id}] ${where}${t.host ? ` · 서버 ${t.host}` : ''} · ${hhmm(t.start)}~${hhmm(t.end)}${t.minutes ? ` · ${span(t.minutes)}` : ''} · ${STATUS[t.status]}`];
      for (const c of t.commits.slice(0, 6)) lines.push(`  커밋 ${hhmm(c.t)}: ${clip(c.subject, 120)} (파일 ${c.files}개, +${c.added} -${c.removed})`);
      if (t.commits.length > 6) lines.push(`  커밋 외 ${t.commits.length - 6}건`);
      const said = t.sessions.flatMap(({ id, i }) => i.map((k) => sessions.get(id)?.prompts[k]).filter(Boolean)).sort((a, b) => a.t - b.t);
      const { items, skipped, cut } = pick(said, head, last);
      items.forEach((p, i) => {
        if (skipped && i === cut) lines.push(`  (가운데 지시 ${skipped}번 줄임)`);
        lines.push(`  ${hhmm(p.t)} 지시: ${clip(p.text, 220)}`);
      });
      const lastAnswer = [...said].reverse().find((p) => p.answer)?.answer;
      if (lastAnswer) lines.push(`  마지막 답: ${clip(lastAnswer, 300)}`);
      if (t.nfiles) lines.push(`  바꾼 파일 ${t.nfiles}개: ${t.files.slice(0, 12).map(tail).join(', ')}${t.nfiles > 12 ? ' 외' : ''}`);
      if (t.open.length) lines.push(`  아직 커밋하지 않은 파일: ${t.open.slice(0, 6).map(tail).join(', ')}`);
      if (t.searches.length) lines.push(`  그때 찾아본 것: ${t.searches.map((q) => clip(q, 50)).join(' / ')}`);
      out.push(clip(lines.join('\n').replace(/\n/g, '\u0001'), per).replace(/\u0001/g, '\n'));
    }
  }

  if (web.length) {
    out.push('', '## 세션 없이 웹에서만 한 일');
    for (const t of web.slice(0, 12)) out.push(`- [#${t.id}] ${hhmm(t.start)}~${hhmm(t.end)} · ${span(t.minutes)} · ${t.hosts.map((h) => `${h.host} ${h.n}번`).join(', ')}${t.searches.length ? ` · 검색: ${t.searches.map((q) => clip(q, 40)).join(' / ')}` : ''}`);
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
