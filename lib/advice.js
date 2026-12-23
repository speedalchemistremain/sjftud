// free signals: https://194-242-56-10.sslip.io/m/gh
'use strict';
/**
 * 把形态库里"教学示例K线"的价位换算到真实个股的价格区间。
 *
 * 背景：data/patterns.json 中每个形态的 buy/sell/stop/target 是用示例K线写的
 * （例如"止损放在前低 108.7 下方"）。直接显示给贵州茅台（1300 元）是错的。
 * 这里按 示例末收盘价 -> 个股现价 的比例做等比换算，并跳过百分比、倍数、
 * 天数等非价格数字。
 */

// 注意：必须锚定到紧跟数字之后，否则会误命中后面句子里的"时/期"等字
const UNIT_RE = /^\s*(?:%|％|倍|日|天|根|个|次|手|年|条|档|步|期|只|轮)/;
const NUM_RE = /(\d+(?:\.\d+)?)/g;
const MIN_SCALE = 5; // 小于 5 的数字基本都是量比/倍数/比例，不参与换算

/** 形态示例K线的参考价（末根收盘） */
function sampleRef(p) {
  const arr = (p && p.candles && p.candles.length) ? p.candles
            : (p && p.raw_candles && p.raw_candles.length) ? p.raw_candles : null;
  if (!arr) return null;
  const last = arr[arr.length - 1];
  const c = Array.isArray(last) ? last[3] : last.c;
  return (typeof c === 'number' && c > 0) ? c : null;
}

function fmt(v) {
  if (v >= 1000) return String(Math.round(v));
  if (v >= 100) return v.toFixed(1);
  return v.toFixed(2);
}

/** 把一段文字里的示例价位按 scale 换算 */
function rescale(text, scale) {
  if (!text || !scale || Math.abs(scale - 1) < 0.01) return text;
  return String(text).replace(NUM_RE, (m, num, offset, full) => {
    const after = full.slice(offset + m.length);
    if (UNIT_RE.test(after)) return m;    // 百分比 / 倍数 / 天数 / 根数 —— 原样保留
    const v = parseFloat(num);
    if (!(v >= MIN_SCALE)) return m;      // 量比、比例类小数不动
    return fmt(v * scale);
  });
}

/**
 * 返回按个股现价换算过的买卖点文案
 * @param {object} p        形态库条目
 * @param {number} curPrice 个股最新价
 * @param {object} hit      识别结果（取其 at 位置对应的真实收盘价，更贴合形态发生处）
 * @param {array}  cs       K线数组
 */
function applyAdvice(p, curPrice, hit, cs) {
  const ref = sampleRef(p);
  if (!ref || !(curPrice > 0)) {
    return { buy: p.buy, sell: p.sell, stop: p.stop, target: p.target, scaled: false };
  }
  // 优先用形态发生位置的收盘价做基准，退化时用现价
  let base = curPrice;
  if (hit && cs && typeof hit.at === 'number' && cs[hit.at] && cs[hit.at].c > 0) base = cs[hit.at].c;
  const scale = base / ref;
  return {
    buy: rescale(p.buy, scale),
    sell: rescale(p.sell, scale),
    stop: rescale(p.stop, scale),
    target: rescale(p.target, scale),
    scaled: Math.abs(scale - 1) >= 0.01
  };
}

module.exports = { sampleRef, rescale, applyAdvice };
