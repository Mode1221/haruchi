#!/usr/bin/env node
// haruchi 명령.
//   install                 이 컴퓨터에 설치 (저절로 뜨기, Claude Code 연결, 캘린더 열기)
//   uninstall               설치한 것 되돌리기 (기록은 남김)
//   update                  새 버전 받기
//   open                    캘린더를 브라우저로 열기 (꺼져 있으면 띄움)
//   start | stop | status   캘린더를 뒤에서 띄우기 / 끄기 / 떠 있는지 보기
//   serve                   캘린더를 이 창에서 띄우기 (http://127.0.0.1:4747)
//   collect [날짜]          그날 기록을 모아 저장
//   tasks [날짜]            그날 기록을 작업 단위로 묶어 출력
//   checks [날짜]           그날 작업에서 사람이 볼 것 추리기(AI의 말과 실행 기록 맞춰 보기)
//   accuracy                커밋을 세션에 잇는 계산의 정확도를 모아 둔 날 전체로 재기
//   material [날짜]         AI에게 넘길 추린 기록을 출력
//   summarize [날짜]        설정한 AI로 정리해서 저장하고 출력
//   save [날짜] <파일|->    밖에서 만든 정리본을 캘린더에 저장
//   mcp                     AI 세션이 붙는 연결(MCP) 로 실행
import { readFileSync } from 'node:fs';
import { ensureDirs, loadConfig } from '../src/config.mjs';
import { isDay, today } from '../src/day.mjs';

// node:sqlite 가 아직 "시험 중" 딱지를 달고 있어서 뜨는 경고 한 줄을 가린다.
const emit = process.emit;
process.emit = function (name, data, ...rest) {
  if (name === 'warning' && data?.name === 'ExperimentalWarning') return false;
  return emit.call(this, name, data, ...rest);
};

// 낮은 Node 에서는 브라우저 기록이 말없이 빠지므로(node:sqlite 를 못 쓴다) 처음부터 알리고 멈춘다.
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 13)) {
  console.error(`Node 22.13 이상이 필요해요 (지금은 ${process.version}). https://nodejs.org 에서 LTS를 받아 설치하고, 터미널을 새로 연 뒤 다시 해 주세요.`);
  process.exit(1);
}

const [cmd, ...rest] = process.argv.slice(2);
// 예전 이름으로 설치한 컴퓨터라면 새 폴더를 만들기 전에 기록부터 옮긴다.
const moved = cmd === 'install' ? await (await import('../src/legacy.mjs')).adoptLegacy() : null;
const cfg = loadConfig();
ensureDirs();
const dayArg = () => (isDay(rest[0]) ? rest.shift() : today(cfg.dayStartsAt));
const say = (lines) => console.log([].concat(lines).join('\n'));
const fail = (e) => { console.error(e?.message ?? String(e)); process.exit(1); };

try {
  switch (cmd) {
    case 'install': { const m = await import('../src/install.mjs'); say([moved, ...(await m.install({ here: rest.includes('--here'), open: !rest.includes('--no-open') }))].filter(Boolean)); break; }
    case 'uninstall': { const m = await import('../src/install.mjs'); say(await m.uninstall()); break; }
    case 'update': { const m = await import('../src/install.mjs'); say(await m.update()); break; }
    case 'start': { const m = await import('../src/install.mjs'); const r = await m.start(); say(r.already ? `이미 떠 있어요: ${r.url}` : `캘린더를 띄웠어요: ${r.url}`); break; }
    case 'open': {
      const m = await import('../src/install.mjs');
      await m.start();
      const url = await m.enterUrl();
      if (rest.includes('--print')) say(url); else { m.openBrowser(url); say('브라우저로 열었어요.'); }
      break;
    }
    case 'stop': { const m = await import('../src/install.mjs'); say((await m.stop()) ? '캘린더를 껐어요.' : '떠 있는 캘린더가 없어요.'); break; }
    case 'status': {
      const m = await import('../src/install.mjs');
      const p = await m.ping();
      say(p?.app ? `떠 있어요 (버전 ${p.version}, ${p.dir})` : p?.other ? '그 포트를 다른 프로그램이 쓰고 있어요.' : '꺼져 있어요.');
      break;
    }
    case 'collect': {
      const { collectDay, countsOf } = await import('../src/collect/index.mjs');
      const day = dayArg();
      const rec = await collectDay(day, cfg);
      const c = countsOf(rec);
      say(`${day}: 세션 ${c.sessions}개(지시 ${c.prompts}번), 커밋 ${c.commits}건, 검색 ${c.searches}번, 방문 ${c.pages}번`);
      for (const h of rec.sources?.remote?.hosts ?? []) say(h.ok ? `  서버 ${h.host}: 세션 ${h.sessions}개, 커밋 ${h.commits}건` : `  서버 ${h.host}: ${h.error}`);
      break;
    }
    case 'tasks': {
      // 그날 기록을 작업 단위로 묶어 보여 준다(AI 없이 계산만).
      const { collectDay } = await import('../src/collect/index.mjs');
      const { tasksOf, span } = await import('../src/tasks.mjs');
      const { hhmm } = await import('../src/day.mjs');
      const STATUS = { done: '커밋됨', open: '커밋 전', edit: '고침', talk: '대화', web: '웹' };
      const day = dayArg();
      const w = tasksOf(await collectDay(day, cfg));
      say(`${day}: 작업 ${w.tasks.length}개, 일한 시간 ${span(w.minutes)}${w.open ? `, 커밋 전 ${w.open}개` : ''}`);
      for (const p of w.projects) say(`  ${p.name}: ${span(p.minutes)}, 작업 ${p.tasks}개, 커밋 ${p.commits}건`);
      for (const t of w.tasks) say(`${hhmm(t.start)}~${hhmm(t.end)} ${String(t.minutes).padStart(4)}분  ${STATUS[t.status]}  [${t.project}] ${t.title}`);
      break;
    }
    case 'checks': {
      // 그날 작업에서 사람이 한 번 볼 것을 추린다: AI의 말과 실행 기록이 다른 것, 되돌릴 수 없는 명령, 건너뛴 시험.
      const { collectDay } = await import('../src/collect/index.mjs');
      const { tasksOf } = await import('../src/tasks.mjs');
      const { hhmm } = await import('../src/day.mjs');
      const day = dayArg();
      const w = tasksOf(await collectDay(day, cfg));
      const r = w.review;
      say(`${day}: 확인할 것 ${r.must}개, 참고 ${r.look}개`);
      if (r.claims) say(`AI가 시험 통과, 푸시, 배포를 끝냈다고 한 말 ${r.claims}건 중 ${r.backed}건이 실행 기록과 맞아요.`);
      for (const t of w.tasks) for (const c of t.checks) say(`${hhmm(c.t)}  ${c.sev === 2 ? '확인' : '참고'}  [${t.project}] ${c.text}${c.note ? `  (${c.note})` : ''}`);
      break;
    }
    case 'accuracy': {
      // 모아 둔 모든 날에서, 커밋을 세션에 잇는 계산이 얼마나 맞는지 잰다.
      const { listDays, readDay } = await import('../src/store.mjs');
      const { measure } = await import('../src/tasks.mjs');
      const sum = { days: 0, commits: 0, known: 0, session: 0, turn: 0, missed: 0 };
      for (const d of listDays()) {
        const rec = readDay(d);
        if (!rec?.sources || rec.trimmed) continue;
        const m = measure(rec);
        if (!m.commits) continue;
        sum.days++;
        for (const k of Object.keys(m)) sum[k] += m[k];
      }
      const pct = (n) => (sum.known ? `${Math.round((n / sum.known) * 1000) / 10}%` : '-');
      say(`커밋이 있는 날 ${sum.days}일, 커밋 ${sum.commits}건. 세션 결과에 번호가 찍혀 만든 지시가 확실한 커밋은 ${sum.known}건이에요.`);
      say(`번호를 가리고 고친 파일과 시간만으로 다시 찾았을 때: 같은 세션 ${sum.session}건(${pct(sum.session)}), 같은 지시 ${sum.turn}건(${pct(sum.turn)}), 못 찾음 ${sum.missed}건.`);
      break;
    }
    case 'material': {
      const { collectDay } = await import('../src/collect/index.mjs');
      const { buildPrompt } = await import('../src/summarize.mjs');
      say(buildPrompt(await collectDay(dayArg(), cfg), cfg).prompt);
      break;
    }
    case 'summarize': {
      const { collectDay } = await import('../src/collect/index.mjs');
      const { summarize } = await import('../src/summarize.mjs');
      const { saveSummary } = await import('../src/store.mjs');
      const day = dayArg();
      const r = await summarize(await collectDay(day, cfg), cfg);
      if (r.ok) { saveSummary(day, r.text, r.by); say(r.text); } else say(r.prompt);
      break;
    }
    case 'save': {
      const { saveSummary } = await import('../src/store.mjs');
      const day = dayArg();
      const text = readFileSync(rest[0] === '-' || !rest[0] ? 0 : rest[0], 'utf8');
      if (!saveSummary(day, text, 'session')) fail('그날 모은 기록이 없어요. 먼저 collect 를 돌려 주세요.');
      say(`${day} 정리본을 저장했어요.`);
      break;
    }
    case 'serve': { const { serve } = await import('../src/server.mjs'); serve(cfg); break; }
    case 'mcp': { const { runMcp } = await import('../src/mcp.mjs'); runMcp(); break; }
    default:
      say('쓰는 법: haruchi install | uninstall | update | open | start | stop | status | serve | collect | material | summarize | save | mcp  [날짜 YYYY-MM-DD]');
  }
} catch (e) { fail(e); }
