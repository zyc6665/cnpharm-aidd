import { expect, test, type Page, type Route } from '@playwright/test'

/**
 * 本地 mock 回归：项目总览先选空筛选，再点「历史产出物」入口。
 *
 * 断言：地址与界面筛选一致、实际切回最近筛选、已有两条产物都进入视口可见范围。
 * 不访问真实后端或外部服务。
 */
const projectId = 'e2e-proj-1'

function envelope(data: unknown) {
  return { code: 200, message: 'success', data }
}

async function json(route: Route, data: unknown) {
  await route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(envelope(data))
  })
}

async function seedAuth(page: Page) {
  await page.context().addCookies([
    { name: 'cpumodel_access', value: 'e2e-access-token', domain: '127.0.0.1', path: '/' },
    {
      name: 'cpumodel_refresh',
      value: 'e2e-refresh-token',
      domain: '127.0.0.1',
      path: '/api/v1/auth'
    },
    { name: 'cpumodel_csrf', value: 'e2e-csrf-token', domain: '127.0.0.1', path: '/' }
  ])
}

function artifact(id: string, name: string) {
  return {
    id,
    project_id: projectId,
    artifact_type: 'protein_structure',
    semantic_type: 'protein_structure',
    standard_type: 'protein_structure',
    standard_version: 1,
    name,
    latest_version: {
      id: `${id}-v1`,
      version: 1,
      filename: `${id}.pdb`,
      content_type: 'chemical/x-pdb',
      size_bytes: 2048,
      sha256: 'a'.repeat(64),
      status: 'available',
      created_at: '2026-07-31T08:20:00Z'
    },
    created_at: '2026-07-31T08:20:00Z',
    updated_at: '2026-07-31T08:20:00Z'
  }
}

const recentArtifacts = [
  artifact('artifact-a', 'EGFR pocket'),
  artifact('artifact-b', 'EGFR structure B')
]

test('项目总览：空筛选点历史产出物入口后实际展示两条产物且在视口可见，URL 与界面一致', async ({
  page
}) => {
  await seedAuth(page)
  const project = {
    id: projectId,
    organization_id: 'org-1',
    created_by: 'user-1',
    name: 'EGFR 研究项目',
    goal: '寻找可成药结合口袋',
    status: 'active',
    model_policy: {},
    data_policy: {},
    role: 'owner',
    membership: { id: 'm-1', role: 'owner' },
    created_at: '2026-07-30T00:00:00Z',
    updated_at: '2026-07-31T00:00:00Z'
  }
  const overview = {
    project,
    counts: {
      artifacts: 2,
      tasks: 1,
      workflows: 0,
      targets: 1,
      structures: 0,
      pockets: 0,
      candidates: 0,
      candidate_sets: 0
    },
    artifacts: recentArtifacts,
    tasks: [
      {
        id: 'task-1',
        name: '项目口袋识别',
        status: 'running',
        progress: 35,
        tool_id: 'tool-1',
        tool_name: 'LVpocket',
        tool_slug: 'lvpocket',
        created_at: '2026-07-31T08:00:00Z',
        updated_at: '2026-07-31T08:10:00Z'
      }
    ],
    workflows: []
  }

  await page.route('**/api/v1/**', async route => {
    const req = route.request()
    const url = new URL(req.url())
    const path = url.pathname
    if (path.endsWith('/users/me')) {
      await json(route, {
        id: 'u1',
        email: 'e2e@example.invalid',
        username: 'E2E',
        role: 'user',
        status: 'active'
      })
    } else if (path === '/api/v1/projects') {
      await json(route, { items: [project], total: 1 })
    } else if (path.endsWith(`/projects/${projectId}/overview`)) {
      await json(route, overview)
    } else if (path.endsWith(`/projects/${projectId}/artifacts`)) {
      const model = url.searchParams.get('metadata_model_name')
      const standardType = url.searchParams.get('standard_type')
      if (model === 'MolP-PC') {
        await json(route, { items: [], total: 0, page: 1, page_size: 20 })
      } else if (standardType === 'protein_structure') {
        await json(route, {
          items: [artifact('artifact-a', 'EGFR pocket')],
          total: 1,
          page: 1,
          page_size: 20
        })
      } else {
        await json(route, { items: recentArtifacts, total: 2, page: 1, page_size: 20 })
      }
    } else {
      await json(route, { items: [] })
    }
  })

  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(`/projects/${projectId}`)
  await expect(page.getByTestId('project-overview-name')).toHaveText('EGFR 研究项目')
  await expect(page.getByTestId('project-artifacts-entry')).toBeVisible()

  // 先选空筛选：MolP-PC 无匹配产物。
  await page.getByTestId('artifact-filter-preset').filter({ hasText: 'MolP-PC' }).click()
  await expect(page).toHaveURL(new RegExp(`/projects/${projectId}\\?artifact_filter=molp_pc$`))
  await expect(page.getByText('没有匹配的产出物')).toBeVisible()
  await expect(page.getByText('EGFR pocket')).toHaveCount(0)

  // 点击历史产出物入口：实际切回最近筛选并滚动到产出物清单。
  await page.getByTestId('project-artifacts-entry').click()
  await expect(page).toHaveURL(
    new RegExp(`/projects/${projectId}\\?artifact_filter=recent#project-artifacts$`)
  )
  await expect(
    page.locator('[data-testid="artifact-filter-preset"].is-active')
  ).toHaveText('最近')
  // U44-3 起总览还多了一块「从历史产物继续使用」面板，它也会渲染产物名；
  // 这里要断言的是「产出物清单」里的行，必须按 .resource-row 收敛，避免 strict 冲突。
  await expect(
    page.locator('.resource-row').filter({ hasText: 'EGFR pocket' }).first()
  ).toBeVisible()
  await expect(
    page.locator('.resource-row').filter({ hasText: 'EGFR structure B' }).first()
  ).toBeVisible()

  // 两条产物都完整落在当前视口内，而不只是 DOM 存在。
  const viewport = page.viewportSize()!
  for (const name of ['EGFR pocket', 'EGFR structure B']) {
    const row = page.locator('.resource-row').filter({ hasText: name }).first()
    await expect(row).toBeVisible()
    const box = await row.boundingBox()
    expect(box).not.toBeNull()
    expect(box!.y).toBeGreaterThanOrEqual(0)
    expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height)
  }
  const artifactsTop = await page
    .locator('#project-artifacts')
    .evaluate(element => element.getBoundingClientRect().top)
  expect(artifactsTop).toBeGreaterThanOrEqual(0)
  expect(artifactsTop).toBeLessThan(viewport.height / 2)
})
