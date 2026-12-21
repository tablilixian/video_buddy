# 2026-12-21 通用重写模板（6 份）· 出帧与版面体检证据

> 产物：`scripts/code-video-snapshots.mjs --only rewritten` 生成（headless Chrome + CDP，CSS 动画按 `currentTime` seek）。
> 每份模板一张 2×2 审片图（4 个时刻），`frames/` 下是原尺寸单帧。
> 这些模板是**按结构重写**的（版式思路取自通用科普画面，HTML/CSS 与样例数据全部本仓自写，不含任何第三方代码与素材）。

## 复现

```bash
cd canvas-studio
node scripts/code-video-snapshots.mjs --only rewritten \
  --out docs/evidence/code-video-templates-2026-12-21-rewritten
```

脚本同时跑**版面体检**（量每个自带文字元素的 `client rect`，超出画幅即失败并以退出码 1 报错）。

## 这一轮体检抓到的两个真缺陷（静态预检全绿都没抓到）

| 模板 | 症状 | 根因 | 修法 |
|---|---|---|---|
| `rewritten-chart-bar` | 第 4 根柱子的「73%」右半截被画幅裁掉 | `.plot` 里用绝对定位 + 手写 `left` 偏移，`.c4 { left: 1620px }` 把第 4 列顶到 x=1740，列宽 260 → 右边缘 2000 > 1920 | 改用 flex `justify-content: space-between` 均分，`.c1–.c4` 只留 `order` 标顺序 |
| `rewritten-steps` | 第 3 步整块飞出画幅（正文标题、编号圆点全看不见）；第 2 个箭头压在第 2 步的编号圆点上 | `.flow` 是 flex 容器（`.step` 已被 flex 排过一遍），`.step` 又是 `position: relative` + `left` 偏移 → 位移双倍，第 3 步落到 x=2430 | 容器去掉 flex，`.step` 改绝对定位；箭头收窄到 86px，只占两列之间的空档 |

体检输出（复现时把旧版布局临时换回去即可复现）：

```
版面体检失败（文字被画幅裁掉 / 元素飞出画幅）：
  · rewritten-chart-bar → span.val「73%」 右溢出 6px（rect 1814,359,1926,434）
  · rewritten-steps → span.num「3」 右溢出 606px（rect 2430,330,2526,426）
```

## 结论

- 6 份模板版面体检 **0 条**问题，静态预检 error 0 / warning 0（`tests/code-video-templates.test.mjs`）。
- 提醒：**静态预检看不见版面**。源码级规则全绿 ≠ 画面成立——排版必须出帧看，且要看 rect，不只看眼缘。
- 由此新增的硬约束：模板排版**不用手写 `left` 偏移**（偏移算错就飞出画幅），优先 flex 均分 / 网格 / 绝对定位三选一，别混用。
