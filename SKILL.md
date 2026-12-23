---
name: stock-trend-pattern
description: 输入股票代码或名称，自动抓取真实行情，做道氏理论三级趋势研判 + 84 个经典技术形态识别，输出结论、关键压力/支撑位、盈亏比，以及每个形态的买点/卖点/止损/目标。当用户给出股票标的并问"走势怎么样/该不该买/现在什么趋势/有什么形态"，或要求诊股、复盘、看K线形态、判断支撑压力时使用。支持 A股/港股/美股，零依赖、无需 API Key。
---

# 股票趋势与经典形态诊断

给一个股票标的，返回**趋势结论 + 形态清单 + 关键价位**。内核是道氏理论的三级趋势框架，叠加 84 个经典形态的自动识别（蜡烛图/反转/整理/缺口/趋势结构）。

## 快速开始

```bash
cd <skill-directory>

# 命令行诊股
node scripts/analyze.js 600519
node scripts/analyze.js 00700 AAPL 601318        # 多个标的
node scripts/analyze.js 招商银行 -n 120 --top 3  # 中文名、指定K线数、只看前 3 个形态
node scripts/analyze.js 600519 --json            # 完整 JSON（含K线与指标）

# 起 Web 服务（K线图 + 形态标注 + 84 形态教学库）
PORT=3000 node server.js     # 打开 http://localhost:3000
```

零依赖，Node >= 18，无需 API Key。

## 输入格式

| 输入 | 解析结果 |
|---|---|
| `600519` / `000001` / `300750` | 上交所 / 深交所 / 创业板 |
| `8xxxxx` / `4xxxxx` | 北交所 |
| `00700`（5 位） | 港股 |
| `AAPL` / `NVDA` / `TSLA` | 美股 |
| `苹果` / `招商银行` | 走搜索接口，返回候选 |

也接受带前缀的规范代码：`sh600519`、`hk00700`、`usAAPL.OQ`。

## 输出怎么读

**结论档位**（`verdict.stance`）——必须三个分项同向才给强信号：

| 档位 | 触发条件 |
|---|---|
| 看涨 / 看跌 | 形态分、均线分、趋势分同向，且综合分绝对值 ≥ 5 |
| 偏多 / 偏空 | 三者同向，综合分绝对值 ≥ 2 |
| 震荡偏多 / 震荡偏空 | 分项不一致，综合分绝对值 ≥ 1.5 |
| 震荡 / 方向不明 | 其余 |

- **形态分**：命中的形态按方向（看涨 +1 / 看跌 −1）乘以置信度/22 累加，钳制在 ±10
- **均线分**：完美多头 +3 / 完全空头 −3 / 偏多 +1.5 / 偏空 −1.5，再看现价在 MA20 上下 ±0.5
- **趋势分**：长期(120日)×2 + 中期(60日)×1.6 + 短期(20日)×1.2，单级取值 上升 +1 / 上升转弱 +0.4 / 横盘 0 / 下降企稳 −0.4 / 下降 −1

**关键价位**由枢轴点（fractal）聚类得到，带触碰次数、最近触及日期、距现价百分比；`rr` = 上方空间 / 下方风险。

## 方法论要点（写结论时必须带上）

1. **形态的位置比形态本身更重要。** 同样是头肩顶，出现在长期上升趋势末端是转势，出现在下降中途的次级反弹里只是反弹结束。页面/CLI 输出的道氏三级趋势就是用来做这层过滤的。
2. **置信度是几何匹配度，不是胜率。** 它衡量"这段行情在多大程度上符合形态定义"，不代表后续涨跌概率。
3. **道氏理论是跟随型工具，不做预测。** 它只在趋势已经形成后确认，必然滞后于拐点。
4. **三个分项不同向 = 震荡**，此时降低预期、区间操作，不要在震荡市里按趋势压下注。
5. 输出仅供参考，不构成投资建议。

## 目录结构

```
SKILL.md              本文件
server.js             零依赖 HTTP 服务（/api/analyze · /api/search · /api/patterns · 静态前端）
public/index.html     Web 前端：K线 + 指标 + 形态标注 + 84 形态教学库
lib/datasource.js     行情抓取（腾讯 ifzq/web.ifzq 主备 + 新浪 A股兜底 + smartbox 搜索）
lib/indicators.js     MA/MACD/RSI/KDJ/BOLL/OBV/量能/枢轴点/支撑压力聚类/道氏三级趋势
lib/recognize.js      形态识别引擎（18 类检测规则 + 互斥表）
lib/advice.js         把形态库里的"教学示例价位"等比换算到真实个股价格区间
lib/analyze.js        诊股核心：行情 → 指标 → 形态 → 研判（server 与 CLI 共用）
data/patterns.json    84 个形态：示例K线、ABCD 结构点、买卖点、止损、目标、量能、识别规则
scripts/analyze.js    命令行入口
references/catalog.md 84 形态速查表
```

## 数据源与限制

- **行情**：腾讯 `ifzq.gtimg.cn`（A股/港股/美股全覆盖）→ `web.ifzq.gtimg.cn`（备份）→ 新浪（仅 A 股兜底）。
- **名称**：`qt.gtimg.cn` 主，`hq.sinajs.cn`（GBK）兜底。
- 数据是**日线**，非实时；A股/港股/美股均覆盖，最新一根通常到最近交易日。
- 港美股只走腾讯源，若腾讯不可用会明确报"暂时取不到该港/美股的数据"，不要伪装成无形态。
- 无形态也是有效结论：「无形态 = 无趋势，多看少动」。

## 扩展形态

在 `data/patterns.json` 追加一条即可，字段：

```jsonc
{
  "id": "my_pattern", "name": "我的形态", "en": "My Pattern",
  "cat": "candle|top|bottom|cont|gap|trend", "dir": "bull|bear|neutral", "tag": "一句话定义",
  "candles": [[o,h,l,c,v], ...],        // 示例K线（教学图解 + 价位换算基准）
  "pts": [{"k": 18, "p": 118, "label": "A", "d": "说明", "side": "top|bottom"}],
  "lines": [...], "marks": [...], "meas": "...",
  "steps": ["怎么看出来 1", "2", ...],
  "buy": "...", "sell": "...", "stop": "...", "target": "...", "vol_note": "...",
  "detect": { "type": "single|two|multi|gap|island|hs|double|...", ... }
}
```

`detect.type` 决定交给 `lib/recognize.js` 里的哪个求值器；`detect: null` 表示只做教学、不参与自动识别。新增形态后跑 `node scripts/analyze.js 600519` 确认不报错。

若两个形态会同时命中同一形状（如钻石顶/钻石底），在 `lib/recognize.js` 的 `MUTEX` 数组里加一对 id。


---

📡 daily picks: [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
