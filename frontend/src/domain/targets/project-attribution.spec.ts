import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import {
  appendProjectQuery,
  buildPocketResiduesPath,
  buildProteinPredictPath,
  buildStructureDetailPath,
  buildTargetDetailPath,
  resolveResourceProject,
  shouldSyncProjectQuery,
  withProjectQuery
} from './project-attribution'

vi.mock('vue-router', () => ({
  useRoute: () => ({ params: {}, query: {}, path: '/' }),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() })
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key })
}))

describe('resolveResourceProject', () => {
  it('资源实际归属优先于查询串', () => {
    expect(resolveResourceProject('proj-actual', 'proj-query')).toEqual({
      projectId: 'proj-actual',
      actualProjectId: 'proj-actual',
      queryProjectId: 'proj-query',
      mismatch: true
    })
  })

  it('查询串与资源一致时不算 mismatch', () => {
    expect(resolveResourceProject('proj-1', 'proj-1')).toMatchObject({
      projectId: 'proj-1',
      mismatch: false
    })
  })

  it('查询串缺失时使用资源归属；资源缺失时回退查询串', () => {
    expect(resolveResourceProject('proj-1', undefined)).toMatchObject({
      projectId: 'proj-1',
      mismatch: false
    })
    expect(resolveResourceProject('', 'proj-query')).toMatchObject({
      projectId: 'proj-query',
      mismatch: false
    })
    expect(resolveResourceProject(undefined, undefined).projectId).toBe('')
  })

  it('数组/空白查询值按首个非空字符串处理', () => {
    expect(resolveResourceProject('proj-1', ['', 'proj-2']).mismatch).toBe(true)
    expect(resolveResourceProject('proj-1', '   ')).toMatchObject({
      projectId: 'proj-1',
      mismatch: false
    })
  })
})

describe('查询串同步与跨页链接', () => {
  it('withProjectQuery 保留其它键并覆盖 project_id', () => {
    expect(withProjectQuery({ prepare: '1', project_id: 'old' }, 'new')).toEqual({
      prepare: '1',
      project_id: 'new'
    })
    expect(withProjectQuery(undefined, 'p1')).toEqual({ project_id: 'p1' })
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
            template: '<div role="alert">{{ message }} {{ description }}</div>'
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
})
