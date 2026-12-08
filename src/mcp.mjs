// AI 세션이 붙는 연결(MCP, 표준 입출력).
// 어느 AI 든 "오늘 작업 정리해 줘"를 받으면 worklog_day 로 기록을 받아 정리하고, worklog_save 로 캘린더에 넣는다.
import { createInterface } from 'node:readline';
import { loadConfig } from './config.mjs';
import { isDay, today } from './day.mjs';
import { collectDay } from './collect/index.mjs';
import { buildPrompt, headerOf } from './summarize.mjs';
import { saveSummary } from './store.mjs';

const TOOLS = [
  {
    name: 'worklog_day',
    description: '사용자가 "오늘 작업 정리해 줘"처럼 하루 업무 정리를 청하면 부른다. 이 컴퓨터에 남은 그날 작업 기록(AI 세션, 커밋, 웹 방문)을 추려서, 정리 규칙과 함께 돌려준다. 돌려받은 규칙대로 정리본을 써서 사용자에게 그대로 보여 주고, 같은 글을 worklog_save 로 저장한다.',
    inputSchema: { type: 'object', properties: { day: { type: 'string', description: '정리할 날짜 YYYY-MM-DD. 비우면 오늘.' } } },
  },
  {
    name: 'worklog_save',
    description: 'worklog_day 로 만든 정리본을 사용자의 업무 캘린더에 저장한다.',
    inputSchema: { type: 'object', properties: { day: { type: 'string', description: '날짜 YYYY-MM-DD' }, text: { type: 'string', description: '정리본 전체' } }, required: ['day', 'text'] },
  },
];

async function call(name, args = {}) {
  const cfg = loadConfig();
  if (name === 'worklog_day') {
    const day = isDay(args.day) ? args.day : today(cfg.dayStartsAt);
    const rec = await collectDay(day, cfg);
    const { material, prompt } = buildPrompt(rec, cfg);
    return material ? prompt : `${headerOf(day)}\n(기록된 작업이 없어요)`;
  }
  if (name === 'worklog_save') {
    if (!isDay(args.day) || typeof args.text !== 'string' || !args.text.trim()) throw new Error('날짜와 정리본이 필요해요.');
    if (!saveSummary(args.day, args.text, 'session')) throw new Error('그날 모은 기록이 없어요. worklog_day 를 먼저 불러 주세요.');
    return `${args.day} 정리본을 캘린더에 저장했어요.`;
  }
  throw new Error(`모르는 도구: ${name}`);
}

export function runMcp() {
  const send = (m) => process.stdout.write(JSON.stringify(m) + '\n');
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', async (line) => {
    line = line.replace(/^﻿/, ''); // 일부 환경이 첫 줄 앞에 붙이는 보이지 않는 글자
    if (!line.trim()) return;
    let m;
    try { m = JSON.parse(line); } catch { return; }
    if (m.id === undefined || m.id === null) return; // 알림에는 답하지 않는다
    const ok = (result) => send({ jsonrpc: '2.0', id: m.id, result });
    try {
      if (m.method === 'initialize') return ok({ protocolVersion: m.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'worklog', version: '0.4.1' } });
      if (m.method === 'ping') return ok({});
      if (m.method === 'tools/list') return ok({ tools: TOOLS });
      if (m.method === 'tools/call') {
        try { return ok({ content: [{ type: 'text', text: await call(m.params?.name, m.params?.arguments) }] }); }
        catch (e) { return ok({ content: [{ type: 'text', text: String(e?.message ?? e) }], isError: true }); }
      }
      send({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'Method not found' } });
    } catch (e) {
      send({ jsonrpc: '2.0', id: m.id, error: { code: -32603, message: String(e?.message ?? e) } });
    }
  });
}
