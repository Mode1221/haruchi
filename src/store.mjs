// 하루치 기록을 파일 하나로 둔다: ~/.worklog/days/2026-12-08.json
import { existsSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CACHE_DIR, DAYS_DIR, ensureDirs } from './config.mjs';
import { isDay } from './day.mjs';

const fileOf = (day) => join(DAYS_DIR, `${day}.json`);
export const cacheOf = (day) => join(CACHE_DIR, `cc-${day}.json`);
// 그날 파일이 바뀌었는지 알아보는 표시(없는 날은 빈 글자).
export const stampOf = (day) => { try { const s = statSync(fileOf(day)); return `${s.mtimeMs}:${s.size}`; } catch { return ''; } };

export function readDay(day) {
  if (!isDay(day) || !existsSync(fileOf(day))) return null;
  try { return JSON.parse(readFileSync(fileOf(day), 'utf8')); } catch { return null; }
}

export function writeDay(rec) {
  ensureDirs();
  const tmp = `${fileOf(rec.day)}.tmp`;
  writeFileSync(tmp, JSON.stringify(rec), { mode: 0o600 });
  renameSync(tmp, fileOf(rec.day)); // 쓰다 멈춰도 원래 파일이 깨지지 않게
}

export function listDays(prefix = '') {
  ensureDirs();
  return readdirSync(DAYS_DIR).filter((f) => f.endsWith('.json') && f.startsWith(prefix)).map((f) => f.slice(0, -5)).filter(isDay).sort();
}

export const countsOf = (rec) => rec?.trimmed?.counts ?? ({
  sessions: rec?.sources?.claudeCode?.sessions?.length ?? 0,
  prompts: (rec?.sources?.claudeCode?.sessions ?? []).reduce((n, s) => n + s.prompts.length, 0),
  commits: rec?.sources?.git?.commits?.length ?? 0,
  searches: rec?.sources?.browser?.searches?.length ?? 0,
  pages: rec?.sources?.browser?.pages?.length ?? 0,
});

export function saveSummary(day, text, by) {
  const rec = readDay(day);
  if (!rec) return null;
  rec.summary = { text: String(text).trim().slice(0, 8000), at: Date.now(), by };
  delete rec.summaryError;
  writeDay(rec);
  return rec;
}

// 정리에 실패한 까닭을 그날 기록에 남겨서 캘린더에서 보이게 한다.
export function saveSummaryError(day, message) {
  const rec = readDay(day);
  if (!rec) return null;
  rec.summaryError = { message: String(message).slice(0, 300), at: Date.now() };
  writeDay(rec);
  return rec;
}

// 그날 기록을 통째로 지운다(정리본 포함).
export function deleteDay(day) {
  if (!isDay(day)) return false;
  const had = existsSync(fileOf(day));
  rmSync(fileOf(day), { force: true });
  rmSync(cacheOf(day), { force: true });
  return had;
}

// 보관 기간이 지난 날: 시킨 말, 커밋, 방문 기록은 지우고 건수와 정리본만 남긴다.
export function trimDay(day) {
  const rec = readDay(day);
  if (!rec || rec.trimmed) return false;
  rec.trimmed = { at: Date.now(), counts: countsOf(rec) };
  rec.sources = {};
  delete rec.summaryError;
  writeDay(rec);
  rmSync(cacheOf(day), { force: true });
  return true;
}

export function trimOlderThan(keepDays, todayStr) {
  if (!keepDays) return 0;
  const cut = new Date(`${todayStr}T00:00:00`);
  cut.setDate(cut.getDate() - keepDays);
  const limit = `${cut.getFullYear()}-${String(cut.getMonth() + 1).padStart(2, '0')}-${String(cut.getDate()).padStart(2, '0')}`;
  let n = 0;
  for (const d of listDays()) if (d < limit && trimDay(d)) n++;
  return n;
}

// 디스크를 얼마나 쓰는지: 날짜 파일과, 모으기를 빠르게 하려고 둔 임시 파일을 합친 크기.
export function usage() {
  ensureDirs();
  const sizeOf = (dir) => readdirSync(dir).reduce((n, f) => { try { return n + statSync(join(dir, f)).size; } catch { return n; } }, 0);
  return { days: listDays().length, bytes: sizeOf(DAYS_DIR) + sizeOf(CACHE_DIR) };
}

// 모으기용 임시 파일은 그날이 지나면 쓸 일이 없어서 지운다.
export function pruneCache(keepFrom) {
  let n = 0;
  for (const f of readdirSync(CACHE_DIR)) {
    const day = /^cc-(\d{4}-\d{2}-\d{2})\.json$/.exec(f)?.[1];
    if (day && day < keepFrom) { rmSync(join(CACHE_DIR, f), { force: true }); n++; }
  }
  return n;
}
