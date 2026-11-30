/**
 * 卡注册表的**总装入口**：核心注册表(`recipe-cards.ts`)+ 各类目卡文件的副作用注册。
 *
 * 为什么单独一个文件：类目卡文件 `import { registerCard } from './recipe-cards.js'`
 * 是单向依赖；本文件把「注册全部卡」收敛成一个 import 点 —— 消费方
 * (`recipes.ts` / `content-spec.ts` / 测试)只 import 这里，新类目文件加进来
 * 不需要改任何调用方。
 *
 * 2026-11-13 SSR 消化批：`recipe-cards-<类目>.ts` 十个类目文件(CAM/DAT/TYP/UI/
 * FX/TRN/INT/RHY/OPN/OUT 前缀),来源 = video-shotcraft-dsh demos(Apache-2.0,
 * 手法参考、表达重写;逐卡翻译对照见 shotcraft-catalog.md)。
 */
import './recipe-cards.js'
import './recipe-cards-camera.js'
import './recipe-cards-data.js'
import './recipe-cards-typography.js'
import './recipe-cards-ui.js'
import './recipe-cards-effects.js'
import './recipe-cards-transition.js'
import './recipe-cards-interaction.js'
import './recipe-cards-rhythm.js'
import './recipe-cards-opening.js'
import './recipe-cards-outro.js'
import './recipe-cards-orbit.js'
// CV-498：演示原语三卡（DEM 类目）+ 类比分屏卡（ANA 类目）。ANA1 复用 DEM 的
// generate 纯函数（面板布局参数化），所以本文件必须三张 DEM 都加载完再加载 ANA1。
import './recipe-cards-demo.js'
import './recipe-cards-analogy.js'

import { assertIntentGraph } from './recipe-cards.js'

// G3 同质化互指图检（CV-492）：全部卡注册完成后跑一次。冲突 = 同「tags 全同 +
// 同类目」组内有卡没在 notUse 里互指组内其他卡 ⇒ CS-DEV-ERR（import 期就炸，
// 与既有注册期防呆同一口径）。单卡注册期查不了双向互指（后注册的卡还不存在），
// 所以图检只放在总装入口，不在 registerCard 里。
assertIntentGraph()

export {
  registerCard,
  getCard,
  lookupCardId,
  registeredCardIds,
  assertIntentGraph,
  intentGroupConflicts,
  intentNotUseIsConcrete,
  cardCategoryOf,
  CARD_TAG_VOCAB,
  type CardDefinition,
  type CardAssetDecl,
  type CardRenderContext,
  type CardTrackGenerator,
  type CardIntent,
  type CardEnergy,
  type CardTag,
  type CardVariant,
  type IntentGroupConflict,
} from './recipe-cards.js'
