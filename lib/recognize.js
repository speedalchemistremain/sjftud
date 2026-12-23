'use strict';
// 经典形态自动识别引擎
// 输入 candles: [{d,o,h,l,c,v}]  输出：识别到的形态列表（含置信度、关键位、买卖点建议）
const I = require('./indicators');

// ---------- 基础量 ----------
const body = c => Math.abs(c.c - c.o);
const rng = c => Math.max(c.h - c.l, 1e-9);
const upS = c => c.h - Math.max(c.c, c.o);
const dnS = c => Math.min(c.c, c.o) - c.l;
const isUp = c => c.c > c.o;

function stats(cs) {
  const n = Math.min(cs.length, 60);
  let ab = 0, ar = 0;
  for (let i = cs.length - n; i < cs.length; i++) { ab += body(cs[i]); ar += rng(cs[i]); }
  return { avgBody: ab / n || 1e-9, avgRng: ar / n || 1e-9 };
}

// 归一化"影线倍数"的分母：实体太小时用平均实体兜底
function denom(c, st) { return Math.max(body(c), st.avgBody * 0.35, 1e-9); }

function isDoji(c, st) { return body(c) <= Math.max(rng(c) * 0.1, st.avgBody * 0.28); }

// 前序趋势：线性回归斜率 -> n 日累计涨跌幅%
function trendBefore(cs, i, n) {
  n = n || 6;
  if (i - n < 0) return 'flat';
  const xs = [], ys = [];
  for (let k = i - n; k <= i; k++) { xs.push(k); ys.push(cs[k].c); }
  const f = I.linfit(xs, ys);
  const m = ys.reduce((a, b) => a + b, 0) / ys.length;
  const pct = m ? f.slope * n / m * 100 : 0;
  return pct > 3 ? 'up' : pct < -3 ? 'down' : 'flat';
}

// ==================================================================
// 一、蜡烛图序列（single / two / multi）
// ==================================================================
function evalCandle(cs, st, rule, i) {
  const N = cs.length;
  const at = i < 0 ? N + i : i;
  const c = cs[at];
  if (!c) return false;
  const p = cs[at - 1];
  const r = rule;
  const tb = r.trend_before ? trendBefore(cs, at - 1, 6) : null;
  if (r.trend_before && tb !== r.trend_before) return false;

  const chk = (cond) => cond;

  switch (r.type) {
    case 'single': {
      if (r.up === true && !isUp(c)) return false;
      if (r.up === false && isUp(c)) return false;
      if (r.body_big && body(c) < st.avgBody * 1.5) return false;
      if (r.body_small && body(c) > st.avgBody * 0.65) return false;
      if (r.doji && !isDoji(c, st)) return false;
      if (r.upper_shadow !== undefined && upS(c) / denom(c, st) < r.upper_shadow) return false;
      if (r.lower_shadow !== undefined && dnS(c) / denom(c, st) < r.lower_shadow) return false;
      // 四价合一：不仅影线要几乎为零，全天振幅也必须远小于均幅
      if (r.upper_shadow !== undefined && r.upper_shadow <= 0.05 &&
          r.lower_shadow !== undefined && r.lower_shadow <= 0.05 &&
          rng(c) > st.avgRng * 0.25) return false;
      return true;
    }
    case 'two': {
      if (!p) return false;
      if (r.prev_up === true && !isUp(p)) return false;
      if (r.prev_up === false && isUp(p)) return false;
      if (r.cur_up === true && !isUp(c)) return false;
      if (r.cur_up === false && isUp(c)) return false;
      if (r.engulf === true) {
        if (!(Math.max(c.c, c.o) >= Math.max(p.c, p.o) && Math.min(c.c, c.o) <= Math.min(p.c, p.o))) return false;
      }
      if (r.harami === true) {
        if (!(Math.max(c.c, c.o) <= Math.max(p.c, p.o) && Math.min(c.c, c.o) >= Math.min(p.c, p.o))) return false;
      }
      if (r.doji === true && !isDoji(c, st)) return false;
      if (r.pierce !== undefined && r.gap === true) {
        const mid = (p.o + p.c) / 2;
        if (r.prev_up) { // 乌云盖顶：高开 + 收在实体一半以下
          if (!(c.o > p.h)) return false;
          if (!(c.c < mid && c.c > p.o)) return false;
        } else {        // 刺透：低开 + 收在实体一半以上
          if (!(c.o < p.l)) return false;
          if (!(c.c > mid && c.c < p.o)) return false;
        }
      }
      if (r.counter === true) {
        if (Math.abs(c.c - p.c) / p.c > 0.004) return false;
      }
      if (r.thrust === true) {
        if (!(c.o < p.c)) return false;
        const mid = (p.o + p.c) / 2;
        if (!(c.c > p.c && c.c <= mid)) return false;
      }
      if (r.tweezer) {
        if (Math.abs(c.l - p.l) / p.l > 0.004 && Math.abs(c.h - p.h) / p.h > 0.004) return false;
        if (r.tweezer === 'bottom' && Math.abs(c.l - p.l) / p.l > 0.004) return false;
        if (r.tweezer === 'top' && Math.abs(c.h - p.h) / p.h > 0.004) return false;
      }
      return true;
    }
    case 'multi': {
      const n = r.n || 3;
      const seg = [];
      for (let k = at - n + 1; k <= at; k++) { if (!cs[k]) return false; seg.push(cs[k]); }
      if (r.all_up === true && !seg.every(isUp)) return false;
      if (r.all_up === false && !seg.every(x => !isUp(x))) return false;
      if (r.weakening) { // 推进：实体逐级缩小 / 上影变长
        if (!(body(seg[1]) < body(seg[0]) && body(seg[2]) < body(seg[1]))) return false;
      }
      if (r.doji_last && !isDoji(seg[seg.length - 1], st)) return false;
      if (r.star === 'morning_doji') {
        if (!(isDoji(seg[1], st) && !isUp(seg[0]) && isUp(seg[2]))) return false;
        if (!(seg[2].c > (seg[0].o + seg[0].c) / 2)) return false;
      }
      if (r.star === 'evening_doji') {
        if (!(isDoji(seg[1], st) && isUp(seg[0]) && !isUp(seg[2]))) return false;
        if (!(seg[2].c < (seg[0].o + seg[0].c) / 2)) return false;
      }
      if (r.gap_two_crows) {
        if (!(isUp(seg[0]) && !isUp(seg[1]) && !isUp(seg[2]))) return false;
        if (!(seg[1].o > seg[0].h)) return false;                 // 向上跳空
        if (!(seg[2].c > seg[0].c && seg[2].c < seg[1].c)) return false;
      }
      if (r.unique_three_river) {
        if (!(isUp(seg[0]) === false && seg[1].l < seg[0].l)) return false;
        if (!(dnS(seg[1]) / denom(seg[1], st) > 1.5)) return false;   // 长下影
        if (!(body(seg[2]) < st.avgBody * 0.8 && seg[2].h < seg[1].h)) return false;
      }
      if (r.three_line_strike) {
        const dir = isUp(seg[0]);
        if (!(isUp(seg[1]) === dir && isUp(seg[2]) === dir)) return false;
        if (!(isUp(seg[3]) !== dir)) return false;
        if (!(Math.max(seg[3].c, seg[3].o) >= Math.max(seg[0].c, seg[0].o) &&
              Math.min(seg[3].c, seg[3].o) <= Math.min(seg[0].c, seg[0].o))) return false;
      }
      if (r.side_by_side) {
        if (Math.abs(seg[1].o - seg[2].o) / seg[1].o > 0.006) return false;
        if (seg[0] && isUp(seg[0])) { if (!(seg[1].o > seg[0].h)) return false; }
      }
      if (r.stairway) {
        for (let k = 1; k < seg.length; k++) {
          if (!(seg[k].o < seg[k - 1].o && seg[k].o > seg[k - 1].c)) return false; // 开在前实体内
          if (!(seg[k].c < seg[k - 1].c)) return false;                            // 收创新低
        }
      }
      return true;
    }
  }
  return false;
}

// ==================================================================
// 二、缺口 / 岛形
// ==================================================================
function findGaps(cs) {
  const gaps = [];
  for (let i = 1; i < cs.length; i++) {
    if (cs[i].l > cs[i - 1].h) gaps.push({ i, dir: 'up', from: cs[i - 1].h, to: cs[i].l, w: cs[i].l - cs[i - 1].h });
    else if (cs[i].h < cs[i - 1].l) gaps.push({ i, dir: 'down', from: cs[i].h, to: cs[i - 1].l, w: cs[i - 1].l - cs[i].h });
  }
  return gaps;
}
function gapFilled(cs, g, within) {
  const end = Math.min(cs.length - 1, g.i + within);
  if (g.dir === 'up') { for (let k = g.i + 1; k <= end; k++) if (cs[k].l <= g.from) return k; }
  else { for (let k = g.i + 1; k <= end; k++) if (cs[k].h >= g.to) return k; }
  return -1;
}

function evalGap(cs, st, rule) {
  const N = cs.length;
  const gaps = findGaps(cs).filter(g => g.i >= N - 90);
  const out = [];
  for (const g of gaps) {
    const wPct = g.w / ((g.from + g.to) / 2) * 100;
    if (wPct < 0.35) continue;                       // 缺口太小，不算
    if ((rule.up ? 'up' : 'down') !== g.dir) continue;
    const filledAt = gapFilled(cs, g, 8);
    const filled = filledAt > 0;
    const pre = I.slopePct(cs, Math.max(0, g.i - 25), g.i - 1);
    const runPct = I.slopePct(cs, Math.max(0, g.i - 60), g.i - 1);
    const vRatio = (cs[g.i].v || 1) / (I.sma(cs.map(x => x.v), 20, g.i - 1) || 1);
    let ok = false, conf = 0, note = '';
    const at = Math.min(N - 1, g.i + Math.max(1, Math.round(6)));
    if (rule.kind === 'breakaway') {
      // 突破缺口：此前横盘（|25日斜率|小）+ 放量 + 不回补
      ok = Math.abs(pre) < 8 && vRatio > 1.3 && !filled;
      conf = ok ? 62 + Math.min(20, wPct * 6) + Math.min(12, (vRatio - 1) * 12) : 0;
      note = `第 ${g.i + 1} 根K线跳空${g.dir === 'up' ? '高开' : '低开'} ${g.w.toFixed(2)}（${wPct.toFixed(2)}%），此前 25 日${Math.abs(pre) < 8 ? '横盘整理' : '趋势已成立'}，量能 ${vRatio.toFixed(1)} 倍，${filled ? '已被回补' : '至今未回补'}`;
    } else if (rule.kind === 'runaway') {
      ok = runPct > 12 && !filled && g.i > cs.length * 0.35;
      conf = ok ? 60 + Math.min(22, runPct * 0.5) : 0;
      note = `第 ${g.i + 1} 根K线在上涨途中（此前 60 日已涨 ${runPct.toFixed(1)}%）跳空向上 ${g.w.toFixed(2)}，${filled ? '已被回补' : '未回补'} → 可测量：从起涨点到缺口的距离向上投射`;
    } else if (rule.kind === 'exhaustion') {
      ok = runPct > 18 && filled;
      conf = ok ? 58 + Math.min(24, runPct * 0.5) : 0;
      note = `第 ${g.i + 1} 根K线在涨势末端（此前 60 日涨 ${runPct.toFixed(1)}%）跳空 ${g.w.toFixed(2)}，${filled ? `仅 ${filledAt - g.i} 根K线后即被回补 → 衰竭` : '尚未回补，暂不成立'}`;
    } else if (rule.kind === 'common') {
      ok = Math.abs(pre) < 10 && filled;
      conf = ok ? 55 + Math.min(15, wPct * 4) : 0;
      note = `第 ${g.i + 1} 根K线在盘整区内跳空 ${g.w.toFixed(2)}，${filled ? `${filledAt - g.i} 根K线内被回补 → 普通缺口，无方向意义` : '尚未回补，暂不成立'}`;
    }
    if (ok) out.push({ at: Math.min(N - 1, at), conf: Math.round(conf), note, gap: g });
  }
  return out.sort((a, b) => b.conf - a.conf)[0] || null;
}

function evalIsland(cs, rule) {
  const N = cs.length;
  const gaps = findGaps(cs).filter(g => g.i >= N - 80);
  for (let a = 0; a < gaps.length; a++) {
    for (let b = a + 1; b < gaps.length; b++) {
      const g1 = gaps[a], g2 = gaps[b];
      if (g1.dir === g2.dir) continue;
      if (g2.i - g1.i < 2 || g2.i - g1.i > 15) continue;
      // 反向缺口必须"覆盖"前一个缺口的价格区间
      const cover = g1.dir === 'up' ? (g2.to <= g1.from) : (g2.to >= g1.from);
      if (!cover) continue;
      if (rule.top && g1.dir !== 'up') continue;
      if (!rule.top && g1.dir !== 'down') continue;
      return {
        at: g2.i, conf: 78,
        note: `第 ${g1.i + 1} 根跳空${g1.dir === 'up' ? '高开' : '低开'}，第 ${g2.i + 1} 根反向跳空，把中间 ${g2.i - g1.i} 根K线孤立成「孤岛」 → ${rule.top ? '顶部' : '底部'}反转`,
        island: { g1, g2 }
      };
    }
  }
  return null;
}

// ==================================================================
// 三、几何形态（摆动点 + 趋势线拟合）
// ==================================================================
function poly2(xs, ys) {
  const n = xs.length;
  let s = [0, 0, 0, 0, 0], t = [0, 0, 0], mx = 0, my = 0;
  for (let i = 0; i < n; i++) { mx += xs[i] / n; my += ys[i] / n; }
  for (let i = 0; i < n; i++) {
    const x = xs[i] - mx, y = ys[i] - my;
    s[0] += 1; s[1] += x; s[2] += x * x; s[3] += x * x * x; s[4] += x * x * x * x;
    t[0] += y; t[1] += x * y; t[2] += x * x * y;
  }
  // 解 [s0 s1 s2; s1 s2 s3; s2 s3 s4] * [c,b,a] = [t0,t1,t2]
  const M = [[s[0], s[1], s[2]], [s[1], s[2], s[3]], [s[2], s[3], s[4]]];
  const V = [t[0], t[1], t[2]];
  for (let i = 0; i < 3; i++) {
    let piv = i;
    for (let k = i + 1; k < 3; k++) if (Math.abs(M[k][i]) > Math.abs(M[piv][i])) piv = k;
    if (Math.abs(M[piv][i]) < 1e-12) return { a: 0, b: 0, c: my, r2: 0 };
    [M[i], M[piv]] = [M[piv], M[i]]; [V[i], V[piv]] = [V[piv], V[i]];
    for (let k = i + 1; k < 3; k++) {
      const f = M[k][i] / M[i][i];
      for (let j = i; j < 3; j++) M[k][j] -= f * M[i][j];
      V[k] -= f * V[i];
    }
  }
  const sol = [0, 0, 0];
  for (let i = 2; i >= 0; i--) {
    let v = V[i];
    for (let j = i + 1; j < 3; j++) v -= M[i][j] * sol[j];
    sol[i] = M[i][i] ? v / M[i][i] : 0;
  }
  // y = c + b*(x-mx) + a*(x-mx)^2
  let ssr = 0, sst = 0;
  for (let i = 0; i < n; i++) {
    const x = xs[i] - mx;
    const yp = sol[0] + sol[1] * x + sol[2] * x * x;
    ssr += (ys[i] - yp) ** 2; sst += (ys[i] - my) ** 2;
  }
  return { a: sol[2], b: sol[1], c: sol[0], r2: sst ? 1 - ssr / sst : 0, mx, my };
}

function fitPts(pts) {
  if (pts.length < 2) return null;
  return I.linfit(pts.map(x => x.i), pts.map(x => x.p));
}

// 形态形成之前的走势（用于判断"这个形态在顶部还是底部"）
function preTrend(cs, startI, look) {
  look = look || 25;
  const s = Math.max(0, startI - look);
  if (startI - s < 8) return 0;
  return I.slopePct(cs, s, startI);
}

function geometryCtx(cs) {
  const N = cs.length;
  const { ph, pl } = I.pivots(cs, 3);
  const H = ph.filter(x => x.i >= N - 160), L = pl.filter(x => x.i >= N - 160);
  return { N, H, L, cs };
}

// 近端摆动点（用于形态）
function recentPts(list, k) { return list.slice(-k); }

function pctDiff(a, b) { return Math.abs(a - b) / ((a + b) / 2); }

function evalGeo(cs, st, rule) {
  const ctx = geometryCtx(cs);
  const { N, H, L } = ctx;
  const cur = cs[N - 1].c;
  const t = rule.type;

  // ---- 头部 / 双 / 三 ----
  if (t === 'double' || t === 'triple' || t === 'hs') {
    const need = t === 'double' ? 2 : 3;
    const hs = H.slice(-need - 1), ls = L.slice(-need);
    if (hs.length < need) return null;
    const use = hs.slice(-need);
    // 相邻两个高点之间必须有像样的回调
    let valleyOk = true;
    for (let k = 1; k < use.length; k++) {
      const between = ls.filter(x => x.i > use[k - 1].i && x.i < use[k].i);
      if (!between.length) { valleyOk = false; break; }
      const drop = (use[k - 1].p - Math.min.apply(null, between.map(x => x.p))) / use[k - 1].p;
      if (drop < 0.035) valleyOk = false;
    }
    if (!valleyOk) return null;
    const tol = rule.tolerance || 0.045;
    let conf = 0, note = '', neck = null, at = use[use.length - 1].i;

    if (t === 'hs') {
      if (use.length < 3) return null;
      const [s1, hd, s2] = use;
      const headUp = rule.top ? (hd.p > s1.p * 1.02 && hd.p > s2.p * 1.02)
                              : (hd.p < s1.p * 0.98 && hd.p < s2.p * 0.98);
      const shSym = pctDiff(s1.p, s2.p) <= 0.06;
      if (!headUp || !shSym) return null;
      const t1 = L.filter(x => x.i > s1.i && x.i < hd.i).sort((a, b) => a.p - b.p)[0];
      const t2 = L.filter(x => x.i > hd.i && x.i < s2.i).sort((a, b) => a.p - b.p)[0];
      const t1b = L.filter(x => x.i > s1.i && x.i < hd.i).sort((a, b) => b.p - a.p)[0];
      const t2b = L.filter(x => x.i > hd.i && x.i < s2.i).sort((a, b) => b.p - a.p)[0];
      const a = rule.top ? t1 : t1b, b = rule.top ? t2 : t2b;
      if (!a || !b) return null;
      const f = I.linfit([a.i, b.i], [a.p, b.p]);
      neck = { f, a, b, price: f.slope * (N - 1) + f.intercept };
      const broken = rule.top ? cur < neck.price : cur > neck.price;
      conf = 52 + (1 - pctDiff(s1.p, s2.p) / 0.06) * 12 + (broken ? 22 : 0) + (Math.abs(neck.price - cur) / cur < 0.25 ? 8 : 0);
      note = `${rule.top ? '头肩顶' : '头肩底'}：左肩 ${s1.p.toFixed(2)}、头 ${hd.p.toFixed(2)}、右肩 ${s2.p.toFixed(2)}，颈线 ${neck.price.toFixed(2)}，现价 ${cur.toFixed(2)} ${broken ? '已跌破颈线，形态确立' : '仍在颈线之上，等待确认'}`;
    } else {
      let levelOk = true;
      for (let k = 1; k < use.length; k++) if (pctDiff(use[k].p, use[0].p) > tol) levelOk = false;
      if (!levelOk) return null;
      const between = ls.filter(x => x.i > use[0].i && x.i < use[use.length - 1].i);
      if (!between.length) return null;
      const neckP = rule.top ? Math.min.apply(null, between.map(x => x.p))
                             : Math.max.apply(null, between.map(x => x.p));
      neck = { price: neckP };
      const broken = rule.top ? cur < neckP : cur > neckP;
      conf = 50 + (1 - pctDiff(use[use.length - 1].p, use[0].p) / tol) * 14 + (broken ? 24 : 0) + (t === 'triple' ? 6 : 0);
      note = `${t === 'triple' ? '三重' : '双'}${rule.top ? '顶' : '底'}：${use.map(x => x.p.toFixed(2)).join(' / ')}，${rule.top ? '颈线' : '颈线'} ${neckP.toFixed(2)}，现价 ${cur.toFixed(2)} ${broken ? (rule.top ? '已跌破 → 形态确立' : '已突破 → 形态确立') : '尚未确认'}`;
    }
    if (conf < 45) return null;
    return { at, conf: Math.round(Math.min(conf, 92)), note, neck, use };
  }

  // ---- 三角 / 楔形 / 喇叭 / 通道 / 矩形 ----
  if (['triangle', 'wedge', 'broadening', 'channel', 'rectangle', 'diamond'].indexOf(t) > -1) {
    const k = t === 'diamond' ? 3 : 3;
    const hs = recentPts(H, 4), ls = recentPts(L, 4);
    if (hs.length < 3 || ls.length < 3) return null;
    const fH = fitPts(hs), fL = fitPts(ls);
    if (!fH || !fL) return null;
    const pxs = (hs[0].p + ls[0].p) / 2;
    const sH = fH.slope / pxs * 100;   // 每天 %（相对价格）
    const sL = fL.slope / pxs * 100;
    const flat = x => Math.abs(x) < 0.035;
    let ok = false, conf = 0, note = '', kind = '';

    if (t === 'triangle') {
      if (rule.kind === 'asc') { ok = flat(sH) && sL > 0.04; }
      else if (rule.kind === 'desc') { ok = flat(sL) && sH < -0.04; }
      else { ok = sH < -0.04 && sL > 0.04; }
      if (!ok) return null;
      kind = { asc: '上升三角（平顶 + 抬高的底）', desc: '下降三角（平底 + 降低的顶）', sym: '对称三角（双向收敛）' }[rule.kind];
      conf = 55 + Math.min(20, (Math.abs(sH) + Math.abs(sL)) * 90) + (fH.r2 > 0.6 && fL.r2 > 0.6 ? 12 : 0);
      note = `${kind}：压力线日斜率 ${sH.toFixed(3)}%、支撑线 ${sL.toFixed(3)}%，两条线正在收敛 → 现价 ${cur.toFixed(2)}，突破上沿 ${(fH.slope * (N - 1) + fH.intercept).toFixed(2)} ${rule.kind === 'asc' ? '或跌破下沿' : '或跌破下沿'} 才定方向`;
    } else if (t === 'wedge') {
      if (rule.rising) { ok = sH > 0.02 && sL > 0.02 && sL > sH; }
      else { ok = sH < -0.02 && sL < -0.02 && sH < sL; }
      if (!ok) return null;
      kind = rule.rising ? '上升楔形（两条线同时上倾且收敛 → 看跌）' : '下降楔形（两条线同时下倾且收敛 → 看涨）';
      conf = 55 + Math.min(22, Math.abs(sL - sH) * 120) + (fH.r2 > 0.55 ? 10 : 0);
      note = `${kind}：压力线 ${sH.toFixed(3)}%/日、支撑线 ${sL.toFixed(3)}%/日，价差收窄中，现价 ${cur.toFixed(2)}`;
    } else if (t === 'broadening') {
      ok = sH > 0.03 && sL < -0.03;
      if (!ok) return null;
      // 顶部/底部由前置趋势决定，避免同一形状被两个规则同时命中
      const pre = preTrend(cs, hs[0].i, 30);
      if (rule.top ? pre < 3 : pre > -3) return null;
      const last3 = H.slice(-3).map(x => x.p);
      conf = 52 + Math.min(20, (sH - sL) * 80);
      note = `喇叭口（扩大形态）：高点抬高、低点降低，波动放大（${last3.map(x => x.toFixed(2)).join(' / ')}） → 情绪失控，出现在${rule.top ? '一段上涨（前 30 日涨 ' + pre.toFixed(1) + '%）之后，多见于顶部' : '一段下跌（前 30 日跌 ' + Math.abs(pre).toFixed(1) + '%）之后，可能是恐慌性底部'}`;
    } else if (t === 'channel') {
      if (rule.up) { ok = sH > 0.02 && sL > 0.02 && Math.abs(sH - sL) < 0.06 && sH > sL * 0.6; }
      else { ok = sH < -0.02 && sL < -0.02 && Math.abs(sH - sL) < 0.06 && sH < sL * 0.6; }
      if (!ok) return null;
      conf = 54 + Math.min(18, (0.06 - Math.abs(sH - sL)) * 200);
      note = `${rule.up ? '上升' : '下降'}通道：上下轨近乎平行（${sH.toFixed(3)}% / ${sL.toFixed(3)}%/日），现价 ${cur.toFixed(2)} 运行于通道${rule.up ? '中' : '中'}部`;
    } else if (t === 'rectangle') {
      ok = flat(sH) && flat(sL);
      if (!ok) return null;
      conf = 52 + Math.min(20, (0.07 - Math.abs(sH) - Math.abs(sL)) * 150);
      note = `矩形整理：上沿 ${(fH.slope * (N - 1) + fH.intercept).toFixed(2)}、下沿 ${(fL.slope * (N - 1) + fL.intercept).toFixed(2)}，箱体震荡，等突破方向`;
    } else if (t === 'diamond') {
      // 宽度先扩后缩
      const seg = [];
      const all = H.concat(L).sort((a, b) => a.i - b.i).slice(-8);
      for (let k = 1; k < all.length; k++) seg.push(Math.abs(all[k].p - all[k - 1].p));
      if (seg.length < 5) return null;
      const mid = Math.floor(seg.length / 2);
      const firstHalf = seg.slice(0, mid).reduce((a, b) => a + b, 0) / mid;
      const secondHalf = seg.slice(mid).reduce((a, b) => a + b, 0) / (seg.length - mid);
      ok = firstHalf > secondHalf * 1.25;
      if (!ok) return null;
      // 菱形顶必须出现在上涨之后，菱形底必须出现在下跌之后 —— 否则两个规则会同时命中
      const pre = preTrend(cs, all[0].i, 30);
      if (rule.top ? pre < 3 : pre > -3) return null;
      conf = 52 + Math.min(20, (firstHalf / secondHalf - 1) * 30);
      note = `菱形：波动幅度先放大后收敛（前段 ${firstHalf.toFixed(2)} → 后段 ${secondHalf.toFixed(2)}），出现在${rule.top ? '上涨' : '下跌'}之后（前 30 日 ${pre > 0 ? '+' : ''}${pre.toFixed(1)}%） → ${rule.top ? '看跌反转' : '看涨反转'}，等突破收敛末端定方向`;
    }
    if (conf < 45) return null;
    return { at: N - 1, conf: Math.round(Math.min(conf, 90)), note, fH, fL };
  }

  // ---- 旗形 / 三角旗：旗杆 + 整理 ----
  if (t === 'flag' || t === 'pennant') {
    // 找旗杆：最近 40 根内，某段 6~18 根的累计涨跌幅最大
    let best = null;
    for (let len = 6; len <= 18; len++) {
      for (let s = N - 45; s >= 0 && s + len <= N - 4; s--) {
        const pct = (cs[s + len - 1].c - cs[s].c) / cs[s].c * 100;
        if (!best || Math.abs(pct) > Math.abs(best.pct)) best = { s, len, pct, e: s + len - 1 };
      }
    }
    if (!best || Math.abs(best.pct) < 9) return null;
    const poleUp = best.pct > 0;
    if (rule.bull !== poleUp) return null;
    const consS = best.e + 1, consE = N - 1;
    const consLen = consE - consS + 1;
    if (consLen < 4 || consLen > 22) return null;
    let hi = -Infinity, lo = Infinity;
    for (let k = consS; k <= consE; k++) { hi = Math.max(hi, cs[k].h); lo = Math.min(lo, cs[k].l); }
    const consRng = (hi - lo) / cs[best.e].c * 100;
    const poleRng = Math.abs(best.pct);
    if (consRng > poleRng * 0.55) return null;
    const cH = H.filter(x => x.i >= consS), cL = L.filter(x => x.i >= consS);
    let conf = 55, extra = '';
    if (t === 'pennant' && cH.length >= 2 && cL.length >= 2) {
      const fh = fitPts(cH.slice(-3)), fl = fitPts(cL.slice(-3));
      if (fh && fl) {
        const conv = poleUp ? (fh.slope < 0.001 && fl.slope > -0.001) : (fh.slope < 0.001 && fl.slope > 0.001);
        if (Math.sign(fh.slope) !== Math.sign(fl.slope) || Math.abs(fh.slope - fl.slope) > 1e-4) { conf += 12; extra = '，整理区呈小三角收敛'; }
      }
    }
    conf += Math.min(18, poleRng * 0.5) - Math.max(0, (consRng / poleRng - 0.3) * 30);
    const target = poleUp ? cs[best.s].c + (cs[best.e].c - cs[best.s].c) + (cur - cs[best.s].c) : null;
    const tgt = poleUp ? (cs[best.e].c - cs[best.s].c) + hi : lo - (cs[best.s].c - cs[best.e].c);
    return {
      at: N - 1, conf: Math.round(Math.min(Math.max(conf, 0), 90)),
      note: `${rule.bull ? '牛市' : '熊市'}${t === 'pennant' ? '三角旗' : '旗形'}：旗杆 ${best.s + 1}~${best.e + 1} 根${poleUp ? '急涨' : '急跌'} ${best.pct.toFixed(1)}%，随后 ${consLen} 根缩量整理（振幅仅 ${consRng.toFixed(1)}%，为旗杆的 ${(consRng / poleRng * 100).toFixed(0)}%）${extra} → 旗杆测量目标 ${tgt.toFixed(2)}`,
      pole: best, cons: { s: consS, e: consE, hi, lo }, target: tgt
    };
  }

  // ---- 圆弧顶 / 底 ----
  if (t === 'rounding') {
    const W = 60;
    const s = Math.max(0, N - W);
    const xs = [], ys = [];
    for (let k = s; k < N; k++) { xs.push(k); ys.push(cs[k].c); }
    if (xs.length < 30) return null;
    const f = poly2(xs, ys);
    const span = Math.max.apply(null, ys) - Math.min.apply(null, ys);
    const curve = f.a * (W * W) / ((Math.max.apply(null, ys) + Math.min.apply(null, ys)) / 2) * 100;
    const ok = rule.top ? (f.a < 0 && f.r2 > 0.55) : (f.a > 0 && f.r2 > 0.55);
    if (!ok) return null;
    const pre = preTrend(cs, s, 30);
    if (rule.top ? pre < 2 : pre > -2) return null;
    const conf = 50 + Math.min(28, f.r2 * 30) + Math.min(10, Math.abs(curve) * 0.4);
    return {
      at: N - 1, conf: Math.round(Math.min(conf, 86)),
      note: `圆弧${rule.top ? '顶' : '底'}：近 ${xs.length} 根K线走出平滑的${rule.top ? '倒 U' : 'U'} 形（二次拟合 R²=${f.r2.toFixed(2)}，曲率 ${curve.toFixed(2)}%） → 典型的渐变式${rule.top ? '派发' : '吸筹'}，成交量的弧形变化是确认关键`
    };
  }

  // ---- 尖顶 / 尖底 / V 反转 / 关键反转日 ----
  if (t === 'spike' || t === 'v_reversal') {
    const look = t === 'spike' ? 25 : 30;
    const s = Math.max(0, N - look);
    let ext = null;
    for (let k = s; k < N; k++) {
      if (!ext) ext = { i: k, p: cs[k].h, kind: 'top' };
      if (cs[k].h > ext.p && ext.kind === 'top') ext = { i: k, p: cs[k].h, kind: 'top' };
    }
    let extL = null;
    for (let k = s; k < N; k++) { if (!extL || cs[k].l < extL.p) extL = { i: k, p: cs[k].l, kind: 'bottom' }; }
    const use = rule.top === false ? extL : ext;
    if (!use) return null;
    const before = I.slopePct(cs, Math.max(0, use.i - 12), use.i);
    const after = I.slopePct(cs, use.i, N - 1);
    let ok = false, conf = 0, note = '';
    if (t === 'v_reversal') {
      ok = before < -12 && after > 10;
      conf = ok ? 55 + Math.min(25, (Math.abs(before) + after) * 0.6) : 0;
      note = `V 形底：${use.i + 1} 根K线前急跌 ${before.toFixed(1)}%，随后几乎不整理直接拉升 ${after.toFixed(1)}% → 无平台、无回踩，反转极快，追高需谨慎`;
    } else if (rule.top) {
      ok = before > 10 && after < -8;
      conf = ok ? 55 + Math.min(25, (before + Math.abs(after)) * 0.6) : 0;
      note = `尖顶（${t === 'spike' ? 'Spike Top' : 'Spike'}）：${use.i + 1} 根K线前急涨 ${before.toFixed(1)}% 冲到 ${use.p.toFixed(2)}，随后 ${after.toFixed(1)}% 快速回落 → 涨得急、跌得更急，顶部无换手平台`;
    } else {
      ok = before < -10 && after > 8;
      conf = ok ? 55 + Math.min(25, (Math.abs(before) + after) * 0.6) : 0;
      note = `尖底：${use.i + 1} 根K线前急跌 ${before.toFixed(1)}% 砸到 ${use.p.toFixed(2)}，随后 ${after.toFixed(1)}% 快速拉回 → 恐慌抛售后的 V 型反抽`;
    }
    if (!ok) return null;
    return { at: use.i, conf: Math.round(Math.min(conf, 88)), note };
  }

  // ---- 茶杯柄 ----
  if (t === 'cup_handle') {
    const W = 90;
    const s = Math.max(0, N - W);
    let hi = -Infinity, hiI = s, lo = Infinity, loI = s;
    for (let k = s; k < N; k++) { if (cs[k].h > hi) { hi = cs[k].h; hiI = k; } if (cs[k].l < lo) { lo = cs[k].l; loI = k; } }
    if (!(hiI < loI && loI < N - 6)) return null;
    const depth = (hi - lo) / hi * 100;
    if (depth < 12 || depth > 55) return null;
    // 右侧回升到接近左侧高点
    let rightHi = -Infinity, rightHiI = loI;
    for (let k = loI; k < N; k++) if (cs[k].h > rightHi) { rightHi = cs[k].h; rightHiI = k; }
    if (rightHi < hi * 0.9) return null;
    // 柄：右侧高点之后的小幅回落
    const handleLen = N - rightHiI;
    if (handleLen < 3 || handleLen > 20) return null;
    let hLo = Infinity;
    for (let k = rightHiI; k < N; k++) hLo = Math.min(hLo, cs[k].l);
    const handleDepth = (rightHi - hLo) / rightHi * 100;
    if (handleDepth < 3 || handleDepth > 20) return null;
    const conf = 54 + Math.min(16, depth * 0.4) + (rightHi > hi * 0.97 ? 10 : 0);
    return {
      at: N - 1, conf: Math.round(Math.min(conf, 86)),
      note: `杯柄形态：杯深 ${depth.toFixed(1)}%（${hi.toFixed(2)} → ${lo.toFixed(2)} → ${rightHi.toFixed(2)}），柄部回撤 ${handleDepth.toFixed(1)}%（${rightHi.toFixed(2)} → ${hLo.toFixed(2)}） → 突破 ${rightHi.toFixed(2)} 且放量才是买点，目标 ${(rightHi + (rightHi - lo)).toFixed(2)}`
    };
  }

  return null;
}

// ==================================================================
// 四、结构类（趋势线 / 极性互换 / 123法则 / 2B / 摆动）
// ==================================================================
function evalStruct(cs, st, rule) {
  const N = cs.length;
  const cur = cs[N - 1].c;
  const { ph, pl } = I.pivots(cs, 4);
  const H = ph.filter(x => x.i < N - 3), L = pl.filter(x => x.i < N - 3);

  if (rule.type === 'swing') {
    const need = rule.n || 3;
    const list = rule.up ? L.slice(-need) : H.slice(-need);
    if (list.length < need) return null;
    let ok = true;
    for (let k = 1; k < list.length; k++) {
      if (rule.up ? !(list[k].p > list[k - 1].p * 1.005) : !(list[k].p < list[k - 1].p * 0.995)) ok = false;
    }
    if (!ok) return null;
    const conf = 62 + Math.min(18, Math.abs((list[list.length - 1].p - list[0].p) / list[0].p) * 60);
    return {
      at: list[list.length - 1].i, conf: Math.round(Math.min(conf, 88)),
      note: `${rule.up ? '低点依次抬高' : '高点依次降低'}：${list.map(x => x.p.toFixed(2)).join(' → ')} → 道氏理论定义的${rule.up ? '上升' : '下降'}趋势结构成立`
    };
  }

  if (rule.type === 'trendline') {
    if (rule.kind === 'pullback_up') {
      const ls = L.slice(-3);
      if (ls.length < 3) return null;
      const f = fitPts(ls);
      if (!f || f.slope <= 0) return null;
      const lineNow = f.slope * (N - 1) + f.intercept;
      const dist = (cur - lineNow) / lineNow * 100;   // >0 表示在趋势线上方
      // 与"上升趋势线跌破"互斥：已跌破就不再算回踩
      if (dist < -0.5 || dist > 9) return null;
      const conf = 58 + Math.min(20, (9 - dist) * 2) + (f.r2 > 0.7 ? 10 : 0);
      return {
        at: N - 1, conf: Math.round(Math.min(conf, 88)),
        note: `上升趋势线（连接 ${ls.map(x => x.p.toFixed(2)).join(' / ')} 三个抬高的低点）当前位于 ${lineNow.toFixed(2)}，现价 ${cur.toFixed(2)}（高于趋势线 ${dist.toFixed(1)}%）→ 回踩不破即为买点，跌破则趋势转弱`,
        line: { f, from: ls[0].i, to: N - 1 }
      };
    }
    if (rule.kind === 'rebound_down') {
      const hs = H.slice(-3);
      if (hs.length < 3) return null;
      const f = fitPts(hs);
      if (!f || f.slope >= 0) return null;
      const lineNow = f.slope * (N - 1) + f.intercept;
      const dist = (lineNow - cur) / lineNow * 100;   // >0 表示在趋势线下方
      // 已向上突破下降趋势线就不再算"反弹不过"
      if (dist < -0.5 || dist > 9) return null;
      const conf = 58 + Math.min(20, (9 - dist) * 2) + (f.r2 > 0.7 ? 10 : 0);
      return {
        at: N - 1, conf: Math.round(Math.min(conf, 88)),
        note: `下降趋势线（连接 ${hs.map(x => x.p.toFixed(2)).join(' / ')} 三个降低的高点）当前位于 ${lineNow.toFixed(2)}，现价 ${cur.toFixed(2)}（低于趋势线 ${dist.toFixed(1)}%）→ 反弹不过即为卖点`,
        line: { f, from: hs[0].i, to: N - 1 }
      };
    }
    if (rule.kind === 'break_up') {
      const ls = L.slice(-3);
      if (ls.length < 3) return null;
      const f = fitPts(ls);
      if (!f || f.slope <= 0) return null;
      const lineNow = f.slope * (N - 1) + f.intercept;
      if (!(cur < lineNow * 0.995)) return null;
      const drop = (lineNow - cur) / lineNow * 100;
      const conf = 60 + Math.min(22, drop * 6);
      return {
        at: N - 1, conf: Math.round(Math.min(conf, 90)),
        note: `上升趋势线已被跌破：趋势线当前 ${lineNow.toFixed(2)}，现价 ${cur.toFixed(2)}（低于 ${drop.toFixed(1)}%）→ 道氏理论中这是趋势可能反转的第一个信号，下一步看前低是否失守`,
        line: { f, from: ls[0].i, to: N - 1 }
      };
    }
  }

  if (rule.type === 'polarity') {
    const lv = I.levels(cs, 0.02);
    const look = 45;
    if (rule.to === 'support') {
      // 找一根近端大阳线放量突破某阻力，且此后回踩未跌回
      for (let i = N - look; i < N - 3; i++) {
        if (i < 20) continue;
        const prevHigh = Math.max.apply(null, cs.slice(i - 20, i).map(x => x.h));
        if (cs[i].c > prevHigh * 1.005 && isUp(cs[i])) {
          let held = true;
          for (let k = i + 1; k < N; k++) if (cs[k].c < prevHigh * 0.985) held = false;
          if (!held) break;
          const conf = 58 + Math.min(22, (N - i) * 0.8);
          return {
            at: i, conf: Math.round(Math.min(conf, 88)),
            note: `阻力变支撑（极性互换）：第 ${i + 1} 根K线放量向上突破前高 ${prevHigh.toFixed(2)}，此后 ${N - i - 1} 根K线回踩均未跌回其下 → ${prevHigh.toFixed(2)} 由阻力转为支撑，回踩不破即买点`,
            level: prevHigh
          };
        }
      }
    } else {
      for (let i = N - look; i < N - 3; i++) {
        if (i < 20) continue;
        const prevLow = Math.min.apply(null, cs.slice(i - 20, i).map(x => x.l));
        if (cs[i].c < prevLow * 0.995 && !isUp(cs[i])) {
          let held = true;
          for (let k = i + 1; k < N; k++) if (cs[k].c > prevLow * 1.015) held = false;
          if (!held) break;
          const conf = 58 + Math.min(22, (N - i) * 0.8);
          return {
            at: i, conf: Math.round(Math.min(conf, 88)),
            note: `支撑变阻力（极性互换）：第 ${i + 1} 根K线跌破前低 ${prevLow.toFixed(2)}，此后 ${N - i - 1} 根K线反抽均未站回其上 → ${prevLow.toFixed(2)} 由支撑转为阻力，反抽不过即卖点`,
            level: prevLow
          };
        }
      }
    }
    return null;
  }

  if (rule.type === 'rule123') {
    // 123 法则（底部反转版）：① 突破下降趋势线 ② 回踩不创新低 ③ 突破前高
    const hs = H.slice(-3);
    if (hs.length < 3) return null;
    const f = fitPts(hs);
    if (!f || f.slope >= 0) return null;
    const lineNow = f.slope * (N - 1) + f.intercept;
    const broke1 = cur > lineNow;
    const priorLow = Math.min.apply(null, cs.slice(Math.max(0, N - 60), N).map(x => x.l));
    const recentLow = Math.min.apply(null, cs.slice(Math.max(0, N - 15), N).map(x => x.l));
    const crit2 = recentLow >= priorLow * 0.985;
    const priorHigh = Math.max.apply(null, cs.slice(Math.max(0, N - 40), N - 5).map(x => x.h));
    const crit3 = cur > priorHigh;
    if (!(broke1 && crit2)) return null;
    const conf = 50 + (broke1 ? 16 : 0) + (crit2 ? 14 : 0) + (crit3 ? 18 : 0);
    return {
      at: N - 1, conf: Math.round(Math.min(conf, 90)),
      note: `123 法则：① 下降趋势线 ${lineNow.toFixed(2)} ${broke1 ? '已被向上突破 ✓' : '尚未突破 ✗'}；② 近期低点 ${recentLow.toFixed(2)} ${crit2 ? '未跌破前低 ' + priorLow.toFixed(2) + ' ✓' : '创了新低 ✗'}；③ 前高 ${priorHigh.toFixed(2)} ${crit3 ? '已被突破 ✓' : '尚未突破 ✗'} → ${crit3 ? '三条全中，反转确认' : '还差第 ③ 步，等放量突破前高'}`
    };
  }

  if (rule.type === 'two_b') {
    // 2B：突破前高/前低后当日收回（假突破）
    for (let i = N - 25; i < N; i++) {
      if (i < 25) continue;
      const priorHigh = Math.max.apply(null, cs.slice(i - 25, i).map(x => x.h));
      if (cs[i].h > priorHigh * 1.002 && cs[i].c < priorHigh * 0.998) {
        const conf = 62 + Math.min(20, (N - i <= 6 ? 20 - (N - i) * 2 : 6));
        return {
          at: i, conf: Math.round(Math.min(conf, 88)),
          note: `2B 法则：第 ${i + 1} 根K线盘中冲高到 ${cs[i].h.toFixed(2)}（突破前高 ${priorHigh.toFixed(2)}）却收回至 ${cs[i].c.toFixed(2)} → 典型假突破（多头陷阱），止损放 ${cs[i].h.toFixed(2)} 上方，反转目标看前低`
        };
      }
    }
    return null;
  }

  return null;
}

// ==================================================================
// 主入口
// ==================================================================
function recognize(cs, patterns) {
  const st = stats(cs);
  const N = cs.length;
  const out = [];

  for (const p of patterns) {
    const d = p.detect;
    if (!d) continue;
    try {
      let hit = null;
      if (d.type === 'single' || d.type === 'two' || d.type === 'multi') {
        // 扫描最近 12 根，取最近一次命中
        for (let off = 12; off >= 1; off--) {
          const i = N - off;
          if (i < 6) break;
          if (evalCandle(cs, st, d, i)) { hit = { at: i }; break; }
        }
        if (hit) {
          const fresh = N - 1 - hit.at;
          // 单根K线信号弱于双根、双根弱于多根组合
          const base = d.type === 'single' ? 66 : d.type === 'two' ? 70 : 74;
          hit.conf = Math.round(Math.min(base, base - fresh * 2.2));
          hit.note = `最近一根${d.type === 'single' ? '' : d.type === 'two' ? '两根' : '多根'}K线（${cs[hit.at].d}）符合「${p.name}」的形态定义${fresh === 0 ? '，就发生在最近一个交易日' : `，距今 ${fresh} 个交易日`}`;
        }
      } else if (d.type === 'gap') {
        hit = evalGap(cs, st, d);
      } else if (d.type === 'island') {
        hit = evalIsland(cs, d);
      } else if (['hs', 'double', 'triple', 'triangle', 'wedge', 'broadening', 'diamond', 'channel', 'rectangle', 'flag', 'pennant', 'rounding', 'spike', 'v_reversal', 'cup_handle'].indexOf(d.type) > -1) {
        hit = evalGeo(cs, st, d);
      } else if (['trendline', 'polarity', 'rule123', 'two_b', 'swing'].indexOf(d.type) > -1) {
        hit = evalStruct(cs, st, d);
      }
      if (hit && hit.conf >= 52) {
        out.push({
          id: p.id, name: p.name, en: p.en, dir: p.dir, cat: p.cat, tag: p.tag,
          at: hit.at, date: cs[Math.min(N - 1, hit.at)].d,
          conf: hit.conf, note: hit.note,
          buy: p.buy, sell: p.sell, stop: p.stop, target: p.target, vol_note: p.vol_note,
          steps: p.steps,
          fresh: (N - 1 - hit.at) <= 5,
          extra: { neck: hit.neck, pole: hit.pole, cons: hit.cons, line: hit.line, level: hit.level, target: hit.target, gap: hit.gap, island: hit.island }
        });
      }
    } catch (e) { /* 单个形态识别失败不影响整体 */ }
  }

  // 互斥：同一形状只能给出一种方向解释，保留置信度更高的
  const MUTEX = [
    ['diamond_top', 'diamond_bottom'],
    ['broadening_top', 'broadening_bottom'],
    ['rounding_top', 'rounding_bottom'],
    ['trendline_pullback_up', 'trendline_break'],
    ['bull_flag', 'bear_flag'],
    ['bull_pennant', 'bear_pennant'],
    ['asc_triangle', 'desc_triangle'],
    ['rising_wedge', 'falling_wedge'],
    ['spike_top', 'spike_low'],
    ['three_rising_valleys', 'three_falling_peaks'],
    ['island_reversal_top', 'island_reversal_bottom'],
    ['double_top', 'double_bottom'],
    ['triple_top', 'triple_bottom'],
    ['hs_top', 'hs_bottom'],
    ['trendline_pullback_up', 'trendline_rebound_down'],
    ['hs_top', 'hs_continuation']
  ];
  MUTEX.forEach(pair => {
    const a = out.find(x => x.id === pair[0]), b = out.find(x => x.id === pair[1]);
    if (a && b) {
      const drop = a.conf >= b.conf ? b : a;
      out.splice(out.indexOf(drop), 1);
    }
  });

  // 同一 cat + 同一 dir 的重复形态只保留置信度最高的 2 个，避免刷屏
  const buckets = {};
  out.forEach(x => { const k = x.cat + '|' + x.dir; (buckets[k] = buckets[k] || []).push(x); });
  const keep = [];
  Object.keys(buckets).forEach(k => {
    buckets[k].sort((a, b) => b.conf - a.conf);
    keep.push.apply(keep, buckets[k].slice(0, 2));
  });
  keep.sort((a, b) => (b.fresh ? 1 : 0) - (a.fresh ? 1 : 0) || b.conf - a.conf);
  return keep.slice(0, 9);
}

module.exports = { recognize, stats, findGaps };
