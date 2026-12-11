import { fileURLToPath } from 'node:url'
import { defineConfig } from 'tsdown'

/** 视频节点输入卡探针构建（母语编辑面讨论用，不在产品构建内）。 */
export default defineConfig({
  name: 'brief-probe',
  entry: { probe: fileURLToPath(new URL('./brief-probe.tsx', import.meta.url)) },
  tsconfig: 'tsconfig.client.json',
  outDir: '/tmp/cs-brief-probe',
  format: 'iife',
  platform: 'browser',
  target: 'es2022',
  dts: false,
  clean: false,
  sourcemap: false,
  jsx: 'automatic',
  deps: { alwaysBundle: [/react/] },
})
