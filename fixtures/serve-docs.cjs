// docs 폴더(소개 페이지)를 이 컴퓨터에서 미리 본다: node fixtures/serve-docs.cjs  →  http://127.0.0.1:4760
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..', 'docs');
const types = { '.html': 'text/html; charset=utf-8', '.png': 'image/png' };

http.createServer((req, res) => {
  const name = decodeURIComponent(new URL(req.url, 'http://x').pathname).split('/').filter(Boolean).join('/') || 'index.html';
  const file = path.join(root, name);
  if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end('not found'); }
  res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
}).listen(4760, '127.0.0.1', () => console.log('docs: http://127.0.0.1:4760'));
