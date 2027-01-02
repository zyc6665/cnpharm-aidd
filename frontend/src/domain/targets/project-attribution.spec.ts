import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import {
  appendProjectQuery,
  buildPocketResiduesPath,
  buildProteinPredictPath,
  buildStructureDetailPath,
  buildTargetDetailPath,
  isSameQueryRecord,
  resolveResourceProject,
  sanitizeResourceSyncQuery,
  sanitizeUnknownOwnershipQuery,
  shouldSyncProjectQuery,
  withProjectQuery
} from './project-attribution'

const mockActiveProjects = vi.hoisted(() => ({
  items: [] as Array<{ id: string; name: string }>
}))

vi.mock('vue-router', () => ({
  useRoute: () => ({ params: {}, query: {}, path: '/' }),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() })
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key })
}))

vi.mock('@/composables/useActiveProject', () => ({
  getActiveProjectList: () => mockActiveProjects.items
}))

describe('resolveResourceProject', () => {
  it('资源实际归属优先于查询串', () => {
    expect(resolveResourceProject('proj-actual', 'proj-query')).toEqual({
      projectId: 'proj-actual',
      actualProjectId: 'proj-actual',
      queryProjectId: 'proj-query',
      verified: true,
      mismatch: true,
      ownershipUnknown: false,
      queryIgnored: false
    })
  })

  it('查询串与资源一致时不算 mismatch', () => {
    expect(resolveResourceProject('proj-1', 'proj-1')).toMatchObject({
      projectId: 'proj-1',
      verified: true,
      mismatch: false,
      ownershipUnknown: false,
      queryIgnored: false
    })
  })

  it('资源归属缺失时不把查询串当成已验证归属', () => {
    expect(resolveResourceProject('', 'proj-query')).toEqual({
      projectId: '',
      actualProjectId: '',
      queryProjectId: 'proj-query',
      verified: false,
      mismatch: false,
      ownershipUnknown: true,
      queryIgnored: true
    })
    expect(resolveResourceProject(undefined, undefined)).toMatchObject({
      projectId: '',
      verified: false,
      ownershipUnknown: true,
      queryIgnored: false
    })
  })

  it('查询串缺失时使用资源归属', () => {
    expect(resolveResourceProject('proj-1', undefined)).toMatchObject({
      projectId: 'proj-1',
      verified: true,
      mismatch: false
    })
  })

  it('数组/空白查询值按首个非空字符串处理，重复键含不同项目视为 mismatch', () => {
    expect(resolveResourceProject('proj-1', ['', 'proj-2']).mismatch).toBe(true)
    expect(resolveResourceProject('proj-1', ['proj-1', 'proj-2']).mismatch).toBe(true)
    expect(resolveResourceProject('proj-1', ['proj-1', 'proj-1'])).toMatchObject({
      projectId: 'proj-1',
      mismatch: false
    })
    expect(resolveResourceProject('proj-1', '   ')).toMatchObject({
      projectId: 'proj-1',
      mismatch: false
    })
  })
})

describe('查询串同步、清理与跨页链接', () => {
  it('withProjectQuery 保留其它键并覆盖 project_id（仅非 mismatch 的正常同步使用）', () => {
    expect(withProjectQuery({ prepare: '1', project_id: 'old' }, 'new')).toEqual({
      prepare: '1',
      project_id: 'new'
    })
    expect(withProjectQuery(undefined, 'p1')).toEqual({ project_id: 'p1' })
  })

  it('mismatch 清理只保留实际项目与合法站内返回路径，不继承旧项目参数', () => {
    expect(
      sanitizeResourceSyncQuery(
        {
          project_id: 'old',
          file_id: 'file-old',
          artifact_id: 'artifact-old',
          source: 'project-old',
          task_id: 'task-old',
          import: 'pr-old',
          addProtein: '1',
          prepare: '1',
          create: 'with-protein',
          redirect: '/projects/new/targets?tab=1',
          returnTo: '/structures/s-new',
          from: '/projects/new/results',
          back: '//evil.example/path',
          extra: 'unknown'
        },
        'new'
      )
    ).toEqual({
      project_id: 'new',
      redirect: '/projects/new/targets?tab=1',
      returnTo: '/structures/s-new',
      from: '/projects/new/results'
    })
  })

  it('归属未知清理移除 project_id 与不可信参数，保留合法站内返回路径', () => {
    expect(
      sanitizeUnknownOwnershipQuery({
        project_id: 'query-project',
        file_id: 'file-old',
        artifact_id: 'artifact-old',
        source: 'old-source',
        import: 'pr-1',
        redirect: '/workspace',
        returnTo: '/projects/p1/targets',
        from: 'https://evil.example/path',
        back: '/\\evil',
        other: '/projects/p1'
      })
    ).toEqual({
      redirect: '/workspace',
      returnTo: '/projects/p1/targets'
    })
  })

  it('isSameQueryRecord 识别等价查询串，避免无意义 replace', () => {
    expect(isSameQueryRecord({ project_id: 'p1' }, { project_id: 'p1' })).toBe(true)
    expect(isSameQueryRecord({ project_id: ['p1'] }, { project_id: 'p1' })).toBe(true)
    expect(isSameQueryRecord({}, { project_id: 'p1' })).toBe(false)
    expect(isSameQueryRecord({ project_id: 'p2' }, { project_id: 'p1' })).toBe(false)
  })

  it('shouldSyncProjectQuery 只在需要修正时返回 true', () => {
    expect(shouldSyncProjectQuery({}, 'p1')).toBe(true)
    expect(shouldSyncProjectQuery({ project_id: 'p2' }, 'p1')).toBe(true)
    expect(shouldSyncProjectQuery({ project_id: 'p1' }, 'p1')).toBe(false)
    expect(shouldSyncProjectQuery({ project_id: 'p1' }, '')).toBe(false)
  })

  it('appendProjectQuery 保留已有查询参数并编码项目编号', () => {
    expect(appendProjectQuery('/targets/t1', 'p 1')).toBe('/targets/t1?project_id=p%201')
    expect(appendProjectQuery('/targets/t1?import=pr1', 'p1')).toBe(
      '/targets/t1?import=pr1&project_id=p1'
    )
    expect(appendProjectQuery('/targets/t1', '')).toBe('/targets/t1')
  })

  it('跨页路径都带 project_id，便于刷新/后退恢复归属', () => {
    expect(buildTargetDetailPath('t/1', 'p1')).toBe('/targets/t%2F1?project_id=p1')
    expect(buildProteinPredictPath('pr1', 'p1')).toBe('/proteins/pr1/predict?project_id=p1')
    expect(buildStructureDetailPath('s1', 'p1')).toBe('/structures/s1?project_id=p1')
    expect(buildPocketResiduesPath('pk1', 'p1')).toBe('/pockets/pk1/residues?project_id=p1')
  })
})

describe('ResourceProjectBanner', () => {
  it('展示实际项目归属链接，并在 mismatch 时给出提示', async () => {
    const { default: ResourceProjectBanner } = await import(
      '../../components/targets/ResourceProjectBanner.vue'
    )
    const wrapper = mount(ResourceProjectBanner, {
      props: { projectId: 'proj-actual', mismatch: true },
      global: {
        stubs: {
          RouterLink: { props: ['to'], template: '<a :to="to"><slot /></a>' },
          AAlert: {
            props: ['message', 'description'],
            template: '<div role="alert">{{ message }} {{ description }}<slot name="action" /></div>'
          }
        }
      }
    })
    await flushPromises()

    expect(wrapper.get('[data-testid="resource-project-banner"]').attributes('data-project-id')).toBe(
      'proj-actual'
    )
    expect(wrapper.get('[data-testid="resource-project-overview-link"]').attributes('to')).toBe(
      '/projects/proj-actual'
    )
    expect(wrapper.get('[data-testid="project-attribution-mismatch"]').text()).toContain(
      'targets.project.mismatch'
    )
  })

  it('归属未知时提示并引导核实，不展示项目归属链接', async () => {
    const { default: ResourceProjectBanner } = await import(
      '../../components/targets/ResourceProjectBanner.vue'
    )
    const wrapper = mount(ResourceProjectBanner, {
      props: { projectId: '', ownershipUnknown: true },
      global: {
        stubs: {
          RouterLink: { props: ['to'], template: '<a :to="to"><slot /></a>' },
          AAlert: {
            props: ['message', 'description'],
            template: '<div role="alert">{{ message }} {{ description }}<slot name="action" /></div>'
          }
        }
      }
    })
    await flushPromises()

    expect(wrapper.find('[data-testid="resource-project-banner"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="project-ownership-unknown"]').text()).toContain(
      'targets.project.unknown'
    )
    expect(wrapper.get('[data-testid="project-unknown-verify-link"]').attributes('to')).toBe(
      '/workspace'
    )
  })

  it('项目列表已加载时优先展示项目名称而非占位文案', async () => {
    mockActiveProjects.items = [{ id: 'proj-egfr', name: 'EGFR 抑制剂研发项目' }]
    try {
      const { default: ResourceProjectBanner } = await import(
        '../../components/targets/ResourceProjectBanner.vue'
      )
      const wrapper = mount(ResourceProjectBanner, {
        props: { projectId: 'proj-egfr' },
        global: {
          stubs: {
            RouterLink: { props: ['to'], template: '<a :to="to"><slot /></a>' },
            AAlert: {
              props: ['message', 'description'],
              template: '<div role="alert">{{ message }} {{ description }}<slot name="action" /></div>'
            }
          }
        }
      })
      await flushPromises()
      expect(wrapper.get('[data-testid="resource-project-overview-link"]').text()).toBe(
        'EGFR 抑制剂研发项目'
      )
    } finally {
      mockActiveProjects.items = []
    }
  })
})
