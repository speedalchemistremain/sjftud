'use strict';
// 行情数据源：腾讯财经（A股 / 港股 / 美股）+ 智能搜索解析代码
const https = require('https');
const zlib = require('zlib');
const iconv = null;

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

function fetchBuf(url, timeout) {
  timeout = timeout || 9000;
  return new Promise((resolve, reject) => {
    let req;
    const timer = setTimeout(() => { try { req.destroy(); } catch (e) {} reject(new Error('请求超时')); }, timeout);
    const go = (u, hops) => {
      req = https.get(u, { headers: { 'User-Agent': UA, 'Accept': '*/*', 'Accept-Language': 'zh-CN,zh;q=0.9' } }, res => {
        const sc = res.statusCode || 0;
        if (sc >= 300 && sc < 400 && res.headers.location && hops < 3) {
          res.resume(); clearTimeout(timer);
          return go(new URL(res.headers.location, u).href, hops + 1);
        }
        const chunks = [];
        res.on('data', d => chunks.push(d));
        res.on('end', () => {
          clearTimeout(timer);
          let buf = Buffer.concat(chunks);
          const enc = (res.headers['content-encoding'] || '').toLowerCase();
          try {
            if (enc === 'gzip') buf = zlib.gunzipSync(buf);
            else if (enc === 'deflate') buf = zlib.inflateSync(buf);
            else if (enc === 'br') buf = zlib.brotliDecompressSync(buf);
          } catch (e) { /* 忽略解压失败，按原文处理 */ }
          resolve(buf);
        });
      });
      req.on('error', e => { clearTimeout(timer); reject(e); });
    };
    go(url, 0);
  });
}

async function fetchText(url, encoding) {
  const buf = await fetchBuf(url);
  if (encoding === 'gbk') {
    // 极简 GBK 解码：优先用 TextDecoder('gbk')（Node 全量 ICU 下可用），失败则交给调用方
    try { return new TextDecoder('gbk').decode(buf); }
    catch (e) { return buf.toString('utf8'); }
  }
  return buf.toString('utf8');
}

// ---------- 代码解析 ----------
function guessSymbol(raw) {
  const s = String(raw || '').trim().replace(/\s+/g, '');
  if (!s) return null;
  if (/^(sh|sz|bj)\d{6}$/i.test(s)) return s.toLowerCase();
  if (/^hk\d{5}$/i.test(s)) return 'hk' + s.slice(2).padStart(5, '0');
  if (/^us[a-z][a-z0-9]*\.[a-z]{1,3}$/i.test(s)) return 'us' + s.slice(2).toUpperCase();
  if (/^\d{6}$/.test(s)) {
    const c = s[0];
    if (c === '6' || c === '9') return 'sh' + s;
    if (c === '0' || c === '3' || c === '2') return 'sz' + s;
    if (c === '4' || c === '8') return 'bj' + s;
    return 'sh' + s;
  }
  if (/^\d{5}$/.test(s)) return 'hk' + s;
  return null; // 其余（英文名 / 中文名）走搜索
}

// smartbox 返回 \uXXXX 转义，需解码
function unesc(s) {
  return String(s || '').replace(/\\u([0-9a-fA-F]{4})/g, (m, h) => String.fromCharCode(parseInt(h, 16)));
}

function parseSmartbox(txt) {
  const m = String(txt).match(/v_hint\s*=\s*"([\s\S]*?)"\s*;?\s*$/);
  if (!m) return [];
  const body = m[1];
  return body.split('^').map(seg => {
    const p = seg.split('~');
    if (p.length < 4) return null;
    const market = (p[0] || '').toLowerCase();
    const code = (p[1] || '').trim();
    const name = unesc(p[2] || '');
    if (!market || !code) return null;
    if (market === 'us') return { market: 'us', symbol: 'us' + code.toUpperCase(), code: code.toUpperCase(), name };
    if (market === 'hk') return { market: 'hk', symbol: 'hk' + code.padStart(5, '0'), code, name };
    return { market, symbol: market + code, code, name };
  }).filter(Boolean);
}

async function search(raw) {
  const url = 'https://smartbox.gtimg.cn/s3/?q=' + encodeURIComponent(String(raw).trim()) + '&t=all';
  const txt = await fetchText(url);
  const list = parseSmartbox(txt);
  // A股/港股/美股 优先，且过滤掉指数、基金
  const rank = { sh: 1, sz: 1, bj: 1, hk: 2, us: 3 };
  list.sort((a, b) => (rank[a.market] || 9) - (rank[b.market] || 9));
  return list;
}

async function resolve(raw) {
  const direct = guessSymbol(raw);
  if (direct) {
    const market = direct.slice(0, 2);
    return { symbol: direct, market, name: '', code: direct.slice(2), from: 'direct' };
  }
  const list = await search(raw);
  if (!list.length) throw new Error('没有找到「' + raw + '」这个标的，换个代码或名称试试（如 600519 / 00700 / AAPL / 贵州茅台）');
  const hit = list[0];
  return { symbol: hit.symbol, market: hit.market, name: hit.name, code: hit.code, from: 'search', candidates: list.slice(0, 8) };
}

// ---------- K 线 ----------
// 腾讯有多个域名，WAF 策略不同；ifzq.gtimg.cn 最稳，web.ifzq.gtimg.cn 兜底
const TX_HOSTS = ['ifzq.gtimg.cn', 'web.ifzq.gtimg.cn'];

function klineUrl(host, symbol, n) {
  const market = symbol.slice(0, 2);
  if (market === 'hk') return 'https://' + host + '/appstock/app/hkfqkline/get?_var=kline_dayqfq&param=' + symbol + ',day,,,' + n + ',qfq';
  if (market === 'us') return 'https://' + host + '/appstock/app/usfqkline/get?_var=kline_dayqfq&param=' + symbol + ',day,,,' + n + ',qfq';
  return 'https://' + host + '/appstock/app/fqkline/get?param=' + symbol + ',day,,,' + n + ',qfq';
}

// 腾讯返回 [日期, 开, 收, 高, 低, 量]
function pickRows(obj) {
  if (!obj) return null;
  return obj.qfqday || obj.day || obj.hfqday || null;
}

function parseTx(s, symbol) {
  let t = s.trim();
  const eq = t.indexOf('=');
  if (eq > -1 && eq < 40) t = t.slice(eq + 1).trim();
  if (t[0] !== '{') return null;
  let json;
  try { json = JSON.parse(t); } catch (e) { return null; }
  const data = json.data || {};
  const node = data[symbol] || data[symbol.toLowerCase()] || data[String(symbol).toLowerCase()] || data[Object.keys(data)[0]];
  if (!node) return null;
  const rows = pickRows(node);
  if (!rows || !rows.length) return null;
  const out = [];
  for (const r of rows) {
    if (!Array.isArray(r)) continue;
    const o = parseFloat(r[1]), c = parseFloat(r[2]), h = parseFloat(r[3]), l = parseFloat(r[4]);
    const v = parseFloat(r[5]);
    if (!isFinite(o) || !isFinite(c) || !isFinite(h) || !isFinite(l)) continue;
    out.push({ d: String(r[0]).slice(0, 10), o, c, h, l, v: isFinite(v) ? v : 0 });
  }
  return out.length >= 30 ? out : null;
}

// 新浪兜底（仅 A 股），返回 [day, open, high, low, close, volume]
function sinaSymbol(symbol) {
  const m = symbol.slice(0, 2);
  if (m === 'sh' || m === 'sz' || m === 'bj') return symbol;
  return null;
}

async function klineSina(symbol, n) {
  const s = sinaSymbol(symbol);
  if (!s) return null;
  const url = 'https://money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData?symbol=' +
    s + '&scale=240&ma=no&datalen=' + Math.min(Math.max(n, 60), 500);
  const txt = await fetchText(url);
  if (!txt || txt.indexOf('null') === 0) return null;
  let arr;
  try { arr = JSON.parse(txt); } catch (e) { return null; }
  if (!Array.isArray(arr) || arr.length < 30) return null;
  const out = [];
  for (const r of arr) {
    const o = parseFloat(r.open), h = parseFloat(r.high), l = parseFloat(r.low), c = parseFloat(r.close);
    const v = parseFloat(r.volume);
    if (!isFinite(o) || !isFinite(c) || !isFinite(h) || !isFinite(l)) continue;
    out.push({ d: String(r.day).slice(0, 10), o, c, h, l, v: isFinite(v) ? v : 0 });
  }
  return out.length >= 30 ? out : null;
}

async function kline(symbol, n) {
  n = n || 250;
  const errs = [];
  // 1) 腾讯（多域名轮换）
  for (const host of TX_HOSTS) {
    try {
      const txt = await fetchText(klineUrl(host, symbol, n));
      const rows = parseTx(txt, symbol);
      if (rows) { rows.source = 'tx'; return rows; }
      errs.push(host + ' 无数据');
    } catch (e) { errs.push(host + ': ' + e.message); }
  }
  // 2) 新浪兜底（A 股）
  try {
    const rows = await klineSina(symbol, n);
    if (rows) { rows.source = 'sina'; return rows; }
  } catch (e) { errs.push('sina: ' + e.message); }

  const market = symbol.slice(0, 2);
  if (market === 'hk' || market === 'us') {
    throw new Error('暂时取不到该港/美股的数据（上游行情源波动），请稍后重试；A 股（如 600519、000001）目前稳定可用');
  }
  throw new Error('取不到 ' + symbol + ' 的K线数据，请稍后重试或换个代码');
}

// ---------- 实时快照 ----------
// 新浪兜底取名称（GBK）
async function sinaName(symbol) {
  const txt = await fetchText('https://hq.sinajs.cn/list=' + symbol, 'gbk');
  const m = txt.match(/="([^"]*)"/);
  if (!m) return '';
  return (m[1].split(',')[0] || '').trim();
}

async function quote(symbols) {
  const out = {};
  try {
    const txt = await fetchText('https://qt.gtimg.cn/q=' + symbols.join(','), 'gbk');
    const re = /v_([a-zA-Z0-9._]+)="([^"]*)"/g;
    let m;
    while ((m = re.exec(txt))) {
      const p = m[2].split('~');
      if (p.length < 10) continue;
      out[m[1]] = {
        name: p[1], code: p[2], price: parseFloat(p[3]), prev: parseFloat(p[4]), open: parseFloat(p[5]),
        volume: parseFloat(p[6]) || 0, time: p[30] || '',
        high: parseFloat(p[33]) || 0, low: parseFloat(p[34]) || 0,
        change: parseFloat(p[31]) || 0, pct: parseFloat(p[32]) || 0
      };
    }
  } catch (e) { /* 走兜底 */ }
  for (const s of symbols) {
    if (out[s] && out[s].name) continue;
    try { const n = await sinaName(s); if (n) out[s] = Object.assign({}, out[s], { name: n }); }
    catch (e) { /* 忽略 */ }
  }
  return out;
}

module.exports = { resolve, search, kline, quote, guessSymbol, sinaName };
