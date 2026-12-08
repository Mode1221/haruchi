// 날짜 계산. 하루는 "그날 dayStartsAt 시"부터 "다음 날 dayStartsAt 시"까지(이 컴퓨터의 시간대).
const pad = (n) => String(n).padStart(2, '0');

export const isDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));

export function dayOf(date, startHour) {
  const d = new Date(date.getTime() - startHour * 3600e3);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function rangeOf(day, startHour) {
  const [y, m, d] = day.split('-').map(Number);
  const start = new Date(y, m - 1, d, startHour, 0, 0, 0);
  const end = new Date(y, m - 1, d + 1, startHour, 0, 0, 0);
  return { start, end };
}

export const today = (startHour) => dayOf(new Date(), startHour);

// '2026-12-02' -> '26.12.02'
export const shortDay = (day) => `${day.slice(2, 4)}.${day.slice(5, 7)}.${day.slice(8, 10)}`;

export const hhmm = (ms) => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
