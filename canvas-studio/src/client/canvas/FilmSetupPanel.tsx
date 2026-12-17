import { CAMERA_MOVES, FILM_PACES, filmPaceLabel, filmPaceTip, filmPaceAt, type CameraMove } from '../../camera-moves.js'
import { useStudioUi } from '../studio-locale.js'

/** 影片设置面板的双 Tab（演示 film-seg：运镜多选有序 / 节奏单选）。 */
export type FilmTab = 'moves' | 'pace'

/** Props for the film setup panel (REQ-031 Step 3，演示 pop-film 1:1)。 */
export interface FilmSetupPanelProps {
  tab: FilmTab
  onTabChange(tab: FilmTab): void
  /** 提示词里已插入的运镜（官方英文名，按文本出现顺序）——卡片选中态 / 序号角标 / tab 圆点回显。 */
  selectedMoves: readonly string[]
  /** 点卡片 = 把官方英文名追加进提示词（拍板②文本插入；可重复，数量不限）。 */
  onInsertMove(move: CameraMove): void
  /** 当前节奏档下标（0=自动…4=凌厉碎剪）。 */
  paceIndex: number
  onPaceChange(index: number): void
}

/** 演示运镜卡示意图形（film-strip 线框，`.on` 时按 --anim 摆动）。 */
const MOVE_ICON = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="4" y="6" width="16" height="12" rx="2" /><path d="M4 15l5-4 4 3 3-2 4 3" />
  </svg>
)
/** 节奏卡占位图形（官方演示视频不复用——拍板②置灰偏差，卡面用静态示意）。 */
const PACE_ICON = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="3" y="5" width="18" height="14" rx="2.5" /><path d="M3 9h18M7.5 5v4M12 5v4M16.5 5v4" /><path d="m10.5 12.5 4 2.5-4 2.5Z" />
  </svg>
)

/**
 * 影片设置面板（REQ-031 / CV-282 Step 3）—— 演示 `pop-film` 1:1：
 *
 * - **双 Tab 共用固定高度**（切换弹层尺寸零变化）；tab 圆点 = 该侧有选择
 *   （运镜 = 提示词里出现过英文名；节奏 = 非自动档）。
 * - **运镜**（多选有序）：33 词条网格 4 列；点卡片把官方英文名追加进提示词
 *   （可重复、退格可删）；已选回显 = accent 边 + 出现顺序序号（F26，从提示词
 *   反向解析）；悬停荧光绿浮标「添加到提示词」；说明行「建议一 Shot 一运镜」。
 * - **节奏**（单选即时生效）：与运镜**同一个四列网格、同一套格子卡面**
 *   （`.csMvGrid` + `.csMvCard`，尺寸零新增参数）＋ 段数角标（segs 0 = 不限）
 *   ＋ 卡内剪辑率指示条 ＋ 档名；档位扩充时自动换行、跟运镜一样往下滚。
 *   选中 = accent 边框 + 左上勾选角标（单选，`aria-pressed` 回显）；档位说明在悬停 title。
 * - **即时生效、无确定钮**：关闭 = 点外 / Esc / 再点 chip（演示注释原文语义）。
 * - **偏差登记**：官方演示视频（Higgsfield CDN 33+5 个 mp4）不复用第三方素材
 *   （拍板②）——运镜卡保留示意动画、节奏卡静态示意 + title 说明。
 */
export function FilmSetupPanel(props: FilmSetupPanelProps) {
  const { tab, onTabChange, selectedMoves, onInsertMove, paceIndex, onPaceChange } = props
  const { t, snapshot } = useStudioUi()
  const useEn = snapshot.active === 'en'
  const selectedOrder = new Map(selectedMoves.map((en, index) => [en, index + 1]))
  const pace = filmPaceAt(paceIndex)
  return (
    <>
      <div className="csFilmSeg" role="tablist" aria-label={t('filmSetupAria')}>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'moves'}
          className={tab === 'moves' ? 'csFilmSegBtn on' : 'csFilmSegBtn'}
          onClick={() => { onTabChange('moves') }}
        >{t('filmCamera')}<span className={selectedOrder.size > 0 ? 'csFilmDot has' : 'csFilmDot'} /></button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'pace'}
          className={tab === 'pace' ? 'csFilmSegBtn on' : 'csFilmSegBtn'}
          onClick={() => { onTabChange('pace') }}
        >{t('filmPace')}<span className={pace.segs > 0 ? 'csFilmDot has' : 'csFilmDot'} /></button>
      </div>
      <div className="csFilmBody">
        {tab === 'moves' ? (
          <div className="csFilmPane">
            <div className="csFilmSub">{t('filmCameraHint')}</div>
            <div className="csMvGrid">
              {CAMERA_MOVES.map(move => {
                const ord = selectedOrder.get(move.en)
                return (
                  <button
                    type="button"
                    className={ord !== undefined ? 'csMvCard on' : 'csMvCard'}
                    key={move.id}
                    title={ord !== undefined ? t('filmMoveInPrompt', { move: move.en, ord }) : move.en}
                    onClick={() => { onInsertMove(move) }}
                  >
                    <span className="csMvPh">
                      <span className="csMvIcon">{MOVE_ICON}</span>
                      <span className="csMvAdd">{t('filmAddToPrompt')}</span>
                      {ord !== undefined && <span className="csMvOrd">{ord}</span>}
                    </span>
                    <span className="csMvNm">{useEn ? move.en : move.name}</span>
                  </button>
                )
              })}
            </div>
          </div>
        ) : (
          <div className="csFilmPane">
            <div className="csPcHd"><b>{t('filmChoosePaceTitle')}</b><span>{t('filmChoosePaceSub')}</span></div>
            {/* 与运镜**完全同一套格子**（同一个 .csMvGrid 四列 / 同一个 .csMvCard 卡面）：
                尺寸不另立参数，档位以后扩充就跟运镜一样往下滚。
                官方演示视频不复用（拍板②偏差登记）：卡面为静态示意，档位说明在悬停 title。 */}
            <div className="csMvGrid">
              {FILM_PACES.map((entry, index) => {
                const on = index === paceIndex
                return (
                  <button
                    type="button"
                    className={on ? 'csMvCard on' : 'csMvCard'}
                    key={entry.en}
                    aria-pressed={on}
                    title={`${filmPaceLabel(entry, snapshot.active)} · ${filmPaceTip(entry, snapshot.active)}`}
                    onClick={() => { onPaceChange(index) }}
                  >
                    <span className="csMvPh">
                      <span className="csMvIcon">{PACE_ICON}</span>
                      {/* 段数 = 剪辑率（自动档没有固定段数，写「不限」）。 */}
                      <span className="csPcSegs">{entry.segs > 0 ? t('filmSegs', { count: entry.segs }) : t('filmPaceUnlimited')}</span>
                      {on && (
                        <span className="csPcPick" aria-hidden>
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M4.5 12.5l5 5 10-11" /></svg>
                        </span>
                      )}
                      {entry.segs > 0 && (
                        <span className="csPcBar" aria-hidden>
                          {Array.from({ length: entry.segs }, (_, seg) => <i key={seg} />)}
                        </span>
                      )}
                    </span>
                    <span className="csMvNm">{filmPaceLabel(entry, snapshot.active)}</span>
                  </button>
                )
              })}
            </div>
          </div>
        )}
      </div>
    </>
  )
}
