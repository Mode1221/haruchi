// "의견 보내기": 사람이 쓴 글을 만든 사람의 구글 설문지에 넣는다.
// 보내기를 눌렀을 때만, 쓴 글과 버전·운영체제만 나간다. 글은 쓴 그대로 보낸다(답 받을 연락처를 적는 사람이 있다).

const FORM = 'https://docs.google.com/forms/d/e/1FAIpQLSdaLslEqlA9ZLJOqcuQtj6EgozrlURC_45Q9XluzN3FZmFeUg';
const ENTRY = 'entry.1056613860';
const OS = { win32: 'Windows', darwin: 'macOS', linux: 'Linux' };
export const MAX = 4000;

export function feedbackText(text, version, platform = process.platform) {
  const body = String(text ?? '').replace(/\r\n/g, '\n').trim().slice(0, MAX);
  return body ? `${body}\n\n---\n하루치 ${version} · ${OS[platform] ?? platform}` : '';
}

export async function sendFeedback(text, version) {
  const body = feedbackText(text, version);
  if (!body) throw new Error('보낼 글이 없어요.');
  let res;
  try {
    res = await fetch(`${FORM}/formResponse`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ [ENTRY]: body }), signal: AbortSignal.timeout(15000) });
  } catch { throw new Error('인터넷에 연결하지 못해서 보내지 못했어요.'); }
  if (!res.ok) throw new Error(`보내지 못했어요 (${res.status}).`);
  return { ok: true };
}
