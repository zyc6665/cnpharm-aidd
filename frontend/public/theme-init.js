/*
  主题在 HTML 解析阶段先落一次，避免刷新时「暗色 UI 先闪一下亮色」。
  外置为独立静态脚本以遵守 Nginx 严格 CSP（script-src 不放行 unsafe-inline）。
  键名与 `src/stores/app.ts` 的 THEME_STORAGE_KEY 保持一致（cpumodel_theme）。
  默认浅色：读不到、值非法或抛错（隐私模式禁 localStorage）一律浅色；
  只有用户显式保存过 dark 才进入暗色。
*/
;(function () {
  var theme = 'light'
  try {
    if (window.localStorage.getItem('cpumodel_theme') === 'dark') {
      theme = 'dark'
    }
  } catch (error) {
    theme = 'light'
  }
  document.documentElement.setAttribute('data-theme', theme)
})()
