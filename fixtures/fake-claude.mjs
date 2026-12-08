// 시험용 가짜 Claude Code. 표준 입력으로 받은 글에서 약속한 첫 줄을 찾아, 앞에 군말을 붙인 정리본을 낸다.
let s = '';
process.stdin.on('data', (d) => { s += d; });
process.stdin.on('end', () => {
  if (process.env.FAKE_CLAUDE_FAIL) { console.log('Failed to authenticate: OAuth session expired and could not be refreshed'); process.exit(1); }
  const head = /첫 줄은 정확히 "([^"]+)"/.exec(s)?.[1] ?? '?';
  console.log(`정리했습니다.\n\n${head}\n1. 받은 글 ${s.includes('--- 기록 시작 ---') ? '있음' : '없음'}\n\n2. 둘째 항목`);
});
