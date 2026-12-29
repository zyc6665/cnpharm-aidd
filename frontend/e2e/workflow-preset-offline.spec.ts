import { expect, test, type Page, type Route } from '@playwright/test'

const projectId = 'e2e-project'

function apiResponse(data: unknown) {
  return { code: 200, message: 'success', data }
}

async function fulfillJson(route: Route, data: unknown) {
  await route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(apiResponse(data)),
  })
}

async function installWorkflowMocks(page: Page) {
  // 认证已改为 httpOnly Cookie（cpumodel_access/cpumodel_refresh）+ 可读 CSRF Cookie，
  // 不能再只写 localStorage。这里预置 Cookie，模拟已登录会话。
  await page.context().addCookies([
    { name: 'cpumodel_access', value: 'e2e-access-token', domain: '127.0.0.1', path: '/' },
    { name: 'cpumodel_refresh', value: 'e2e-refresh-token', domain: '127.0.0.1', path: '/api/v1/auth' },
    { name: 'cpumodel_csrf', value: 'e2e-csrf-token', domain: '127.0.0.1', path: '/' },
  ])

  await page.route('**/api/v1/**', async route => {
    const request = route.request()
    const url = new URL(request.url())
    const path = url.pathname

    if (path.endsWith('/users/me')) {
      await fulfillJson(route, {
        id: 'e2e-user',
        email: 'e2e@example.com',
        username: 'E2E Owner',
        role: 'user',
        status: 'active',
      })
      return
    }

    if (path.endsWith(`/projects/${projectId}/artifacts`)) {
      await fulfillJson(route, { items: [] })
      return
    }

    if (path.endsWith('/workflows') || path.endsWith('/workflows/runs')) {
      await fulfillJson(route, { items: [], total: 0, page: 1, page_size: 100, total_pages: 0 })
      return
    }

    if (path.endsWith('/tools/workbench-groups')) {
      await fulfillJson(route, [])
      return
    }

    if (path.endsWith('/tools')) {
      await fulfillJson(route, { items: [], total: 0, page: 1, page_size: 100 })
      return
    }

    await route.fulfill({ status: 404, contentType: 'application/json', body: '{}' })
  })
}

test('工作流预设严格保留 3 条主预设并可正常切换', async ({ page }) => {
  await installWorkflowMocks(page)

  await page.goto(`/projects/${projectId}/workflow`)
  await page.getByTestId('workflow-preset-select').click()

  const dropdown = page.locator('.ant-select-dropdown')
  await expect(dropdown.getByRole('option', { name: '自由画布' })).toBeVisible()
  await expect(dropdown.getByRole('option', { name: '从头设计与成药性评估' })).toBeVisible()
  await expect(dropdown.getByRole('option', { name: '片段衍生与模板对接' })).toBeVisible()
  await expect(dropdown.getByRole('option', { name: '分子库 ADMET 筛选与对接' })).toBeVisible()

  await expect(dropdown.getByRole('option', { name: '配体结构到基础 ADMET' })).toHaveCount(0)
  await expect(dropdown.getByRole('option', { name: 'Protein PDB 到口袋预测' })).toHaveCount(0)
  await expect(dropdown.getByRole('option', { name: 'PubChem 到基础 ADMET' })).toHaveCount(0)

  await dropdown.getByRole('option', { name: '分子库 ADMET 筛选与对接' }).click()
  await expect(page.getByRole('heading', { name: '分子库 ADMET 筛选与对接' })).toBeVisible()
  await expect(page.getByText('分子表输入').first()).toBeVisible()
  await expect(page.getByText('RDKit 理化筛选').first()).toBeVisible()
  await expect(page.getByText('MolP-PC 基础 ADMET').first()).toBeVisible()
})

test('片段衍生与模板对接预设包含 GNINA 模板约束对接节点', async ({ page }) => {
  await installWorkflowMocks(page)

  await page.goto(`/projects/${projectId}/workflow`)
  await page.getByTestId('workflow-preset-select').click()
  await page.locator('.ant-select-dropdown').getByRole('option', { name: '片段衍生与模板对接' }).click()

  await expect(page.getByRole('heading', { name: '片段衍生与模板对接' })).toBeVisible()
  await expect(page.getByText('片段衍生分子生成').first()).toBeVisible()
  await expect(page.getByText('GNINA 模板约束对接').first()).toBeVisible()
})
