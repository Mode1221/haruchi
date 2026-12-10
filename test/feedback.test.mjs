import { test } from 'node:test';
import assert from 'node:assert/strict';
import { feedbackText, MAX } from '../src/feedback.mjs';

test('의견에는 쓴 글과 버전, 운영체제만 붙는다', () => {
  assert.equal(feedbackText('  정리본에 다른 일이 섞여요.\r\n연락처: me@example.com  ', '1.2.3', 'win32'), '정리본에 다른 일이 섞여요.\n연락처: me@example.com\n\n---\n하루치 1.2.3 · Windows');
  assert.equal(feedbackText('a', '1.2.3', 'darwin').split('\n').pop(), '하루치 1.2.3 · macOS');
});

test('빈 글은 보내지 않고, 너무 긴 글은 자른다', () => {
  assert.equal(feedbackText('   ', '1.2.3'), '');
  assert.equal(feedbackText(undefined, '1.2.3'), '');
  assert.equal(feedbackText('가'.repeat(MAX + 500), '1.2.3', 'linux').split('\n')[0].length, MAX);
});
