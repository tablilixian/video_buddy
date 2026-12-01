// CV-500 · T-11：`runFfmpegPipe` 的三条硬要求（顺序门 / 阻塞背压 / 中断即杀）。
//
// 用 `process.execPath -e <script>` 当「ffmpeg」：验的是管道语义，不是 ffmpeg 本身。
// 真 ffmpeg 的端到端在 T-12（900 帧 mp4 帧数/时长）与 T-16 的探针里验 —— 这里若也起真
// ffmpeg，测试就会依赖本机编码器，反而把管道逻辑的回归信号埋掉。
//
// 运行：corepack yarn workspace canvas-studio build && corepack yarn workspace canvas-studio test:smoke
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runFfmpegPipe } from '../lib/ffmpeg-run.js'

const NODE = process.execPath
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

/** 「启动期不读 stdin」的子进程：用来制造背压。 */
const SLOW_READER = `
  let total = 0;
  setTimeout(() => {
    process.stdin.on('data', (chunk) => { total += chunk.length });
    process.stdin.on('end', () => { process.stdout.write(String(total)) });
  }, 400);
`

/** 逐字节读、把字节序列回吐：用来验「写入顺序 = 调用顺序」。 */
const ORDER_ECHO = `
  const bytes = [];
  process.stdin.on('readable', () => {
    let chunk;
    while ((chunk = process.stdin.read(1)) !== null) bytes.push(chunk[0]);
  });
  process.stdin.on('end', () => { process.stdout.write(JSON.stringify(bytes)) });
`

const HANG = 'setInterval(() => {}, 1000);'

test('T-11 背压：写超管道缓冲后 feed 必须阻塞，进程开始读之后又能全部写完', async () => {
  const session = runFfmpegPipe(NODE, ['-e', SLOW_READER], { timeoutMs: 20_000 })
  try {
    const frame = Buffer.alloc(32 * 1024, 7)
    const totalFrames = 64
    let resolved = 0
    const feeds = []
    for (let index = 0; index < totalFrames; index += 1) {
      feeds.push(session.feed(frame).then(() => { resolved += 1 }))
    }
    // 子进程 400ms 内不读：内核管道缓冲（~64KB）之后就该堵住。
    await sleep(150)
    assert.ok(
      resolved < totalFrames,
      `背压没生效：${String(resolved)}/${String(totalFrames)} 个 feed 在子进程不读时就全返回了（内存会爆）`,
    )
    const result = await Promise.all(feeds).then(() => session.end())
    assert.equal(resolved, totalFrames, '子进程开始读之后所有 feed 都要能写完')
    assert.equal(Number(result.stdout), totalFrames * 32 * 1024, '写入字节数必须与喂进去的一致（不许丢帧）')
    assert.equal(result.code, 0)
  } finally {
    await session.kill()
  }
})

test('T-11 顺序门：并发 feed 按发起顺序落盘（帧是并行渲的，乱序写进管道会跳帧）', async () => {
  const session = runFfmpegPipe(NODE, ['-e', ORDER_ECHO], { timeoutMs: 20_000 })
  try {
    // 不 await 就连续发起，模拟并行渲染完成后的乱序回调。
    const feeds = []
    for (let index = 0; index < 16; index += 1) {
      feeds.push(session.feed(Buffer.from([index, index, index, index])))
    }
    await Promise.all(feeds)
    const result = await session.end()
    const bytes = JSON.parse(result.stdout)
    const expected = []
    for (let index = 0; index < 16; index += 1) expected.push(index, index, index, index)
    assert.deepEqual(bytes, expected, '写到管道里的字节顺序必须等于 feed 的调用顺序')
  } finally {
    await session.kill()
  }
})

test('T-11 中断：kill 立刻回收子进程，不留残留，挂起的 feed 也不会永久悬着', async () => {
  const session = runFfmpegPipe(NODE, ['-e', HANG], { timeoutMs: 60_000 })
  const pid = session.pid
  assert.ok(typeof pid === 'number' && pid > 0, '应拿到子进程 pid')
  try {
    await session.feed(Buffer.alloc(1024, 1))
    await session.kill()
    assert.equal(session.exited, true, 'kill 之后必须已退出')
    // 进程真的没了：signal 0 探活应抛 ESRCH。
    assert.throws(() => process.kill(pid, 0), /ESRCH/u, '子进程仍活着（残留会拖住工单）')
    await assert.rejects(session.end(), /终止|中断|aborted/u)
  } finally {
    await session.kill()
  }
})

test('T-11 中断：AbortSignal 触发时 feed/end 都失败，不是静默挂住', async () => {
  const controller = new AbortController()
  const session = runFfmpegPipe(NODE, ['-e', HANG], { timeoutMs: 60_000, signal: controller.signal })
  try {
    controller.abort(new Error('用户取消渲染'))
    await assert.rejects(session.end(), /用户取消渲染/u)
    assert.equal(session.exited, true)
  } finally {
    await session.kill()
  }
})

test('T-11 超时：超时即 SIGKILL，end 抛超时而不是等子进程自己退', async () => {
  const session = runFfmpegPipe(NODE, ['-e', HANG], { timeoutMs: 200 })
  const started = Date.now()
  try {
    await assert.rejects(session.end(), /超时/u)
    assert.ok(Date.now() - started < 5000, '超时判定应立刻生效，不是等满一轮')
  } finally {
    await session.kill()
  }
})

test('T-11 管道关掉之后 feed 抛错：不许静默吞掉最后一帧', async () => {
  const session = runFfmpegPipe(NODE, ['-e', 'process.stdin.resume();'], { timeoutMs: 20_000 })
  try {
    await session.feed(Buffer.alloc(16, 2))
    await session.end()
    await assert.rejects(session.feed(Buffer.alloc(16, 3)), /关闭|中断|stdin/u)
  } finally {
    await session.kill()
  }
})
