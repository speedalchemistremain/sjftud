// free signals: https://194-242-56-10.sslip.io/m/gh
'use strict';
/**
 * 零依赖 Node HTTP 服务
 *   GET /              前端页面
 *   GET /api/analyze?q=600519|00700|AAPL&n=250
 *   GET /api/search?q=苹果
 *   GET /api/patterns  形态库索引
 *   GET /api/health
 * 启动：PORT=3000 node server.js
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const url = require('url');
const ds = require('./lib/datasource');
const A = require('./lib/analyze');

const ROOT = __dirname;
const PUBLIC = path.join(ROOT, 'public');
const PATTERNS = A.patterns;
const PORT = process.env.PORT || 3000;

function send(res, code, body, type) {
  res.writeHead(code, {
    'Content-Type': type || 'application/json; charset=utf-8',
    'Cache-Control': 'no-cache',
    'Access-Control-Allow-Origin': '*'
  });
  res.end(body);
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2'
};

const server = http.createServer(async (req, res) => {
  const u = url.parse(req.url, true);
  const p = u.pathname;

  try {
    if (p === '/api/analyze') {
      const q = (u.query.q || '').trim();
      if (!q) return send(res, 400, JSON.stringify({ error: '请输入股票代码或名称' }));
      const r = await ds.resolve(q);
      const data = await A.analyze(r.symbol, parseInt(u.query.n || '250', 10));
      data.name = data.name || r.name || '';
      data.resolved = { symbol: r.symbol, code: r.code, market: r.market };
      return send(res, 200, JSON.stringify(data));
    }
    if (p === '/api/search') {
      const q = (u.query.q || '').trim();
      if (!q) return send(res, 200, JSON.stringify({ list: [] }));
      const list = await ds.search(q);
      return send(res, 200, JSON.stringify({ list: list.slice(0, 10) }));
    }
    if (p === '/api/patterns') {
      return send(res, 200, JSON.stringify(PATTERNS.map(x => ({
        id: x.id, name: x.name, en: x.en, dir: x.dir, cat: x.cat, tag: x.tag
      }))));
    }
    if (p === '/api/health') return send(res, 200, JSON.stringify({ ok: true, patterns: PATTERNS.length }));

    // 静态文件
    let file = p === '/' ? '/index.html' : p;
    if (file.indexOf('..') > -1) return send(res, 403, 'forbidden', 'text/plain');
    if (file === '/patterns.json') {
      return send(res, 200, fs.readFileSync(path.join(ROOT, 'data', 'patterns.json')));
    }
    const fp = path.join(PUBLIC, file);
    if (!fs.existsSync(fp) || fs.statSync(fp).isDirectory()) {
      const fp2 = path.join(ROOT, file);
      if (!fs.existsSync(fp2) || fs.statSync(fp2).isDirectory()) return send(res, 404, 'not found', 'text/plain');
      return send(res, 200, fs.readFileSync(fp2), MIME[path.extname(fp2)] || 'application/octet-stream');
    }
    return send(res, 200, fs.readFileSync(fp), MIME[path.extname(fp)] || 'application/octet-stream');
  } catch (e) {
    return send(res, 200, JSON.stringify({ error: e.message || '服务器内部错误' }));
  }
});

server.listen(PORT, '0.0.0.0', () => console.log('listening on ' + PORT));
