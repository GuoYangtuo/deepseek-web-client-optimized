import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'com.deepseek.webclient',
  appName: 'DeepSeek',
  // 打包 rspack 产物；publicPath 为 auto，file:// 与 capacitor:// 下都能加载异步 chunk
  webDir: 'dist',
  server: {
    // 在线模式可以连接自建的 HTTP 服务（默认 http://localhost:8787），WebView 需要允许明文流量
    cleartext: true,
  },
  android: {
    backgroundColor: '#ffffff',
  },
  plugins: {
    SystemBars: {
      // 页面用 CSS 变量自行留出安全区，背景色随主题变化
      insetsHandling: 'css',
      initialViewportFitValueHint: 'cover',
    },
  },
}

export default config
