// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
'use strict';
// 技术指标 + 结构（摆动点 / 支撑阻力 / 趋势）
// candles: [{d,o,h,l,c,v}]

const last = a => a[a.length - 1];

function sma(arr, n, i) {
  i = i === undefined ? arr.length - 1 : i;
  if (i - n + 1 < 0) return null;
  let s = 0;
  for (let k = i - n + 1; k <= i; k++) s += arr[k];
  return s / n;
}
function smaSeries(arr, n) {
  const out = new Array(arr.length).fill(null);
  let s = 0;
  for (let i = 0; i < arr.length; i++) {
    s += arr[i];
    if (i >= n) s -= arr[i - n];
    if (i >= n - 1) out[i] = s / n;
  }
  return out;
}
function emaSeries(arr, n) {
  const out = new Array(arr.length).fill(null);
  const k = 2 / (n + 1);
  let prev = null;
  for (let i = 0; i < arr.length; i++) {
    prev = prev === null ? arr[i] : arr[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}
function stddev(arr, n, i) {
  if (i - n + 1 < 0) return null;
  const m = sma(arr, n, i);
  let s = 0;
  for (let k = i - n + 1; k <= i; k++) s += (arr[k] - m) ** 2;
  return Math.sqrt(s / n);
}

function ma(cs, periods) {
  const closes = cs.map(x => x.c);
  const out = {};
  periods.forEach(p => { out['ma' + p] = smaSeries(closes, p); });
  return out;
}

function macd(cs, fast, slow, sig) {
  fast = fast || 12; slow = slow || 26; sig = sig || 9;
  const closes = cs.map(x => x.c);
  const ef = emaSeries(closes, fast), es = emaSeries(closes, slow);
  const dif = closes.map((_, i) => (ef[i] == null || es[i] == null) ? null : ef[i] - es[i]);
  const valid = dif.map(x => x === null ? 0 : x);
  const dea = emaSeries(valid, sig);
  const hist = dif.map((d, i) => (d === null || dea[i] == null) ? null : (d - dea[i]) * 2);
  return { dif, dea, hist };
}

function rsi(cs, n) {
  n = n || 14;
  const closes = cs.map(x => x.c);
  const out = new Array(closes.length).fill(null);
  let ag = 0, al = 0;
  for (let i = 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    const g = Math.max(d, 0), l = Math.max(-d, 0);
    if (i <= n) {
      ag += g / n; al += l / n;
      if (i === n) out[i] = al === 0 ? 100 : 100 - 100 / (1 + ag / al);
    } else {
      ag = (ag * (n - 1) + g) / n;
      al = (al * (n - 1) + l) / n;
      out[i] = al === 0 ? 100 : 100 - 100 / (1 + ag / al);
    }
  }
  return out;
}

function kdj(cs, n, m1, m2) {
  n = n || 9; m1 = m1 || 3; m2 = m2 || 3;
  const K = new Array(cs.length).fill(null), D = new Array(cs.length).fill(null), J = new Array(cs.length).fill(null);
  let k = 50, d = 50;
  for (let i = 0; i < cs.length; i++) {
    if (i < n - 1) continue;
    let hh = -Infinity, ll = Infinity;
    for (let j = i - n + 1; j <= i; j++) { hh = Math.max(hh, cs[j].h); ll = Math.min(ll, cs[j].l); }
    const rsv = hh === ll ? 50 : (cs[i].c - ll) / (hh - ll) * 100;
    k = (m1 - 1) / m1 * k + 1 / m1 * rsv;
    d = (m2 - 1) / m2 * d + 1 / m2 * k;
    K[i] = k; D[i] = d; J[i] = 3 * k - 2 * d;
  }
  return { k: K, d: D, j: J };
}

function boll(cs, n, k) {
  n = n || 20; k = k || 2;
  const closes = cs.map(x => x.c);
  const mid = smaSeries(closes, n);
  const up = new Array(cs.length).fill(null), dn = new Array(cs.length).fill(null);
  for (let i = n - 1; i < cs.length; i++) {
    const sd = stddev(closes, n, i);
    up[i] = mid[i] + k * sd; dn[i] = mid[i] - k * sd;
  }
  return { mid, up, dn };
}

function obv(cs) {
  const out = new Array(cs.length).fill(0);
  for (let i = 1; i < cs.length; i++) {
    out[i] = out[i - 1] + (cs[i].c > cs[i - 1].c ? cs[i].v : (cs[i].c < cs[i - 1].c ? -cs[i].v : 0));
  }
  return out;
}

function volMa(cs, n) {
  return smaSeries(cs.map(x => x.v), n);
}

// ---------- 摆动点（分形） ----------
function pivots(cs, order) {
  order = order || 3;
  const ph = [], pl = [];
  for (let i = order; i < cs.length - order; i++) {
    let isH = true, isL = true;
    for (let k = i - order; k <= i + order; k++) {
      if (k === i) continue;
      if (cs[k].h >= cs[i].h) isH = false;
      if (cs[k].l <= cs[i].l) isL = false;
      if (!isH && !isL) break;
    }
    if (isH) ph.push({ i, p: cs[i].h, d: cs[i].d });
    if (isL) pl.push({ i, p: cs[i].l, d: cs[i].d });
  }
  return { ph, pl };
}

// ---------- 支撑 / 阻力（摆动点聚类） ----------
function levels(cs, tol) {
  tol = tol || 0.018;
  const { ph, pl } = pivots(cs, 3);
  const cur = last(cs).c;
  const cluster = (list, kind) => {
    const groups = [];
    list.forEach(pt => {
      const g = groups.find(x => Math.abs(x.p - pt.p) / x.p <= tol);
      if (g) { g.pts.push(pt); g.p = g.pts.reduce((a, b) => a + b.p, 0) / g.pts.length; }
      else groups.push({ p: pt.p, pts: [pt], kind });
    });
    return groups.map(g => ({
      price: g.p, kind, touches: g.pts.length,
      lastIdx: Math.max.apply(null, g.pts.map(x => x.i)),
      lastDate: g.pts.sort((a, b) => a.i - b.i).slice(-1)[0].d,
      dist: (g.p - cur) / cur * 100
    }));
  };
  const res = cluster(ph, 'res').filter(x => x.price > cur * 1.002);
  const sup = cluster(pl, 'sup').filter(x => x.price < cur * 0.998);
  const score = x => x.touches * 3 - Math.abs(x.dist) * 0.35 + (x.lastIdx / cs.length) * 3;
  res.sort((a, b) => score(b) - score(a));
  sup.sort((a, b) => score(b) - score(a));
  return { resistance: res.slice(0, 4), support: sup.slice(0, 4) };
}

// ---------- 趋势回归 ----------
function linfit(xs, ys) {
  const n = xs.length;
  if (n < 2) return { slope: 0, intercept: ys[0] || 0, r2: 0 };
  const mx = xs.reduce((a, b) => a + b, 0) / n, my = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0, den = 0, sst = 0;
  for (let i = 0; i < n; i++) { num += (xs[i] - mx) * (ys[i] - my); den += (xs[i] - mx) ** 2; sst += (ys[i] - my) ** 2; }
  const slope = den === 0 ? 0 : num / den;
  let ssr = 0;
  for (let i = 0; i < n; i++) ssr += (ys[i] - (my + slope * (xs[i] - mx))) ** 2;
  return { slope, intercept: my - slope * mx, r2: sst === 0 ? 0 : 1 - ssr / sst };
}

function slopePct(cs, from, to) {
  const n = to - from + 1;
  if (n < 3) return 0;
  const xs = [], ys = [];
  for (let i = from; i <= to; i++) { xs.push(i - from); ys.push(cs[i].c); }
  const f = linfit(xs, ys);
  const mean = ys.reduce((a, b) => a + b, 0) / n;
  return mean === 0 ? 0 : f.slope * n / mean * 100; // 窗口内累计涨跌幅 %
}

// ---------- 道氏理论趋势判断 ----------
function dowTrend(cs) {
  const N = cs.length;
  const { ph, pl } = pivots(cs, 4);
  const cur = last(cs).c;
  const mk = (label, window, phw, plw) => {
    // 用最近 window 根K线内的摆动点判断"高点抬高/低点抬高"
    const hs = phw.filter(x => x.i >= N - window).map(x => x.p);
    const ls = plw.filter(x => x.i >= N - window).map(x => x.p);
    let hh = null, ll = null;
    if (hs.length >= 2) {
      const a = hs[hs.length - 2], b = hs[hs.length - 1];
      hh = b > a * 1.005 ? 'up' : (b < a * 0.995 ? 'down' : 'flat');
    }
    if (ls.length >= 2) {
      const a = ls[ls.length - 2], b = ls[ls.length - 1];
      ll = b > a * 1.005 ? 'up' : (b < a * 0.995 ? 'down' : 'flat');
    }
    // 摆动点不足时用回归斜率兜底
    let verdict = null;
    if (hh === 'up' && ll === 'up') verdict = 'up';
    else if (hh === 'down' && ll === 'down') verdict = 'down';
    else if (hh === 'up' && ll === 'down') verdict = 'up-warn';
    else if (hh === 'down' && ll === 'up') verdict = 'down-warn';
    else {
      const sp = slopePct(cs, Math.max(0, N - window), N - 1);
      verdict = sp > 6 ? 'up' : sp < -6 ? 'down' : 'flat';
    }
    return { label, verdict, highs: hh, lows: ll, window, swingHighs: hs.slice(-3), swingLows: ls.slice(-3) };
  };
  const short = mk('短期（近 20 日）', 20, ph, pl);
  const mid = mk('中期（近 60 日）', 60, ph, pl);
  const long = mk('长期（近 120 日）', Math.min(N, 120), ph, pl);
  return { short, mid, long, cur, swings: { ph: ph.slice(-6), pl: pl.slice(-6) } };
}

module.exports = { sma, smaSeries, emaSeries, ma, macd, rsi, kdj, boll, obv, volMa, pivots, levels, linfit, slopePct, dowTrend, last };
