/**
 * 摄像机四轴纯函数直连（`src/camera-rig.ts`）：解析 / 拼串 / 步进 / 摘要。
 *
 * 为什么这些必须是纯函数而不是写在组件里：`canvas-studio/tests` 是
 * `node --test` + `readFile` 静态断言，**没有 React 渲染设施**。留在 `.tsx` 里就只能
 * 断言「源码里有这行字」，反向变异做不出真实红。抽到 `src/camera-rig.ts` 之后，
 * 「少一段会不会整串错位」这种事是**跑出来的**，不是看出来的。
 *
 * 反向变异锚（改了就必红）：
 * ① `rigToPrefix` 改回 `filter` 后 `join` → 「定长四段 / 部分填充不塌」必红；
 * ② `parseRigPrefix` 改成按「清单命中才收」→ 「清单外值原样保留」必红；
 * ③ `stepRig` 未命中时取 `list[0]` 改成「取最近项」/「返回原值」→ 「未命中从第 1 项起」必红；
 * ④ `rigSummary` 的轴优先级改成机身优先 → 「短轴优先」必红。
 *
 * 运行：corepack yarn build && corepack yarn test:smoke
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_RIG,
  normalizeRig,
  parseRigPrefix,
  rigConfigText,
  rigParts,
  rigSummary,
  rigToPrefix,
  stepRig,
} from '../lib/camera-rig.js'

test('camera-rig 解析：段位 = 轴位，不足只填前几轴，超出丢弃', () => {
  assert.deepEqual(parseRigPrefix('潘那维申 DXL2 · 阿莱大师定焦 · 35mm · f/4'), {
    body: '潘那维申 DXL2',
    lens: '阿莱大师定焦',
    focal: '35mm',
    aperture: 'f/4',
  }, '四段必须逐位对到 机身/镜头/焦距/光圈')
  assert.deepEqual(parseRigPrefix(''), {}, '空串 → 无轴（不是四个空串）')
  assert.deepEqual(parseRigPrefix('   '), {}, '纯空白 → 无轴')
  const three = parseRigPrefix('潘那维申 DXL2 · 阿莱大师定焦 · 24mm')
  assert.equal(three.focal, '24mm', '三段时第三段必须落在焦距（不能前移或后移）')
  assert.equal(three.aperture, undefined, '三段时无光圈 —— 不许凭空补默认值')
  const five = parseRigPrefix('a · b · c · d · e')
  assert.deepEqual(five, { body: 'a', lens: 'b', focal: 'c', aperture: 'd' }, '第五段丢弃（值里含 · 无法区分，只认段位）')
})

test('camera-rig 解析：清单外的值原样返回，不做「像不像候选」的判断', () => {
  const rig = parseRigPrefix('ARRI Alexa 35 anamorphic · 库克 S4 · 40mm · T2.0')
  assert.equal(rig.body, 'ARRI Alexa 35 anamorphic', '清单外机身必须原样保留')
  assert.equal(rig.aperture, 'T2.0', '清单外光圈（T-stop）必须原样保留，不许被替换成 f 值')
})

test('camera-rig 拼串：定长四段，空轴补 DEFAULT_RIG（禁止 filter 后 join）', () => {
  assert.equal(rigToPrefix({}), '', '全空 → 空串（= 不注入前缀）')
  // 只填焦距：其余三轴必须补默认，**段位不能塌**。
  const prefix = rigToPrefix({ focal: '24mm' })
  assert.equal(prefix, `${DEFAULT_RIG.body} · ${DEFAULT_RIG.lens} · 24mm · ${DEFAULT_RIG.aperture}`,
    '部分填充必须补默认成四段 —— filter 后 join 会让后续轴整体前移')
  assert.deepEqual(parseRigPrefix(prefix), {
    body: DEFAULT_RIG.body,
    lens: DEFAULT_RIG.lens,
    focal: '24mm',
    aperture: DEFAULT_RIG.aperture,
  }, '拼完再解必须回到同一组轴值（round-trip 不许错位）')
  assert.equal(rigToPrefix({ ...DEFAULT_RIG }), '潘那维申 DXL2 · 阿莱大师定焦 · 35mm · f/4', '默认四轴拼串逐字')
})

test('camera-rig 步进：命中清单走 ±1 环，未命中从第 1 项起，其它轴不动', () => {
  assert.equal(stepRig({ focal: '35mm' }, 'focal', 1).focal, '50mm', '命中 +1 取下一位')
  assert.equal(stepRig({ focal: '135mm' }, 'focal', 1).focal, '14mm', '环尾 +1 回到第 1 项')
  assert.equal(stepRig({ focal: '14mm' }, 'focal', -1).focal, '135mm', '环首 -1 回到末项')
  // 清单外（用户手输的 T-stop）：两个方向都从第 1 项起，绝不「静默保留原值却显示成别项」。
  assert.equal(stepRig({ focal: 'T2.0' }, 'focal', 1).focal, '14mm', '未命中 +1 → 清单第 1 项')
  assert.equal(stepRig({ focal: 'T2.0' }, 'focal', -1).focal, '14mm', '未命中 -1 同样从第 1 项起（可预期优先于「就近」）')
  const stepped = stepRig({ body: 'ARRI Alexa LF', lens: '阿莱 Signature', focal: '35mm', aperture: 'f/4' }, 'focal', 1)
  assert.deepEqual(stepped, {
    body: 'ARRI Alexa LF',
    lens: '阿莱 Signature',
    focal: '50mm',
    aperture: 'f/4',
  }, '步进只改目标轴，其它三轴原值必须不动')
})

test('camera-rig 归一：空串永不入库（trim + 删键）', () => {
  assert.deepEqual(normalizeRig({ body: '  ', lens: ' 阿莱 Signature ', focal: undefined, aperture: '' }), {
    lens: '阿莱 Signature',
  }, '空白必须删键、首尾空白必须 trim —— 空串会一路透传到生成链')
  assert.deepEqual(normalizeRig(undefined), {}, 'undefined 也要给稳定空对象')
})

test('camera-rig 摘要：短轴优先 + 截断 + 计数（chip 一行装得下）', () => {
  assert.equal(rigSummary({}), '摄像机', '全空 → 只写「摄像机」，不写「未设置」也不写开关态')
  assert.equal(rigSummary({ ...DEFAULT_RIG }), '35mm · f/4 +2', '四轴齐 → 焦距 + 光圈 + 计数（短轴优先，机身型号 7 字太长）')
  assert.equal(rigSummary({ body: '潘那维申 DXL2' }), '潘那维申 DXL2', '只有机身时原样显示（≤10 字不截断）')
  assert.equal(rigSummary({ body: '潘那维申 DXL2 anamorphic 特调版' }), '潘那维申 DXL2…',
    '>10 字截断成 9 字 + …（机身型号把底栏撑满就没法看镜头形态）')
  assert.equal(rigSummary({ focal: '24mm', aperture: 'f/2.8' }), '24mm · f/2.8', '两轴时两段全列，无计数')
})

test('camera-rig 当前配置行：前缀不带轴名（定长四段），重写带轴名（可部分填充）', () => {
  assert.equal(rigConfigText({ ...DEFAULT_RIG }, 'prefix'), '潘那维申 DXL2 · 阿莱大师定焦 · 35mm · f/4',
    '前缀通道顺序固定 ⇒ 不需要轴名')
  assert.equal(rigConfigText({ body: 'ARRI Alexa 35', focal: '24mm' }, 'rewrite'), '机身 ARRI Alexa 35 · 焦距 24mm',
    '重写通道可部分填充 ⇒ 必须带轴名（否则 ARRI + 24mm 分不清是机身+焦距还是机身+镜头）')
  assert.equal(rigConfigText({}, 'rewrite'), '', '全空 → 空串（空态文案由面板给）')
})

test('camera-rig 已填轴：按列序输出，供面板与指令行共用', () => {
  assert.deepEqual(rigParts({ aperture: 'f/4', body: 'ARRI Alexa LF' }).map(part => part.label), ['机身', '光圈'],
    '已填轴按列序（机身 → 镜头 → 焦距 → 光圈），不按对象键序')
  assert.deepEqual(rigParts({}), [], '全空 → 空数组')
})
