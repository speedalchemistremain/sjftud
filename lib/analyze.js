// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
'use strict';
/**
 * 诊股核心：行情 -> 指标 -> 形态识别 -> 道氏三级趋势研判
 * 与 HTTP / CLI 无关，可被 server.js 与 scripts/analyze.js 共用。
 */
const fs = require('fs');
const path = require('path');
const ds = require('./datasource');
const I = require('./indicators');
const R = require('./recognize');
const ADV = require('./advice');

const ROOT = path.join(__dirname, '..');
const DEFAULT_PATTERNS = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'data', 'patterns.json'), 'utf8')
);

const cache = new Map();
const TTL = 60 * 1000;

/** 道氏理论三级趋势解读（返回 HTML 片段，纯文本场景请自行去标签） */
function dowAdvice(t) {
  const nm = { up: '上升', 'up-warn': '上升（已转弱）', down: '下降', 'down-warn': '下降（有企稳迹象）', flat: '横盘' };
  const L = t.long.verdict, M = t.mid.verdict, S = t.short.verdict;
  let s = `道氏三级趋势：长期${nm[L]}、中期${nm[M]}、短期${nm[S]}。`;
  const isUp = k => String(k).indexOf('up') === 0;
  const isDn = k => String(k).indexOf('down') === 0;
  const anyWarn = [L, M, S].some(k => String(k).indexOf('-warn') > -1);
  if (isDn(L) && isUp(M)) s += '这是<b>长期下降趋势中的中期反弹</b>，道氏理论称之为「次级折返」——反弹到长期压力位附近若量能不济，大概率延续主跌，反弹是减仓机会而不是反转。';
  else if (isUp(L) && isDn(M)) s += '这是<b>长期上升趋势中的中期回调</b>，只要不跌破前一个中期低点，主升结构就还在，回调到支撑位是买点而不是转势。';
  else if (isUp(L) && isUp(M) && isUp(S))
    s += anyWarn ? '三级趋势<b>仍然向上但已出现转弱信号</b>，趋势还在但风险上升，把止损上移到中期趋势线，破位就走。'
                 : '三级趋势<b>同向向上</b>，是最健康的趋势结构，回踩均线不破为主要买点，跌破中期趋势线才需要减仓。';
  else if (isDn(L) && isDn(M) && isDn(S))
    s += anyWarn ? '三级趋势<b>仍然向下但已出现企稳信号</b>，下跌动能衰减，可以开始观察反转形态，但在长期趋势转平之前不宜重仓抄底。'
                 : '三级趋势<b>同向向下</b>，下跌趋势明确，任何反弹先按减仓处理，不要猜底；至少要等长期趋势转为横盘再谈反转。';
  else if (isDn(M) && isUp(S)) s += '中期向下而短期转强，属于<b>下跌中的反抽</b>——在中期趋势线被向上突破之前，只能当反弹看，不能当反转做。';
  else if (isUp(M) && isDn(S)) s += '中期向上而短期转弱，属于<b>上涨中的正常回踩</b>——只要不跌破前一个中期低点，主趋势未变。';
  else s += '三级趋势<b>没有形成合力</b>，属于典型的无趋势震荡市，区间操作、降低预期，等方向走出来再跟随。';
  return s;
}

/** 综合研判：形态分 + 均线分 + 趋势分，三个分项同向才给强信号 */
function verdict(cs, ind, pats) {
  const N = cs.length;
  const cur = cs[N - 1].c;
  const t = ind.trend;

  const dirW = { bull: 1, bear: -1, neutral: 0 };
  let score = 0, bullN = 0, bearN = 0, neuN = 0;
  pats.forEach(p => {
    const w = dirW[p.dir] || 0;
    score += w * (p.conf / 22);
    if (w > 0) bullN++; else if (w < 0) bearN++; else neuN++;
  });
  score = Math.max(-10, Math.min(10, +score.toFixed(1)));

  const ma = ind.ma;
  const last = a => { for (let i = a.length - 1; i >= 0; i--) if (a[i] != null) return a[i]; return null; };
  const m5 = last(ma.ma5), m10 = last(ma.ma10), m20 = last(ma.ma20), m60 = last(ma.ma60);
  let maAlign = '缠绕', maScore = 0;
  if (m5 && m10 && m20 && m60) {
    if (m5 > m10 && m10 > m20 && m20 > m60) { maAlign = '完美多头排列'; maScore = 3; }
    else if (m5 < m10 && m10 < m20 && m20 < m60) { maAlign = '完全空头排列'; maScore = -3; }
    else if (m5 > m20 && m20 > m60) { maAlign = '偏多排列'; maScore = 1.5; }
    else if (m5 < m20 && m20 < m60) { maAlign = '偏空排列'; maScore = -1.5; }
    else { maAlign = '均线缠绕（无趋势）'; maScore = 0; }
  }
  maScore += (m20 ? (cur > m20 ? 1 : -1) : 0) * 0.5;

  const vmap = { up: 1, 'up-warn': 0.4, flat: 0, 'down-warn': -0.4, down: -1 };
  const trendScore = (vmap[t.long.verdict] || 0) * 2 + (vmap[t.mid.verdict] || 0) * 1.6 + (vmap[t.short.verdict] || 0) * 1.2;

  const v5 = last(ind.volMa5), v20 = last(ind.volMa20);
  const volRatio = v20 ? v5 / v20 : 1;

  const total = +(score + maScore + trendScore).toFixed(1);
  // 三个分项同向才给强信号，否则一律"震荡"，避免单一维度误导
  const agree = (score >= 1 && maScore >= 0.5 && trendScore >= 0.5) || (score <= -1 && maScore <= -0.5 && trendScore <= -0.5);
  let stance, stanceEn;
  if (agree && total >= 5) { stance = '看涨'; stanceEn = 'bull'; }
  else if (agree && total >= 2) { stance = '偏多'; stanceEn = 'weak-bull'; }
  else if (agree && total <= -5) { stance = '看跌'; stanceEn = 'bear'; }
  else if (agree && total <= -2) { stance = '偏空'; stanceEn = 'weak-bear'; }
  else if (total >= 1.5) { stance = '震荡偏多'; stanceEn = 'flat-bull'; }
  else if (total <= -1.5) { stance = '震荡偏空'; stanceEn = 'flat-bear'; }
  else { stance = '震荡 / 方向不明'; stanceEn = 'flat'; }

  const lv = ind.levels;
  const nearestRes = lv.resistance[0] || null;
  const nearestSup = lv.support[0] || null;
  let rr = null;
  if (nearestRes && nearestSup) {
    rr = +((nearestRes.price - cur) / Math.max(cur - nearestSup.price, 1e-9)).toFixed(2);
  }

  return {
    stance, stanceEn, score: total, patternScore: score, agree, advice: dowAdvice(t),
    bullCount: bullN, bearCount: bearN, neutralCount: neuN,
    maAlign, maScore: +maScore.toFixed(1), trendScore: +trendScore.toFixed(1),
    ma: { m5, m10, m20, m60 },
    volRatio: +volRatio.toFixed(2),
    nearestRes, nearestSup, rr
  };
}

function buildIndicators(cs) {
  return {
    ma: I.ma(cs, [5, 10, 20, 60]),
    macd: I.macd(cs),
    rsi: I.rsi(cs, 14),
    kdj: I.kdj(cs),
    boll: I.boll(cs),
    obv: I.obv(cs),
    volMa5: I.volMa(cs, 5),
    volMa20: I.volMa(cs, 20),
    levels: I.levels(cs),
    trend: I.dowTrend(cs)
  };
}

/**
 * 完整诊断一个标的
 * @param {string} symbol 形如 sh600519 / hk00700 / usAAPL.OQ
 * @param {number} n K线根数，默认 250
 * @param {object} opts { tail: 回传K线根数(默认160), patterns: 形态库, noCache: true }
 */
async function analyze(symbol, n, opts) {
  opts = opts || {};
  const PATTERNS = opts.patterns || DEFAULT_PATTERNS;
  const tailN = opts.tail || 160;
  const key = symbol + '|' + n;
  const hit = cache.get(key);
  if (!opts.noCache && hit && Date.now() - hit.t < TTL) return hit.v;

  const cs = await ds.kline(symbol, Math.max(n || 250, 180));
  let name = '';
  try {
    const q = await ds.quote([symbol]);
    if (q[symbol]) name = q[symbol].name;
  } catch (e) { /* 名称拿不到不影响主流程 */ }

  const ind = buildIndicators(cs);
  const pats = R.recognize(cs, PATTERNS);
  const vd = verdict(cs, ind, pats);
  const byId = new Map(PATTERNS.map(p => [p.id, p]));

  const tail = Math.min(cs.length, tailN);
  const candles = cs.slice(-tail).map(x => [x.d, +x.o.toFixed(3), +x.h.toFixed(3), +x.l.toFixed(3), +x.c.toFixed(3), Math.round(x.v)]);
  const off = cs.length - tail;
  const slice = a => (a || []).slice(off).map(x => (x == null ? null : +x.toFixed(3)));
  const pack = obj => { const o = {}; Object.keys(obj || {}).forEach(k => o[k] = slice(obj[k])); return o; };

  const res = {
    symbol, name,
    lastDate: cs[cs.length - 1].d,
    price: +cs[cs.length - 1].c.toFixed(3),
    prev: +cs[cs.length - 2].c.toFixed(3),
    candles,
    indicators: {
      ma: pack(ind.ma),
      macd: { dif: slice(ind.macd.dif), dea: slice(ind.macd.dea), hist: slice(ind.macd.hist) },
      rsi: slice(ind.rsi),
      kdj: { k: slice(ind.kdj.k), d: slice(ind.kdj.d), j: slice(ind.kdj.j) },
      boll: { mid: slice(ind.boll.mid), up: slice(ind.boll.up), dn: slice(ind.boll.dn) },
      obv: (ind.obv || []).slice(off).map(x => Math.round(x)),
      volMa5: (ind.volMa5 || []).slice(off).map(x => (x == null ? null : Math.round(x))),
      volMa20: (ind.volMa20 || []).slice(off).map(x => (x == null ? null : Math.round(x)))
    },
    levels: ind.levels,
    trend: {
      short: { verdict: ind.trend.short.verdict, swingHighs: ind.trend.short.swingHighs, swingLows: ind.trend.short.swingLows },
      mid: { verdict: ind.trend.mid.verdict, swingHighs: ind.trend.mid.swingHighs, swingLows: ind.trend.mid.swingLows },
      long: { verdict: ind.trend.long.verdict, swingHighs: ind.trend.long.swingHighs, swingLows: ind.trend.long.swingLows }
    },
    swings: {
      ph: (ind.trend.swings.ph || []).map(x => ({ i: x.i - off, p: +x.p.toFixed(3) })).filter(x => x.i >= 0),
      pl: (ind.trend.swings.pl || []).map(x => ({ i: x.i - off, p: +x.p.toFixed(3) })).filter(x => x.i >= 0)
    },
    patterns: pats.map(p => {
      // 把形态库里的"教学示例价位"等比换算到本标的的真实价格区间
      const adv = ADV.applyAdvice(byId.get(p.id) || {}, cs[cs.length - 1].c, p, cs);
      return {
        id: p.id, name: p.name, en: p.en, dir: p.dir, cat: p.cat, tag: p.tag,
        conf: p.conf, note: p.note, date: p.date, at: p.at - off, fresh: p.fresh,
        buy: adv.buy, sell: adv.sell, stop: adv.stop, target: adv.target,
        vol_note: p.vol_note, steps: p.steps, scaled: adv.scaled
      };
    }),
    verdict: vd
  };
  cache.set(key, { t: Date.now(), v: res });
  return res;
}

module.exports = { analyze, buildIndicators, verdict, dowAdvice, patterns: DEFAULT_PATTERNS, cache };
