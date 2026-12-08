// 하루치 기록을 파일 하나로 둔다: ~/.worklog/days/2026-12-08.json
import { existsSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DAYS_DIR, ensureDirs } from './config.mjs';
import { isDay } from './day.mjs';

const fileOf = (day) => join(DAYS_DIR, `${day}.json`);

export function readDay(day) {
  if (!isDay(day) || !existsSync(fileOf(day))) return null;
  try { return JSON.parse(readFileSync(fileOf(day), 'utf8')); } catch { return null; }
}

export function writeDay(rec) {
  ensureDirs();
  const tmp = `${fileOf(rec.day)}.tmp`;
  writeFileSync(tmp, JSON.stringify(rec));
  renameSync(tmp, fileOf(rec.day)); // 쓰다 멈춰도 원래 파일이 깨지지 않게
}

export function listDays(prefix = '') {
  ensureDirs();
  return readdirSync(DAYS_DIR).filter((f) => f.endsWith('.json') && f.startsWith(prefix)).map((f) => f.slice(0, -5)).filter(isDay).sort();
}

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
