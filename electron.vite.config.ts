import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'
import type { Plugin } from 'vite'

/**
 * onnxruntime-web 的 bundle 用 `new URL('…wasm', import.meta.url)` 引用 26MB 运行库，Vite 会把它打进安装包。
 * 分离 Worker 始终经 wasmBinary 传入按需下载的运行库，这个地址不会被读取，改成不打包的占位地址。
 */
function externalOrtWasm(): Plugin {
  const reference = /new URL\((["'])ort-wasm-simd-threaded\.asyncify\.wasm\1,\s*import\.meta\.url\)/g
  return {
    name: 'external-ort-wasm',
    transform(code, id) {
      if (!/onnxruntime-web[\\/]dist[\\/]ort\.webgpu\.bundle/.test(id)) return
      if (!reference.test(code)) throw new Error('onnxruntime-web 的 wasm 引用方式已变化，需更新 externalOrtWasm')
      return { code: code.replace(reference, 'new URL("ort-wasm-simd-threaded.asyncify.wasm","file:///ort-runtime-not-bundled/")'), map: null }
    },
  }
}

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    build: { rollupOptions: { input: { index: resolve('electron/main.ts') }, output: { chunkFileNames: '[name]-[hash].js' } } }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        input: {
          index: resolve('electron/preload/index.ts'),
          overlay: resolve('electron/preload/overlay.ts'),
          'karaoke-helper': resolve('electron/preload/karaoke-helper.ts'),
          'apple-music-auth': resolve('electron/preload/apple-music-auth.ts')
        },
        // 沙盒化 preload(sandbox:true)在纯 JS 环境运行,不支持 ESM import,
        // 故强制输出 CommonJS(.cjs);electron 依旧走 require('electron')。
        output: {
          format: 'cjs',
          entryFileNames: '[name].cjs'
        }
      }
    }
  },
  renderer: {
    root: '.',
    resolve: { alias: { '@renderer': resolve('src') } },
    plugins: [react()],
    optimizeDeps: { include: ['onnxruntime-web/webgpu'] },
    // K 歌分离 Worker 依赖 ESM 形式的 onnxruntime-web
    worker: { format: 'es', plugins: () => [externalOrtWasm()] },
    // Windows 上 Vite 默认可能只绑 IPv6 [::1],Electron 解析 localhost 走另一族会
    // ERR_CONNECTION_REFUSED。显式绑 127.0.0.1 确保 IPv4 回环可连。
    server: { host: '127.0.0.1' },
    build: {
      minify: 'esbuild',
      rollupOptions: {
        input: {
          index: resolve('index.html'),
          'playback-host': resolve('playback-host.html'),
          'karaoke-helper': resolve('karaoke-helper.html'),
          'desktop-lyrics': resolve('overlays/desktop-lyrics/desktop-lyrics.html'),
          wallpaper: resolve('overlays/wallpaper/wallpaper.html'),
          'mini-player': resolve('overlays/mini-player/mini-player.html'),
          'tray-player': resolve('overlays/tray-player/tray-player.html'),
          notch: resolve('overlays/notch/notch.html')
        }
      }
    }
  }
})
