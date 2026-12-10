import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sourcesOf } from '../src/install.mjs';

const MAIN = 'https://codeload.github.com/me/app/tar.gz/refs/heads/main';

test('설치와 새 버전 받기는 릴리스 묶음을 먼저 받고, 없으면 main 을 받는다', () => {
  assert.deepEqual(sourcesOf('me/app', 'install', {}), ['https://github.com/me/app/releases/latest/download/haruchi-install.tgz', MAIN]);
  assert.deepEqual(sourcesOf('me/app', 'update', {}), ['https://github.com/me/app/releases/latest/download/haruchi-update.tgz', MAIN]);
});

test('자동 검사와 개발 중에는 main 만 받아서 받은 횟수에 섞이지 않는다', () => {
  assert.deepEqual(sourcesOf('me/app', 'install', { CI: 'true' }), [MAIN]);
  assert.deepEqual(sourcesOf('me/app', 'update', { HARUCHI_FROM: 'main' }), [MAIN]);
  // 자동 검사는 검사할 바로 그 커밋을 받는다.
  const sha = 'a'.repeat(40);
  assert.deepEqual(sourcesOf('me/app', 'install', { CI: 'true', HARUCHI_FROM: sha }), [`https://codeload.github.com/me/app/tar.gz/${sha}`, MAIN]);
});
