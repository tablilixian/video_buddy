/**
 * 2026-12-21 首页改版 · 输入卡下方的内容区（大厅专属）。
 *
 * 自上而下：今日灵感 chips → 制作流水线六站 → 推荐案例（画廊 + 预览弹窗）→
 * 推荐技能网格。整段挂在 `.csLobbyTail`（StudioFrame 的 CSS grid 第 4 行），
 * 与 Hero / 宿主输入卡同处一个纵向滚动列。
 */
import type { ReactElement } from 'react'
import { recommendedSkills } from '../skill-catalog.js'
import type { SkillCatalogEntry } from '../skill-catalog.js'
import { posterOfDemo } from '../lobby-showcase.js'
import { CaseGallery } from './CaseGallery.js'
import { InspirationChips } from './InspirationChips.js'
import { PipelineStrip } from './PipelineStrip.js'
import { SkillGrid } from './SkillGrid.js'

export interface LobbySectionsProps {
  /** 把提示词填进宿主输入框并聚焦。 */
  onFillPrompt(text: string): void
  /** 激活一个真实技能（插 chip / work 态同时装载）。 */
  onActivateSkill(entry: SkillCatalogEntry): void
  /** 案例弹窗「用同款技能」：先清旧草稿再插 chip（「制作同款」= 换一个全新创意）。 */
  onUseCaseSkill(entry: SkillCatalogEntry): void
  /** 打开技能广场（SkillMarket 全屏页）。 */
  onOpenAllSkills(): void
}

/** 首页技能网格的 8 张卡：优先有首帧封面的官方演示技能，其余按推荐序补齐。 */
export function lobbySkillGridEntries(limit = 8): SkillCatalogEntry[] {
  const all = recommendedSkills(64)
  const withPoster = all.filter(entry => posterOfDemo(entry.demo) !== null)
  const rest = all.filter(entry => posterOfDemo(entry.demo) === null)
  return [...withPoster, ...rest].slice(0, limit)
}

export function LobbySections(props: LobbySectionsProps): ReactElement {
  const { onFillPrompt, onActivateSkill, onUseCaseSkill, onOpenAllSkills } = props
  const entries = lobbySkillGridEntries()
  const onUseSkill = (skillName: string): void => {
    const entry = entries.find(candidate => candidate.name === skillName)
    if (entry !== undefined) {
      onUseCaseSkill(entry)
      return
    }
    // 兜底：技能目录里找不到同款时把参考提示词填进输入框（不装作已激活）。
    onFillPrompt(skillName)
  }
  return (
    <div className="csLobbyContent">
      <InspirationChips onFillPrompt={onFillPrompt} />
      <PipelineStrip />
      <CaseGallery onUseSkill={onUseSkill} onFillPrompt={onFillPrompt} />
      <SkillGrid entries={entries} onActivate={onActivateSkill} onOpenAll={onOpenAllSkills} />
    </div>
  )
}
