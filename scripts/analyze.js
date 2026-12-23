#!/usr/bin/env node
// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
'use strict';
/**
 * 命令行诊股：道氏三级趋势 + 经典形态识别
 *
 *   node scripts/analyze.js 600519
 *   node scripts/analyze.js 00700 AAPL 601318     # 多个标的
 *   node scripts/analyze.js 苹果 -n 120           # 中文名/英文名，指定K线根数
 *   node scripts/analyze.js 600519 --json         # 输出完整 JSON
 *   node scripts/analyze.js 600519 --top 3        # 只显示置信度最高的 3 个形态
 */
const path = require('path');
const ds = require(path.join(__dirname, '..', 'lib', 'datasource'));
const A = require(path.join(__dirname, '..', 'lib', 'analyze'));

const argv = process.argv.slice(2);
const flags = new Set(argv.filter(a => a.startsWith('-')));
const args = argv.filter(a => !a.startsWith('-'));
const get = (name, def) => {
  const i = argv.indexOf(name);
  return i > -1 && argv[i + 1] ? argv[i + 1] : def;
};

const NM = { up: '上升', 'up-warn': '上升（已转弱）', down: '下降', 'down-warn': '下降（有企稳迹象）', flat: '横盘' };
const ARROW = { bull: '↗ 看涨', bear: '↘ 看跌', neutral: '— 中性' };
const strip = s => String(s || '').replace(/<[^>]+>/g, '');
const pad = (s, n) => { let w = 0; for (const ch of String(s)) w += /[一-龥＀-￯]/.test(ch) ? 2 : 1; return String(s) + ' '.repeat(Math.max(0, n - w)); };

async function report(raw, n, top) {
  let symbol = raw, name = '';
  if (!/^(sh|sz|bj|hk|us)/i.test(raw)) {
    const r = await ds.resolve(raw);
    symbol = r.symbol; name = r.name || '';
  }
  const d = await A.analyze(symbol, n, { noCache: true });
  if (!name) name = d.name;

  const v = d.verdict;
  const chg = d.prev ? (d.price - d.prev) / d.prev * 100 : 0;
  const out = [];
  out.push('');
  out.push('════════════════════════════════════════════════════════════');
  out.push(`  ${name || ''} (${d.symbol})   数据截至 ${d.lastDate}`);
  out.push(`  最新价 ${d.price}   ${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%`);
  out.push('────────────────────────────────────────────────────────────');
  out.push(`  【结论】${v.stance}    综合分 ${v.score > 0 ? '+' : ''}${v.score}`);
  out.push(`  形态分 ${v.patternScore > 0 ? '+' : ''}${v.patternScore} / 均线分 ${v.maScore > 0 ? '+' : ''}${v.maScore} / 趋势分 ${v.trendScore > 0 ? '+' : ''}${v.trendScore}`);
  out.push(`  看涨 ${v.bullCount} 个 · 看跌 ${v.bearCount} 个 · 中性 ${v.neutralCount} 个`);
  out.push('');
  out.push(`  ${strip(v.advice)}`);
  out.push('────────────────────────────────────────────────────────────');
  out.push(`  道氏三级趋势   长期(120日) ${NM[d.trend.long.verdict] || d.trend.long.verdict}`);
  out.push(`                 中期(60日)  ${NM[d.trend.mid.verdict] || d.trend.mid.verdict}`);
  out.push(`                 短期(20日)  ${NM[d.trend.short.verdict] || d.trend.short.verdict}`);
  out.push('');
  const ma = {};
  ['m5', 'm10', 'm20', 'm60'].forEach(k => { ma[k] = v.ma[k] == null ? '—' : +v.ma[k].toFixed(2); });
  out.push(`  均线           MA5 ${ma.m5} / MA10 ${ma.m10} / MA20 ${ma.m20} / MA60 ${ma.m60}`);
  out.push(`  排列           ${v.maAlign}     量比(5/20) ${v.volRatio}`);
  out.push('');
  out.push('  【关键价位】');
  (d.levels.resistance || []).slice(0, 3).forEach(x =>
    out.push(`     压力 ${pad((+x.price.toFixed(2)), 10)} +${x.dist.toFixed(2)}%   触碰 ${x.touches} 次   最近 ${x.lastDate}`));
  (d.levels.support || []).slice(0, 3).forEach(x =>
    out.push(`     支撑 ${pad((+x.price.toFixed(2)), 10)} ${x.dist.toFixed(2)}%   触碰 ${x.touches} 次   最近 ${x.lastDate}`));
  if (v.rr != null) out.push(`     盈亏比 ${v.rr}（上方空间 / 下方风险）`);
  out.push('────────────────────────────────────────────────────────────');
  const ps = (top ? d.patterns.slice(0, top) : d.patterns);
  out.push(`  【识别到的形态】${ps.length} 个`);
  if (!ps.length) out.push('     （近 12 根 K 线内未匹配到高置信度形态）');
  ps.forEach(p => {
    out.push('');
    out.push(`     ${ARROW[p.dir] || p.dir}  ${p.name}  ${p.en ? '(' + p.en + ')' : ''}   置信度 ${p.conf}   ${p.date}`);
    if (p.note) out.push(`        形态：${strip(p.note)}`);
    if (p.buy) out.push(`        买点：${strip(p.buy)}`);
    if (p.sell) out.push(`        卖点：${strip(p.sell)}`);
    if (p.stop) out.push(`        止损：${strip(p.stop)}`);
    if (p.target) out.push(`        目标：${strip(p.target)}`);
    if (p.vol_note) out.push(`        量能：${strip(p.vol_note)}`);
  });
  out.push('════════════════════════════════════════════════════════════');
  return out.join('\n');
}

(async () => {
  if (!args.length || flags.has('-h') || flags.has('--help')) {
    console.log(`用法: node scripts/analyze.js <股票代码|名称> [...] [选项]
选项:
  -n <数字>      K线根数，默认 250（至少 180）
  --top <数字>   只显示置信度最高的 N 个形态
  --json         输出完整 JSON（含K线与指标，可管道处理）
示例:
  node scripts/analyze.js 600519
  node scripts/analyze.js 00700 AAPL
  node scripts/analyze.js 招商银行 -n 120 --top 3`);
    process.exit(0);
  }
  const n = parseInt(get('-n', '250'), 10);
  const top = get('--top', '') ? parseInt(get('--top', '0'), 10) : 0;

  if (flags.has('--json')) {
    const all = [];
    for (const raw of args) {
      let symbol = raw;
      if (!/^(sh|sz|bj|hk|us)/i.test(raw)) symbol = (await ds.resolve(raw)).symbol;
      all.push(await A.analyze(symbol, n, { noCache: true }));
    }
    console.log(JSON.stringify(all.length === 1 ? all[0] : all, null, 2));
    return;
  }

  for (const raw of args) {
    try {
      console.log(await report(raw, n, top));
    } catch (e) {
      console.log(`\n  ${raw} 诊断失败：${e.message}\n`);
    }
  }
})();
