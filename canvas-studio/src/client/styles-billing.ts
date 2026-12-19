/**
 * 订阅与积分全屏页样式（2026-12-11 复刻交互稿 `docs/ui-billing-redesign-2026-12-11.html`）。
 *
 * 为什么独立成文件：`styles.ts` 在文件行数棘轮白名单上（「只准减不准增」），
 * 本轮是整页重做，新增规则量远超零散补丁 —— 按 `styles-audio.ts` 的先例落新文件，
 * 由 `BillingPage` 首次加载时注入（幂等）。
 *
 * 三条纪律（与 `BillingPage.tsx` 头注释同源）：
 * 1. 只用语义令牌（`--dsw-alias-*` + 品牌命名空间 `--cs-*`），不写十六进制与 rgb 字面量
 *    —— 明暗主题与品牌预设自动成立；
 * 2. 不写 CSS 动效（项目动效纪律：全仓动效只走 develop / advance / yield 三语义）；
 * 3. 选中态同时给**描边 + 勾选圆点**，色觉弱也能分辨。
 */
const BILLING_STYLES = `
/* ── 全屏壳（沿用资产库全屏页的形态：盖住三栏、显式关闭）────────────────── */
.csBillOverlay {
  position: fixed;
  inset: 0;
  z-index: 90;
  display: flex;
  flex-direction: column;
  background: var(--dsw-alias-bg-base);
  color: var(--dsw-alias-label-primary);
}
.csBillBar {
  display: flex;
  align-items: center;
  gap: 14px;
  height: 60px;
  padding: 0 24px;
  border-bottom: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-layer-1);
}
.csBillTitle {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  letter-spacing: .01em;
  line-height: 1.2;
}
.csBillStamp {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 3px;
  font-size: 10.5px;
  color: var(--dsw-alias-label-tertiary);
  font-variant-numeric: tabular-nums;
}
.csBillBarActions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
}
.csBillBody {
  flex: 1 1 auto;
  overflow-y: auto;
  padding: 20px 28px 52px;
  display: flex;
  flex-direction: column;
  gap: 18px;
  max-width: 1180px;
  width: 100%;
  margin: 0 auto;
}

/* ── 按钮 ──────────────────────────────────────────────────────────────── */
.csBillBtn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  font: inherit;
  height: 30px;
  padding: 0 14px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: var(--cs-radius-md, 8px);
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-primary);
  font-size: 12.5px;
  cursor: pointer;
  white-space: nowrap;
}
.csBillBtn:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover);
}
.csBillBtn:disabled {
  opacity: .55;
  cursor: default;
}
.csBillBtnGhost {
  background: transparent;
}
/* 行内小按钮（横幅里的「刷新状态」「知道了」）：不撑高横幅。 */
.csBillBtnInline {
  height: 24px;
  padding: 0 10px;
  font-size: 12px;
}
.csBillBtnPrimary {
  border: 0;
  background: linear-gradient(180deg, var(--cs-accent-strong, var(--cs-accent)), var(--cs-accent, var(--dsw-alias-label-primary)));
  color: var(--cs-accent-contrast, #fff);
  font-weight: 600;
}
/* 主按钮悬停保持 accent 实底：通用 .csBillBtn:hover 的浅灰底配白字会读不清。 */
.csBillBtnPrimary:hover:not(:disabled) {
  background: linear-gradient(180deg, var(--cs-accent, var(--dsw-alias-label-primary)), var(--cs-accent-strong, var(--cs-accent)));
}

/* ── 横幅：一条只表达一件事，优先级在组件里排好（不做堆叠滚动）──────────── */
.csBillNotice {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  padding: 9px 12px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: var(--cs-radius-md, 8px);
  background: var(--dsw-alias-bg-layer-1);
  font-size: 12.5px;
  color: var(--dsw-alias-label-secondary);
}
.csBillNoticeWarn {
  border-color: color-mix(in srgb, var(--cs-warn, #d08700) 45%, transparent);
  color: var(--dsw-alias-label-primary);
}
.csBillNoticePending {
  border-color: color-mix(in srgb, var(--cs-accent, #6d5efc) 45%, transparent);
  color: var(--dsw-alias-label-primary);
}
.csBillPendingActions {
  display: flex;
  gap: 6px;
  margin-left: auto;
}

/* ── 区块骨架 ──────────────────────────────────────────────────────────── */
.csBillSection {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.csBillSectionTitle {
  margin: 0;
  font-size: 12px;
  font-weight: 600;
  letter-spacing: .04em;
  color: var(--dsw-alias-label-secondary);
}
.csBillPill {
  padding: 1px 7px;
  border-radius: 999px;
  border: 1px solid var(--dsw-alias-border-l2);
  font-size: 10.5px;
  font-weight: 500;
  color: var(--dsw-alias-label-secondary);
}
.csBillPillActive {
  border-color: color-mix(in srgb, var(--cs-accent, #6d5efc) 55%, transparent);
  color: var(--cs-accent, var(--dsw-alias-label-primary));
}
.csBillHint {
  margin: 4px 0 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--dsw-alias-label-tertiary);
}
.csBillFoot {
  margin: 4px 0 0;
  font-size: 11.5px;
  line-height: 1.6;
  color: var(--dsw-alias-label-tertiary);
}

/* ── 顶栏品牌区 ─────────────────────────────────────────────────────────── */
.csBillBrand {
  display: flex;
  align-items: center;
  gap: 11px;
  min-width: 0;
}
.csBillBrandMark {
  width: 30px;
  height: 30px;
  border-radius: 10px;
  display: grid;
  place-items: center;
  flex: none;
  color: var(--dsw-alias-bg-layer-1);
  background: linear-gradient(140deg,
    color-mix(in srgb, var(--cs-accent) 72%, var(--cs-teal)),
    var(--cs-accent) 62%,
    color-mix(in srgb, var(--cs-accent) 58%, var(--cs-teal)));
  box-shadow:
    0 6px 18px color-mix(in srgb, var(--cs-accent) 28%, transparent),
    inset 0 1px 0 color-mix(in srgb, var(--dsw-alias-bg-layer-1) 28%, transparent);
}
.csBillBrandMark .csBillIcon {
  width: 17px;
  height: 17px;
}
.csBillLiveDot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--dsw-alias-state-success-primary);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--dsw-alias-state-success-primary) 12%, transparent);
}
.csBillIconBtn {
  width: 32px;
  height: 32px;
  border-radius: 9px;
  display: inline-grid;
  place-items: center;
  border: 1px solid transparent;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  cursor: pointer;
}
.csBillIconBtn:hover {
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-primary);
}

/* 图标基座：描边型 24 格（交互稿的 symbol 口径）。 */
.csBillIcon {
  width: 16px;
  height: 16px;
  flex: none;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}

/* ── 第一屏：积分总览 + 当前订阅（并排，不滚动即可见）──────────────────── */
.csBillHero {
  display: grid;
  grid-template-columns: minmax(0, 1.5fr) minmax(300px, .82fr);
  gap: 16px;
}
.csBillBalanceCard {
  position: relative;
  overflow: hidden;
  min-height: 214px;
  padding: 20px 22px 16px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 20px;
  display: flex;
  flex-direction: column;
  background: linear-gradient(150deg,
    color-mix(in srgb, var(--cs-accent) 10%, var(--dsw-alias-bg-layer-1)) 0%,
    var(--dsw-alias-bg-layer-1) 54%,
    var(--dsw-alias-bg-layer-1) 100%);
  box-shadow: 0 18px 44px color-mix(in srgb, var(--dsw-alias-bg-base) 26%, transparent);
}
.csBillBalanceCard::before {
  content: '';
  position: absolute;
  width: 460px;
  height: 460px;
  right: -170px;
  top: -250px;
  pointer-events: none;
  background: radial-gradient(circle, color-mix(in srgb, var(--cs-accent) 30%, transparent), transparent 64%);
}
.csBillBalanceCard::after {
  content: '';
  position: absolute;
  inset: 0;
  pointer-events: none;
  background: radial-gradient(620px 210px at 12% 125%, color-mix(in srgb, var(--cs-teal) 10%, transparent), transparent 62%);
}
.csBillBalanceCard > * {
  position: relative;
  z-index: 1;
}
.csBillBalanceHead {
  display: flex;
  align-items: flex-start;
  gap: 16px;
}
.csBillEyebrow {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11.5px;
  font-weight: 500;
  letter-spacing: .02em;
  color: var(--dsw-alias-label-secondary);
}
.csBillInfo {
  display: inline-grid;
  place-items: center;
  color: var(--dsw-alias-label-tertiary);
  cursor: help;
}
.csBillInfo .csBillIcon {
  width: 14px;
  height: 14px;
}
.csBillAmount {
  display: flex;
  align-items: baseline;
  gap: 9px;
  margin-top: 5px;
}
.csBillAmount strong {
  font-size: 50px;
  line-height: 1.02;
  font-weight: 650;
  letter-spacing: -.035em;
  font-variant-numeric: tabular-nums;
  background: linear-gradient(180deg,
    var(--dsw-alias-label-primary) 18%,
    color-mix(in srgb, var(--cs-accent) 45%, var(--dsw-alias-label-primary)) 145%);
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
}
.csBillAmount span {
  font-size: 12px;
  color: var(--dsw-alias-label-tertiary);
}
.csBillBadge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-left: auto;
  margin-top: 2px;
  padding: 5px 9px;
  border-radius: 999px;
  font-size: 10.5px;
  white-space: nowrap;
  color: var(--dsw-alias-state-success-primary);
  background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 9%, transparent);
  border: 1px solid color-mix(in srgb, var(--dsw-alias-state-success-primary) 18%, transparent);
}
.csBillBadge::before {
  content: '';
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: currentColor;
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--dsw-alias-state-success-primary) 12%, transparent);
}
.csBillBadgeWarn {
  color: var(--dsw-alias-state-warn-primary);
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 10%, transparent);
  border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 20%, transparent);
}
.csBillBadgeWarn::before {
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--dsw-alias-state-warn-primary) 12%, transparent);
}
.csBillChips {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: 11px;
}
.csBillChip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 26px;
  padding: 0 10px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--dsw-alias-label-primary) 4%, transparent);
  border: 1px solid var(--dsw-alias-border-l2);
  font-size: 11.5px;
  color: var(--dsw-alias-label-secondary);
  font-variant-numeric: tabular-nums;
}
.csBillChip .csBillIcon {
  width: 13px;
  height: 13px;
  color: var(--dsw-alias-label-tertiary);
}
.csBillChip b {
  color: var(--dsw-alias-label-primary);
  font-weight: 600;
}
.csBillChipAmber {
  color: var(--dsw-alias-state-warn-primary);
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 9%, transparent);
  border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 18%, transparent);
}
.csBillChipAmber .csBillIcon,
.csBillChipAmber b {
  color: var(--dsw-alias-state-warn-primary);
}
.csBillWalletSub {
  display: flex;
  align-items: center;
  gap: 9px;
  flex-wrap: wrap;
  margin-top: auto;
  padding-top: 13px;
  border-top: 1px solid var(--dsw-alias-border-l2);
  font-size: 11.5px;
  color: var(--dsw-alias-label-tertiary);
}
.csBillPlanChip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--dsw-alias-label-secondary);
}
.csBillPlanChip .csBillIcon {
  color: var(--cs-accent);
}
.csBillPlanChip b {
  color: var(--dsw-alias-label-primary);
  font-weight: 600;
}
.csBillWalletSubText b {
  color: var(--dsw-alias-label-secondary);
  font-weight: 500;
}
.csBillLink {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0;
  border: 0;
  background: none;
  font: inherit;
  font-size: 12px;
  cursor: pointer;
  color: color-mix(in srgb, var(--cs-accent) 82%, var(--dsw-alias-label-primary));
}
.csBillLink .csBillIcon {
  width: 13px;
  height: 13px;
}
.csBillLink:disabled {
  opacity: .5;
  cursor: default;
}
.csBillSubPanel {
  min-height: 214px;
  display: flex;
  flex-direction: column;
  padding: 19px 21px 17px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 20px;
  background: linear-gradient(160deg, var(--dsw-alias-bg-layer-2), var(--dsw-alias-bg-layer-1));
}
.csBillSubTop {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.csBillSubName {
  display: flex;
  align-items: baseline;
  gap: 8px;
  margin-top: 4px;
  font-size: 23px;
  font-weight: 650;
  letter-spacing: -.02em;
}
.csBillSubPrice {
  font-size: 11px;
  font-weight: 400;
  letter-spacing: 0;
  color: var(--dsw-alias-label-tertiary);
}
.csBillSubList {
  list-style: none;
  margin: 13px 0 14px;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
  font-size: 12px;
  color: var(--dsw-alias-label-secondary);
}
.csBillSubList li {
  display: flex;
  align-items: center;
  gap: 8px;
}
.csBillSubList .csBillIcon {
  width: 14px;
  height: 14px;
  color: color-mix(in srgb, var(--cs-accent) 78%, var(--dsw-alias-label-primary));
}
.csBillSubList b {
  color: var(--dsw-alias-label-primary);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.csBillSubActions {
  display: flex;
  gap: 8px;
  margin-top: auto;
}
.csBillSubActions .csBillBtn {
  flex: 1 1 0;
}

/* ── 区块标题与工具条 ──────────────────────────────────────────────────── */
.csBillSectionHead {
  display: flex;
  align-items: flex-end;
  gap: 16px;
  flex-wrap: wrap;
}
.csBillSectionSub {
  margin: 4px 0 0;
  font-size: 11.5px;
  color: var(--dsw-alias-label-tertiary);
}
.csBillTools {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-left: auto;
}
.csBillMiniNote {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 10.5px;
  color: var(--dsw-alias-label-tertiary);
}
.csBillMiniNote .csBillIcon {
  width: 13px;
  height: 13px;
  color: color-mix(in srgb, var(--dsw-alias-state-success-primary) 70%, var(--dsw-alias-label-tertiary));
}

/* 页签（购买类型 / 流水筛选共用一套「分段」形态）。 */
.csBillTabs {
  display: inline-flex;
  gap: 2px;
  padding: 3px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 10px;
  background: color-mix(in srgb, var(--dsw-alias-label-primary) 4%, transparent);
}
.csBillTab {
  height: 27px;
  padding: 0 13px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--dsw-alias-label-tertiary);
  font: inherit;
  font-size: 11.5px;
  cursor: pointer;
  white-space: nowrap;
}
.csBillTab:hover:not([aria-selected='true']) {
  color: var(--dsw-alias-label-secondary);
}
.csBillTab[aria-selected='true'] {
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-primary);
  font-weight: 600;
  box-shadow:
    inset 0 1px 0 color-mix(in srgb, var(--dsw-alias-label-primary) 6%, transparent),
    0 2px 8px color-mix(in srgb, var(--dsw-alias-bg-base) 30%, transparent);
}
.csBillFilters {
  display: inline-flex;
  gap: 2px;
  padding: 3px;
  border-radius: 10px;
  background: color-mix(in srgb, var(--dsw-alias-label-primary) 3.5%, transparent);
  border: 1px solid var(--dsw-alias-border-l2);
}
.csBillFilter {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 26px;
  padding: 0 9px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--dsw-alias-label-tertiary);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
  white-space: nowrap;
}
.csBillFilter:hover {
  color: var(--dsw-alias-label-secondary);
}
.csBillFilter[aria-selected='true'] {
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-primary);
}
.csBillFilterCount {
  font-size: 9.5px;
  color: var(--dsw-alias-label-tertiary);
  font-variant-numeric: tabular-nums;
}
.csBillFilter[aria-selected='true'] .csBillFilterCount {
  color: color-mix(in srgb, var(--cs-accent) 72%, var(--dsw-alias-label-primary));
}

/* ── 周期条 ────────────────────────────────────────────────────────────── */
.csBillCycleRow {
  display: flex;
  align-items: center;
  gap: 14px;
  flex-wrap: wrap;
}
.csBillCycles {
  display: inline-flex;
  gap: 2px;
  padding: 3px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 11px;
  background: color-mix(in srgb, var(--dsw-alias-label-primary) 3.5%, transparent);
}
.csBillCycle {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 30px;
  padding: 0 12px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--dsw-alias-label-tertiary);
  font: inherit;
  font-size: 11.5px;
  cursor: pointer;
  white-space: nowrap;
}
.csBillCycle:hover {
  color: var(--dsw-alias-label-secondary);
}
.csBillCycle[aria-checked='true'] {
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-primary);
  font-weight: 600;
  box-shadow:
    inset 0 1px 0 color-mix(in srgb, var(--dsw-alias-label-primary) 6%, transparent),
    0 2px 8px color-mix(in srgb, var(--dsw-alias-bg-base) 30%, transparent);
}
.csBillCycleNote {
  font-size: 10.5px;
  color: var(--dsw-alias-label-tertiary);
}

/* ── 商品卡 ────────────────────────────────────────────────────────────── */
.csBillGrid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
  gap: 12px;
  align-items: stretch;
}
.csBillCard {
  position: relative;
  overflow: hidden;
  text-align: left;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 16px 16px 15px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 15px;
  color: var(--dsw-alias-label-primary);
  cursor: pointer;
  background: linear-gradient(170deg,
    color-mix(in srgb, var(--dsw-alias-label-primary) 3.8%, transparent),
    color-mix(in srgb, var(--dsw-alias-label-primary) 1.2%, transparent));
}
.csBillCard:hover {
  border-color: color-mix(in srgb, var(--dsw-alias-label-primary) 18%, transparent);
}
.csBillCard.is-selected {
  border-color: color-mix(in srgb, var(--cs-accent) 68%, transparent);
  background: linear-gradient(170deg,
    color-mix(in srgb, var(--cs-accent) 14%, transparent),
    color-mix(in srgb, var(--cs-accent) 3%, transparent));
  box-shadow:
    0 0 0 1px color-mix(in srgb, var(--cs-accent) 20%, transparent),
    0 18px 40px color-mix(in srgb, var(--cs-accent) 16%, transparent);
}
.csBillCard.is-current {
  cursor: default;
  opacity: .78;
}
.csBillCard.is-current:hover {
  border-color: var(--dsw-alias-border-l2);
}
.csBillCard.is-locked {
  cursor: not-allowed;
}
.csBillCardHead {
  display: flex;
  align-items: center;
  /* P2：英文状态胶囊最长「Subscription active」约 4.5× 中文，允许整组换行，
     否则 nowrap 的 .csBillTag 会挤掉套餐名（卡片 overflow:hidden 会直接裁掉）。 */
  flex-wrap: wrap;
  gap: 8px;
  min-height: 18px;
}
.csBillCardName {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--dsw-alias-label-secondary);
}
.csBillCardTags {
  margin-left: auto;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 6px;
}
.csBillTag {
  padding: 2px 7px;
  border-radius: 6px;
  font-size: 10px;
  font-weight: 500;
  white-space: nowrap;
  color: var(--dsw-alias-label-secondary);
  background: color-mix(in srgb, var(--dsw-alias-label-primary) 7%, transparent);
  border: 1px solid var(--dsw-alias-border-l2);
}
.csBillTagAccent {
  color: color-mix(in srgb, var(--cs-accent) 78%, var(--dsw-alias-label-primary));
  background: color-mix(in srgb, var(--cs-accent) 15%, transparent);
  border-color: color-mix(in srgb, var(--cs-accent) 23%, transparent);
}
.csBillPick {
  flex: none;
  width: 19px;
  height: 19px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  border: 1px solid var(--dsw-alias-border-l2);
  color: transparent;
}
.csBillPick .csBillIcon {
  width: 12px;
  height: 12px;
  stroke-width: 2.6;
}
.csBillCard.is-selected .csBillPick {
  background: var(--cs-accent);
  border-color: var(--cs-accent);
  color: var(--dsw-alias-bg-layer-1);
}
.csBillCardCredits {
  font-size: 27px;
  line-height: 1.1;
  font-weight: 650;
  letter-spacing: -.025em;
  font-variant-numeric: tabular-nums;
}
.csBillCardCredits span {
  margin-left: 5px;
  font-size: 11px;
  font-weight: 400;
  letter-spacing: 0;
  color: var(--dsw-alias-label-tertiary);
}
.csBillPrice {
  display: flex;
  align-items: baseline;
  gap: 6px;
  flex-wrap: wrap;
}
.csBillPrice strong {
  font-size: 18px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.csBillPrice span,
.csBillPriceUnit {
  font-size: 10.5px;
  color: var(--dsw-alias-label-tertiary);
}
.csBillFacts {
  margin: 3px 0 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 11px;
  line-height: 1.35;
  color: var(--dsw-alias-label-secondary);
}
.csBillFacts li {
  display: flex;
  align-items: flex-start;
  gap: 7px;
}
.csBillFacts li::before {
  content: '✓';
  flex: none;
  font-size: 11px;
  line-height: 1.35;
  color: color-mix(in srgb, var(--dsw-alias-state-success-primary) 80%, var(--dsw-alias-label-secondary));
}
.csBillBenefits {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  margin-top: 3px;
}
.csBillBenefits span {
  padding: 3px 7px;
  border-radius: 6px;
  background: color-mix(in srgb, var(--dsw-alias-label-primary) 4%, transparent);
  border: 1px solid var(--dsw-alias-border-l2);
  font-size: 10.5px;
  color: var(--dsw-alias-label-secondary);
}
.csBillCardFoot {
  margin-top: auto;
  padding-top: 10px;
  border-top: 1px solid color-mix(in srgb, var(--dsw-alias-label-primary) 6.5%, transparent);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 10.5px;
  color: var(--dsw-alias-label-tertiary);
}
.csBillCardFoot b {
  color: var(--dsw-alias-label-secondary);
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}

/* ── 结账条 ────────────────────────────────────────────────────────────── */
.csBillCheckout {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 13px 16px;
  border: 1px solid color-mix(in srgb, var(--cs-accent) 32%, transparent);
  border-radius: 15px;
  background:
    radial-gradient(420px 160px at 0% 0%, color-mix(in srgb, var(--cs-accent) 14%, transparent), transparent 70%),
    linear-gradient(165deg,
      color-mix(in srgb, var(--cs-accent) 8%, transparent),
      color-mix(in srgb, var(--dsw-alias-label-primary) 2%, transparent));
}
.csBillCheckoutInfo {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}
.csBillCheckoutLabel {
  font-size: 9.5px;
  letter-spacing: .1em;
  color: color-mix(in srgb, var(--cs-accent) 70%, var(--dsw-alias-label-secondary));
}
.csBillCheckoutName {
  font-size: 13.5px;
  font-weight: 600;
}
.csBillCheckoutMeta {
  font-size: 10.5px;
  color: var(--dsw-alias-label-tertiary);
}
.csBillCheckoutPrice {
  margin-left: auto;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 1px;
  white-space: nowrap;
}
.csBillCheckoutAmount {
  display: flex;
  align-items: baseline;
  gap: 6px;
  font-variant-numeric: tabular-nums;
}
.csBillCheckoutAmount strong {
  font-size: 26px;
  font-weight: 650;
  letter-spacing: -.02em;
}
.csBillCheckoutHint {
  font-size: 10px;
  color: color-mix(in srgb, var(--dsw-alias-state-success-primary) 82%, var(--dsw-alias-label-secondary));
}
.csBillCheckoutBtn {
  flex: none;
  min-width: 148px;
  height: 42px;
  padding: 0 18px;
  gap: 7px;
}

/* ── 支付结果横幅 ──────────────────────────────────────────────────────── */
.csBillBanner {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 12px 9px 14px;
  border: 1px solid color-mix(in srgb, var(--dsw-alias-state-success-primary) 24%, transparent);
  border-radius: 12px;
  background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 8%, transparent);
  font-size: 12.5px;
  color: var(--dsw-alias-label-primary);
}
.csBillBanner > .csBillIcon {
  color: var(--dsw-alias-state-success-primary);
}
.csBillBannerSpacer {
  margin-left: auto;
}
.csBillBannerClose {
  width: 24px;
  height: 24px;
  display: inline-grid;
  place-items: center;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--dsw-alias-label-tertiary);
  cursor: pointer;
}
.csBillBannerClose:hover {
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-interactive-bg-hover);
}
.csBillBannerClose .csBillIcon {
  width: 14px;
  height: 14px;
}

/* ── 流水表 ────────────────────────────────────────────────────────────── */
.csLedgerCard {
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 16px;
  background: color-mix(in srgb, var(--dsw-alias-label-primary) 1.6%, transparent);
  overflow: hidden;
}
.csLedgerHead,
.csLedgerRow {
  display: grid;
  grid-template-columns: 84px minmax(190px, 1fr) 132px 118px 24px;
  gap: 14px;
  align-items: center;
}
.csLedgerHead {
  padding: 9px 16px;
  background: color-mix(in srgb, var(--dsw-alias-label-primary) 1.4%, transparent);
  border-bottom: 1px solid var(--dsw-alias-border-l2);
  font-size: 10px;
  letter-spacing: .06em;
  color: var(--dsw-alias-label-tertiary);
}
.csLedgerRight {
  text-align: right;
}
.csLedgerDay {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 7px 16px;
  border-top: 1px solid var(--dsw-alias-border-l2);
  background: color-mix(in srgb, var(--dsw-alias-label-primary) 1.2%, transparent);
  font-size: 10.5px;
  color: var(--dsw-alias-label-tertiary);
}
.csLedgerDay:first-child {
  border-top: 0;
}
.csLedgerRow {
  width: 100%;
  margin: 0;
  padding: 10px 16px;
  border: 0;
  border-top: 1px solid var(--dsw-alias-border-l2);
  background: transparent;
  color: var(--dsw-alias-label-primary);
  text-align: left;
  font: inherit;
  cursor: pointer;
}
.csLedgerRow:hover {
  background: color-mix(in srgb, var(--dsw-alias-label-primary) 2.6%, transparent);
}
.csLedgerTime {
  font-size: 11.5px;
  color: var(--dsw-alias-label-tertiary);
  font-variant-numeric: tabular-nums;
}
.csLedgerType {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.csLedgerTypeIcon {
  width: 26px;
  height: 26px;
  border-radius: 8px;
  display: grid;
  place-items: center;
  flex: none;
  background: color-mix(in srgb, var(--dsw-alias-label-primary) 4.5%, transparent);
  color: var(--dsw-alias-label-secondary);
}
.csLedgerTypeIcon .csBillIcon {
  width: 14px;
  height: 14px;
}
.csLedgerTypeIcon[data-kind='commit'] {
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 9%, transparent);
  color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 72%, var(--dsw-alias-label-primary));
}
.csLedgerTypeIcon[data-kind='grant'] {
  background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 9%, transparent);
  color: var(--dsw-alias-state-success-primary);
}
.csLedgerTypeIcon[data-kind='hold'] {
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 9%, transparent);
  color: var(--dsw-alias-state-warn-primary);
}
.csLedgerTypeText {
  min-width: 0;
}
.csLedgerTypeLabel {
  display: block;
  font-size: 12px;
  font-weight: 500;
  line-height: 1.25;
}
.csLedgerTypeMeta {
  display: block;
  margin-top: 2px;
  font-size: 10px;
  color: var(--dsw-alias-label-tertiary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
/* 金额与余额必须等宽且右对齐：流水是拿来核对的，数字不能左右跳。 */
.csLedgerAmount {
  text-align: right;
  font-size: 12px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.csLedgerValue {
  color: var(--dsw-alias-label-primary);
}
.csLedgerValue[data-kind='commit'] {
  color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 78%, var(--dsw-alias-label-primary));
}
.csLedgerValue[data-kind='grant'] {
  color: var(--dsw-alias-state-success-primary);
}
/* 真扣钱 vs 只是占住额度：冻结用弱三级色，别让人把 hold 当成已花的钱。 */
.csLedgerValue[data-kind='hold'] {
  color: var(--dsw-alias-state-warn-primary);
  font-weight: 500;
}
.csLedgerValue[data-kind='release'] {
  color: var(--dsw-alias-label-tertiary);
  font-weight: 500;
}
.csLedgerBalance {
  font-size: 11.5px;
  font-weight: 400;
  color: var(--dsw-alias-label-tertiary);
}
.csLedgerChev {
  display: grid;
  place-items: center;
  color: var(--dsw-alias-label-tertiary);
}
.csLedgerChev .csBillIcon {
  width: 14px;
  height: 14px;
}
.csLedgerRow[aria-expanded='true'] .csLedgerChev {
  transform: rotate(180deg);
  color: var(--dsw-alias-label-secondary);
}
.csLedgerDetail {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px 26px;
  padding: 12px 16px 14px 42px;
  background: color-mix(in srgb, var(--dsw-alias-bg-base) 17%, transparent);
  border-top: 1px solid var(--dsw-alias-border-l2);
  font-size: 11.5px;
  color: var(--dsw-alias-label-secondary);
}
.csLedgerDetail > div {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.csLedgerDetail > div > span {
  font-size: 10px;
  letter-spacing: .04em;
  color: var(--dsw-alias-label-tertiary);
}
.csLedgerDetailWide {
  grid-column: 1 / -1;
}
.csBillLoadMore {
  align-self: center;
  height: 32px;
  padding: 0 16px;
}

/* ── 窄屏兜底 ──────────────────────────────────────────────────────────── */
@media (max-width: 960px) {
  .csBillHero {
    grid-template-columns: minmax(0, 1fr);
  }
}
@media (max-width: 720px) {
  .csBillPurchaseHead {
    flex-direction: column;
  }
  .csBillTools {
    margin-left: 0;
    flex-wrap: wrap;
  }
  .csBillCheckout {
    flex-wrap: wrap;
  }
  .csBillCheckoutInfo {
    flex: 1 1 100%;
  }
  .csBillCheckoutPrice {
    margin-left: 0;
    align-items: flex-start;
  }
  .csBillCheckoutBtn {
    margin-left: auto;
  }
  .csLedgerHead,
  .csLedgerRow {
    grid-template-columns: 56px minmax(120px, 1fr) 96px 84px 16px;
    gap: 8px;
  }
  .csLedgerDetail {
    grid-template-columns: 1fr;
    padding-left: 16px;
  }
}
`

let installed = false

/**
 * 注入订阅页样式（幂等；`BillingPage` 模块加载时调用）。
 *
 * 守卫要判 `createElement` 本身而不只是 `document` 存在：Loader 冒烟脚本给的
 * 假 `document` 只有 `addEventListener` / `visibilityState` 两个成员，只判
 * `typeof document === 'undefined'` 会在那里 TypeError（脚本 `verify-client-loader`
 * 的真实报错）。判能力而不是判对象，两种环境都成立。
 */
export function installBillingStyles(): void {
  if (installed) return
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return
  installed = true
  const element = document.createElement('style')
  element.setAttribute('data-plugin', 'canvas-studio-billing')
  element.textContent = BILLING_STYLES
  // 早期执行时 head 可能尚未解析出来：退到 documentElement，不让首屏裸样式。
  ;(document.head ?? document.documentElement).appendChild(element)
}
