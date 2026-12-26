import { createPinia } from 'pinia'
import { createPersistedState } from 'pinia-plugin-persistedstate'
import { createSafeStorage } from '@/utils/safe-storage'

const pinia = createPinia()
// 不能使用默认导出：默认实例在插件初始化时直接读取 window.localStorage，
// 存储 getter 抛 SecurityError（隐私模式/企业策略）会让 store 创建失败、页面白屏。
pinia.use(createPersistedState({ storage: createSafeStorage() }))

export default pinia

export { useUserStore } from './user'
export { useAppStore } from './app'
export { useToolsStore } from './tools'
export { useTasksStore } from './tasks'
export { useArtifactsStore } from './artifacts'
export { useWorkflowStore } from './workflow'
export { useWorkflowDefinitionsStore } from './workflow-definitions'
