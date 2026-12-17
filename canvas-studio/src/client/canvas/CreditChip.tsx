/**
 * 预估积分读数（三个输入卡底栏 + 卡面「重新生成」共用的唯一渲染点）。
 *
 * ## 为什么做成组件
 *
 * 改造前三个形态各算一套（`CREDIT_ESTIMATE` 表 / `creditRows` 前端公式 /
 * `creditCostOf` 字数公式），三处口径互不相同且都与后端实价无关 ——
 * 实测最大偏差 −49%（15s 视频报 46、实扣 90）。现在三处只喂参数，读数只在这里
 * 生成：口径只有一份，改价只改后端。
 *
 * ## 三态怎么显示（不装精确）
 *
 * | 情况 | 读数 | 语义 |
 * |---|---|---|
 * | 在飞、无旧值 | `…` | 正在问服务端 |
 * | 服务端报价 | `30` / `21` | 服务端原值，**整数展示** |
 * | 价目表兜底（B2） | `约 90`（标灰） | quote 不可用，本地按采样价推算 |
 * | 同一组参数的旧报价 | `约 30`（标灰） | 上次成功的数，仅供参考 |
 * | 没有任何数 | `—` | 不知道，不猜 |
 *
 * 「约」不只是文案：它是**唯一**允许出现「不精确数字」的形态。价目表兜底与过期
 * 缓存都走这一档，绝不允许把推算值渲染成精确值。
 *
 * ## 整数展示（2026-12-14 用户口径：跟视频一致，取整数）
 *
 * 报价原值是 4 位小数（图片按面积：720P 16:9 = 21.1354），视频恰好都是整数（6 分/秒
 * × 整秒）—— 同一行读数因此长成两种样子。积分一律走 {@link formatCredits}
 * （**截断**、千分位），与余额、实扣、订阅页同一把尺：显示值不超过真实值，用户看到
 * `21` 一定花得出去。**不在这里写 toFixed / Math.round** —— 那正是「两处数字不一致」
 * 的老坑（`account-format.ts` 调用纪律）。
 *
 * 明细行例外：拆解数要能相加对得上，保留服务端原始精度（视频侧本来就是整数，
 * 图片侧目前没有明细弹层）。合计与明细精度不同时，脚注会说明。
 */
import type { ReactElement } from 'react'
import { useSyncExternalStore } from 'react'
import { formatCredits } from '../../account-format.js'
import type { CreditBreakdownLine, CreditPriceSource, CreditQuoteParams } from '../../contracts/account.js'
import { getCreditsState, subscribeCredits } from '../credits-store.js'
import { formatQuoteCredits, useCreditQuote } from '../use-credit-quote.js'
import { useStudioUi } from '../studio-locale.js'

export interface CreditChipProps {
  /** 报价参数；`null` = 当前没有可报的东西（读数显示 `—`）。 */
  params: CreditQuoteParams | null
  /** 追在原 title 之后的说明（如「时长与清晰度会另行结算」这类口径注记）。 */
  hint?: string
}

interface CreditChipReading {
  shown: string
  stale: boolean
  title: string
  /** 逐行拆解；null = 没有可信拆解（表缺失/后端改价时不硬凑）。 */
  lines: readonly CreditBreakdownLine[] | null
  source: CreditPriceSource | null
  tableAgeDays: number | null
}

/** 预估读数（渲染 + title 文案）的唯一实现，两种壳子共用。 */
function useCreditChipReading(params: CreditQuoteParams | null, hint: string | undefined): CreditChipReading {
  const { t } = useStudioUi()
  const quote = useCreditQuote(params)
  // 预估与余额同屏：用户真正的决策依据是「花得起吗」，不是单个数字。
  // 余额走 credits-store（Host 的 TTL 由它自己判），这里只读快照。
  const creditsState = useSyncExternalStore(subscribeCredits, getCreditsState, getCreditsState)
  const available = creditsState.view?.balance?.available_balance ?? null

  // 读数与余额同尺：整数、截断（`formatCredits`），这里不许出现小数位。
  const shown = quote.status === 'loading'
    ? '…'
    : quote.credits === null
      ? '—'
      : `${quote.stale ? t('creditApproxPrefix') : ''}${formatCredits(quote.credits)}`

  const parts: string[] = []
  if (quote.status === 'loading') {
    parts.push(t('creditTitleLoading'))
  } else if (quote.credits !== null && quote.source === 'table') {
    // 兜底值：说清「这是本地算的」，并给出表龄 —— 「约 90」配「3 天前采样」
    // 与配「两个月前采样」是两种可信度。
    parts.push(t('creditTitleTableEstimate', { credits: formatCredits(quote.credits) }))
    if (quote.tableAgeDays !== null) parts.push(t('creditTitleTableAge', { days: quote.tableAgeDays }))
  } else if (quote.credits !== null && !quote.stale) {
    // 报价已取整展示 ⇒ 不再写「与实扣一分不差」（那是原值口径）；差额来自取整，说明清楚。
    parts.push(t('creditTitleServerQuote', { credits: formatCredits(quote.credits) }))
  } else if (quote.credits !== null) {
    parts.push(t('creditTitleStaleQuote', { credits: formatCredits(quote.credits) }))
  } else {
    parts.push(t('creditTitleUnavailable'))
  }
  if (available !== null) parts.push(t('creditTitleAvailable', { credits: formatCredits(available) }))
  if (quote.error !== null) parts.push(t('creditTitleError', { error: quote.error }))
  if (hint !== undefined) parts.push(hint)

  return {
    shown,
    stale: quote.stale || quote.status === 'failed',
    title: parts.join(' · '),
    lines: quote.lines,
    source: quote.source,
    tableAgeDays: quote.tableAgeDays,
  }
}

/** 只读预估 chip（image / audio 形态：没有明细可展开）。 */
export function CreditChip(props: CreditChipProps): ReactElement {
  const { t } = useStudioUi()
  const reading = useCreditChipReading(props.params, props.hint)
  return (
    <span
      className={reading.stale ? 'csInputPill csInputCredits csInputCreditsStale' : 'csInputPill csInputCredits'}
      title={reading.title}
      // 预估是会变的读数：读屏用户需要知道它更新了，但不该被反复打断 —— polite。
      aria-live="polite"
    >
      ✦ <span className="csInputCreditsNum">{reading.shown}</span>{t('creditChipEstimateSuffix')}
    </span>
  )
}

export interface CreditChipButtonProps extends CreditChipProps {
  /** 弹层展开态（由卡片统一管 `openPop`：同一时刻只开一个弹层）。 */
  open: boolean
  onToggle(): void
  /**
   * 弹层里的**参数**行（模型 / 画幅 / 清晰度 / 参考个数…）。
   *
   * 与拆解行分工明确：拆解行回答「这些钱怎么算出来的」，参数行回答「我提交的
   * 到底是什么」。两者都不可少 —— 只有金额没有参数，用户核对不了是不是选错了档；
   * 只有参数没有金额，用户仍然不知道为什么是这个价。
   */
  rows: ReadonlyArray<readonly [string, string]>
  /** 弹层脚注（口径说明）。 */
  foot: string
}

/** 可展开的预估 chip（video 形态：需要「这个数是怎么来的」的解释）。 */
export function CreditChipButton(props: CreditChipButtonProps): ReactElement {
  const { t } = useStudioUi()
  const reading = useCreditChipReading(props.params, props.hint)
  return (
    <span className="csInputSel">
      <button
        type="button"
        className={
          'csInputPill csInputCredits'
          + (reading.stale ? ' csInputCreditsStale' : '')
          + (props.open ? ' csInputPillOn' : '')
        }
        title={reading.title}
        aria-expanded={props.open}
        onClick={props.onToggle}
      >
        ✦ <span className="csInputCreditsNum">{reading.shown}</span>{t('creditChipEstimateSuffix')}
      </button>
      {props.open && (
        <span className="csChipPop csCreditPop">
          {reading.lines !== null && reading.lines.length > 0 && (
            <>
              {reading.lines.map(line => (
                <span className="csCreditRow csCreditRowCalc" key={`calc:${line.label}`}>
                  <span className="csCreditRowLabel">
                    {line.label}
                    <span className="csCreditRowDetail">{line.detail}</span>
                  </span>
                  <span className="csCreditRowValue">
                    {/* 0 分项写成「不计价」而不是 0：它是**结论**（分辨率不加钱），
                        不是「这一项算出来是零」。 */}
                    {line.credits === 0 ? t('creditRowNoCharge') : formatQuoteCredits(line.credits)}
                  </span>
                </span>
              ))}
              <span className="csCreditRowSplit" />
            </>
          )}
          {props.rows.map(([label, value]) => (
            <span className="csCreditRow csCreditRowFact" key={label}>
              <span className="csCreditRowLabel">{label}</span>
              <span className="csCreditRowValue">{value}</span>
            </span>
          ))}
          <span className="csCreditRow csCreditRowTotal">
            <span>{t('creditRowTotal')}</span>
            <span>{reading.shown}</span>
          </span>
          <span className="csCreditFoot">
            {reading.lines !== null && reading.lines.length > 0
              // 合计取整、明细不取整（拆解数要能相加）—— 两者精度不同必须说明，否则
              // 「明细加起来 41.78、总计写 41」会被当成算错。
              ? t('creditFootBreakdown')
              : props.foot}
          </span>
        </span>
      )}
    </span>
  )
}
