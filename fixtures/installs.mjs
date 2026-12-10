// 릴리스 묶음을 받은 횟수를 본다: 처음 설치(haruchi-install.tgz)와 새 버전 받기(haruchi-update.tgz).
// GitHub 가 세어 공개해 둔 숫자를 읽기만 한다. 사람 수가 아니라 받은 횟수다.
//   node fixtures/installs.mjs [owner/repo]
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const slug = process.argv[2] || (/github(?:\.com)?[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?$/.exec(typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url ?? '') ?? [])[1];
if (!slug) { console.error('저장소를 알 수 없어요. owner/repo 를 적어 주세요.'); process.exit(1); }

const rows = [];
for (let page = 1; page <= 10; page++) {
  const res = await fetch(`https://api.github.com/repos/${slug}/releases?per_page=100&page=${page}`, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'haruchi' } });
  if (!res.ok) { console.error(`읽지 못했어요 (${res.status}).`); process.exit(1); }
  const list = await res.json();
  for (const r of list) {
    const n = (name) => r.assets.find((a) => a.name === name)?.download_count ?? 0;
    rows.push({ tag: r.tag_name, day: (r.published_at ?? '').slice(0, 10), install: n('haruchi-install.tgz'), update: n('haruchi-update.tgz') });
  }
  if (list.length < 100) break;
}
if (!rows.length) { console.log('아직 릴리스가 없어요.'); process.exit(0); }
for (const r of rows) console.log(`${r.tag.padEnd(10)} ${r.day}  처음 설치 ${String(r.install).padStart(4)}  새 버전 받기 ${String(r.update).padStart(4)}`);
const sum = (k) => rows.reduce((a, r) => a + r[k], 0);
console.log(`모두        ${' '.repeat(10)}  처음 설치 ${String(sum('install')).padStart(4)}  새 버전 받기 ${String(sum('update')).padStart(4)}`);
