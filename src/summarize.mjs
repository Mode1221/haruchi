// 추린 기록을 AI 에게 넘겨 일간 정리로 만든다.
import { spawn } from 'node:child_process';
import { ensureDirs, loadConfig, SUMMARIZER_CWD } from './config.mjs';
import { cleanEnv } from './install.mjs';
import { shortDay } from './day.mjs';
import { condense } from './condense.mjs';

export const headerOf = (day) => `${shortDay(day)} 업무 내용 정리`;

export function buildPrompt(rec, cfg = loadConfig()) {
  const material = condense(rec);
  const detail = cfg.detail === 'brief'
    ? '- 설명이 필요한 항목에만 제목 아래 "- " 로 시작하는 줄을 한두 줄 붙인다(무엇을 바꿨는지, 결과가 어땠는지).'
    : '- 항목은 제목 한 줄만 쓴다. 설명 줄은 붙이지 않는다.';
  const rules = [
    `아래는 ${rec.worker}의 ${rec.day} 하루 작업 기록을 추린 것이다. 이 기록만 근거로 업무 내용을 정리하라.`,
    '',
    '형식:',
    `- 첫 줄은 정확히 "${headerOf(rec.day)}".`,
    '- 그 아래에 "1. ", "2. " 로 시작하는 번호 목록을 쓴다. 항목 사이에는 빈 줄을 하나 둔다.',
    '- 항목 제목은 짧은 명사구로 쓴다. 예: "db 구조 변경", "프론트엔드 수정".',
    detail,
    '',
    '규칙:',
    '- 도구별이 아니라 일 단위로 묶는다. 같은 일을 여러 세션과 커밋에 걸쳐 했으면 한 항목이다.',
    '- 세션 제목은 예전에 붙은 이름일 수 있다. 실제로 한 일은 지시, 바꾼 파일, 커밋으로 판단한다.',
    '- 기록에 없는 일은 쓰지 않는다. 끝났는지 알 수 없는 일은 제목 끝에 "(진행 중)"을 붙인다.',
    '- 업무와 관계없어 보이는 웹 방문은 뺀다.',
    '- 머리말, 맺음말, 설명 없이 정리본만 출력한다.',
  ].join('\n');
  return { material, prompt: `${rules}\n\n--- 기록 시작 ---\n${material}\n--- 기록 끝 ---` };
}

// AI 가 앞뒤에 붙인 말이나 코드 울타리를 떼고, 약속한 첫 줄부터 남긴다.
export function tidy(text, day) {
  let s = String(text).replace(/^```[a-z]*\s*$/gm, '').trim();
  const at = s.indexOf(headerOf(day));
  if (at > 0) s = s.slice(at);
  // 첫 줄 바로 아래에 1번이 오게 하고, 항목 사이 빈 줄은 하나로 맞춘다.
  if (s.startsWith(headerOf(day))) s = headerOf(day) + '\n' + s.slice(headerOf(day).length).replace(/^\s+/, '');
  return s.replace(/\n{3,}/g, '\n\n').trim();
}

// 실패한 까닭을 사람이 고칠 수 있는 말로 바꾼다.
function whyFailed(msg) {
  if (/authenticat|not logged in|log ?in|OAuth|401/i.test(msg)) return '터미널용 Claude Code 에 로그인되어 있지 않아요. 터미널에서 claude 를 열고 /login 을 한 번 해 주세요.';
  if (/not recognized|not found|ENOENT|찾을 수 없|내부 또는 외부 명령/i.test(msg)) return '이 컴퓨터에 Claude Code 가 없어요. 설정에서 정리하는 AI 를 "말을 건 AI 세션"으로 바꾸거나 Claude Code 를 깔아 주세요.';
  return `Claude Code 가 정리를 내지 못했어요${msg ? `: ${msg.slice(0, 200)}` : '.'}`;
}

// 이 컴퓨터에 깔린 Claude Code 를 불러서 정리한다. 쓰던 구독 그대로 돈다.
function viaClaudeCli(prompt) {
  ensureDirs();
  return new Promise((resolve, reject) => {
    // 기록은 명령줄이 아니라 표준 입력으로 넘긴다. 정리용 세션은 따로 떨어진 폴더에서 띄워 수집 대상에서 빠지게 한다.
    const bin = process.env.WORKLOG_CLAUDE_BIN || 'claude';
    const child = spawn(`${bin} -p --output-format text`, { cwd: SUMMARIZER_CWD, shell: true, windowsHide: true, env: cleanEnv() });
    let out = '';
    let err = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error('정리가 3분 안에 끝나지 않았어요.')); }, 180000);
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => { clearTimeout(timer); reject(new Error(whyFailed(e.message))); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0 && out.trim()) resolve(out.trim());
      else reject(new Error(whyFailed((err.trim() || out.trim()).replace(/\s+/g, ' '))));
    });
    child.stdin.on('error', () => { /* 바로 죽은 경우. 까닭은 close 에서 알린다 */ });
    child.stdin.end(prompt);
  });
}

export async function summarize(rec, cfg = loadConfig()) {
  const { material, prompt } = buildPrompt(rec, cfg);
  if (!material) return { ok: true, text: `${headerOf(rec.day)}\n(기록된 작업이 없어요)`, by: 'none' };
  if (cfg.summarizer === 'claude-cli') return { ok: true, text: tidy(await viaClaudeCli(prompt), rec.day), by: 'claude-cli' };
  // session: 정리는 "말을 건 그 AI 세션"이 한다. 여기서는 넘길 글만 만든다.
  return { ok: false, needsSession: true, prompt };
}
