import { defineConfig, loadEnv, type ConfigEnv } from 'vite'
import vue from '@vitejs/plugin-vue'
import { resolve } from 'path'

function splitMolstarChunk(id: string): string | undefined {
  // molstar 内部模块存在跨子包循环引用，拆分为多个 Rollup chunk 会在生产构建中触发
  // TDZ 初始化错误（Cannot read properties of undefined (reading 'Select')），
  // 合并为单一懒加载 chunk 以消除循环依赖。
  if (id.includes('/node_modules/molstar/')) return 'molstar'
  return undefined
}

function normalizeAppBase(raw?: string): string {
  const trimmed = (raw ?? '').trim()
  if (!trimmed || trimmed === '/') {
    return '/'
  }
  const withoutEdgeSlashes = trimmed.replace(/^\/+|\/+$/g, '')
  return withoutEdgeSlashes ? `/${withoutEdgeSlashes}/` : '/'
}

function devProxyTarget({ command, mode, isPreview }: ConfigEnv): string {
  const local = 'http://localhost:8000'
  if (command !== 'serve' || isPreview) return local
  const env = loadEnv(mode, __dirname, 'VITE_DEV_PROXY_TARGET')
  return env.VITE_DEV_PROXY_TARGET?.trim().replace(/\/+$/, '') || local
}

export default defineConfig((env) => ({
  base: normalizeAppBase(process.env.VITE_APP_BASE),
  plugins: [vue()],
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src'),
      'h264-mp4-encoder': resolve(
        __dirname,
        'node_modules/h264-mp4-encoder/embuild/dist/h264-mp4-encoder.web.js'
      )
    }
  },
  css: {
    preprocessorOptions: {
      less: {
        javascriptEnabled: true,
        additionalData: `@import "@/assets/styles/variables.less";`
      }
    }
  },
  server: {
    port: 3000,
    // 仅监听回环地址，避免开发服务器默认暴露到局域网（如需真机联调显式改此值）。
    host: '127.0.0.1',
    watch: {
      usePolling: true,
      interval: 1000
    },
    proxy: {
      '/api': {
        target: devProxyTarget(env),
        changeOrigin: true
      }
    }
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          const molstarChunk = splitMolstarChunk(id)
          if (molstarChunk) return molstarChunk
          if (id.includes('/node_modules/echarts/')) return 'echarts'
          if (
            id.includes('/node_modules/ant-design-vue/') ||
            id.includes('/node_modules/@ant-design/icons-vue/')
          ) {
            return 'ant-design-vue'
          }
          if (
            id.includes('/node_modules/vue/') ||
            id.includes('/node_modules/vue-router/') ||
            id.includes('/node_modules/pinia/')
          ) {
            return 'vue-vendor'
          }
        }
      }
    }
  }
}))
