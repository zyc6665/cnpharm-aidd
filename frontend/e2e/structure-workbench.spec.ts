import { expect, test, type Page, type Route } from '@playwright/test'
import path from 'node:path'
import fs from 'node:fs'

function envelope(data: unknown) {
  return { code: 200, message: 'success', data }
}

async function json(route: Route, data: unknown) {
  await route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(envelope(data)),
  })
}

async function seedAuth(page: Page) {
  await page.context().addCookies([
    { name: 'cpumodel_access', value: 'e2e-access-token', domain: '127.0.0.1', path: '/' },
    { name: 'cpumodel_refresh', value: 'e2e-refresh-token', domain: '127.0.0.1', path: '/api/v1/auth' },
    { name: 'cpumodel_csrf', value: 'e2e-csrf-token', domain: '127.0.0.1', path: '/' },
  ])
}

/** 构造一段 12 残基标准 α-螺旋 PDB，并生成刚体旋转 + 平移后的副本用于真实验证叠合与坐标导出。 */
function buildHelixPdb(transform?: { dx: number; dy: number; dz: number; rotZDeg: number }): string {
  const rad = ((transform?.rotZDeg ?? 0) * Math.PI) / 180
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  const dx = transform?.dx ?? 0
  const dy = transform?.dy ?? 0
  const dz = transform?.dz ?? 0
  const seq = ['ALA', 'LEU', 'VAL', 'GLU', 'LYS', 'GLY', 'SER', 'THR', 'ALA', 'ILE', 'GLN', 'ARG']

  const lines: string[] = ['HEADER    E2E HELIX TEST']
  let atomSerial = 1
  for (let i = 0; i < seq.length; i += 1) {
    const resSeq = i + 1
    const resName = seq[i]!
    const angle = i * (100 * Math.PI) / 180
    const zBase = i * 1.5
    const atoms: Array<[string, number, number, number, string]> = [
      ['N', 2.2 * Math.cos(angle - 0.35), 2.2 * Math.sin(angle - 0.35), zBase - 0.5, 'N'],
      ['CA', 2.3 * Math.cos(angle), 2.3 * Math.sin(angle), zBase, 'C'],
      ['C', 2.2 * Math.cos(angle + 0.35), 2.2 * Math.sin(angle + 0.35), zBase + 0.5, 'C'],
      ['O', 2.9 * Math.cos(angle + 0.45), 2.9 * Math.sin(angle + 0.45), zBase + 0.9, 'O'],
    ]
    for (const [atomName, ax, ay, az, elem] of atoms) {
      const rx = ax * cos - ay * sin + dx
      const ry = ax * sin + ay * cos + dy
      const rz = az + dz
      const serial = String(atomSerial).padStart(5, ' ')
      const nameCol = atomName.padEnd(3, ' ').padStart(4, ' ')
      const resCol = String(resSeq).padStart(4, ' ')
      const xCol = rx.toFixed(3).padStart(8, ' ')
      const yCol = ry.toFixed(3).padStart(8, ' ')
      const zCol = rz.toFixed(3).padStart(8, ' ')
      lines.push(`ATOM  ${serial} ${nameCol} ${resName} A${resCol}    ${xCol}${yCol}${zCol}  1.00 20.00           ${elem}  `)
      atomSerial += 1
    }
  }
  lines.push('TER')
  lines.push('END')
  return lines.join('\n')
}

test('三维结构分析：从左侧栏进入、导入项目多结构、叠合计算 RMSD 并分别导出', async ({ page }) => {
  await seedAuth(page)
  const pageErrors: string[] = []
  page.on('pageerror', err => pageErrors.push(err.message))

  const refPdb = buildHelixPdb()
  const mobilePdb = buildHelixPdb({ dx: 24, dy: -8, dz: 10, rotZDeg: 65 })

  await page.route('**/api/v1/**', async (route) => {
    const pathname = new URL(route.request().url()).pathname
    if (pathname.endsWith('/users/me')) {
      await json(route, { id: 'u1', email: 'e2e@example.invalid', username: 'E2E', role: 'user', status: 'active' })
    } else if (pathname.endsWith('/projects')) {
      await json(route, {
        items: [{ id: 'p1', name: 'EGFR 演示项目', status: 'active', role: 'owner', created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z' }],
      })
    } else if (pathname.endsWith('/projects/p1/artifacts')) {
      await json(route, {
        items: [
          {
            id: 'art-ref',
            project_id: 'p1',
            name: 'EGFR 参考结构',
            artifact_type: 'protein_structure',
            semantic_type: 'protein_structure',
            standard_type: 'protein_structure',
            standard_version: 1,
            latest_version: {
              id: 'ver-ref',
              version: 1,
              filename: 'egfr_ref.pdb',
              size_bytes: refPdb.length,
              sha256: 'a'.repeat(64),
              status: 'available',
              created_at: '2026-12-01T00:00:00Z',
            },
            created_at: '2026-12-01T00:00:00Z',
            updated_at: '2026-12-01T00:00:00Z',
          },
          {
            id: 'art-mob',
            project_id: 'p1',
            name: 'EGFR 预测构象',
            artifact_type: 'protein_structure',
            semantic_type: 'protein_structure',
            standard_type: 'protein_structure',
            standard_version: 1,
            latest_version: {
              id: 'ver-mob',
              version: 2,
              filename: 'egfr_pred.pdb',
              size_bytes: mobilePdb.length,
              sha256: 'b'.repeat(64),
              status: 'available',
              created_at: '2026-12-02T00:00:00Z',
            },
            created_at: '2026-12-02T00:00:00Z',
            updated_at: '2026-12-02T00:00:00Z',
          },
        ],
        total: 2,
        page: 1,
        page_size: 100,
        total_pages: 1,
      })
    } else if (pathname.endsWith('/artifacts/art-ref/versions/ver-ref/download')) {
      await route.fulfill({ status: 200, contentType: 'chemical/x-pdb', body: refPdb })
    } else if (pathname.endsWith('/artifacts/art-mob/versions/ver-mob/download')) {
      await route.fulfill({ status: 200, contentType: 'chemical/x-pdb', body: mobilePdb })
    } else {
      await json(route, { items: [], total: 0 })
    }
  })

  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/viewer')
  await expect(page.getByRole('link', { name: '三维结构分析' })).toBeVisible()
  await expect(page).toHaveURL(/\/viewer$/)
  await expect(page.getByTestId('viewer-object-panel')).toBeVisible()
  await expect(page.getByTestId('viewer-canvas-host')).toBeVisible()

  // 从项目导入两个蛋白结构
  await page.getByTestId('viewer-import-project-btn').click()
  await expect(page.getByText('egfr_ref.pdb')).toBeVisible()
  await page.getByText('EGFR 参考结构').click()
  await page.getByText('EGFR 预测构象').click()
  await page.getByRole('button', { name: /导入选中 \(2\)/ }).click()

  await expect(page.getByText('结构对象 (2)')).toBeVisible({ timeout: 15000 })
  // 等待 MolStar 完成渲染
  await page.waitForTimeout(1500)

  const shotDir = process.env.VIEWER_SHOT_DIR
  if (shotDir) {
    fs.mkdirSync(shotDir, { recursive: true })
    await page.screenshot({ path: path.join(shotDir, 'viewer-before-align.png') })
  }

  // 执行叠合
  await page.getByTestId('viewer-align-run-btn').click()
  await expect(page.getByTestId('viewer-align-panel')).toContainText(/RMSD\s+0\.00\s*Å/, { timeout: 15000 })
  await page.waitForTimeout(1200)

  if (shotDir) {
    await page.screenshot({ path: path.join(shotDir, 'viewer-after-align.png') })
  }

  // 分别单独导出 PDB 并验证叠合后坐标已接近参考结构
  const mobileCard = page.locator('.object-card').nth(1)
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    mobileCard.getByRole('button', { name: 'PDB' }).click(),
  ])
  expect(download.suggestedFilename()).toBe('egfr_pred_aligned.pdb')
  const downloadPath = await download.path()
  expect(downloadPath).toBeTruthy()
  const exportedPdb = fs.readFileSync(downloadPath!, 'utf8')
  const firstRefCa = refPdb.split('\n').find(line => line.startsWith('ATOM  ') && line.includes(' CA '))!
  const firstExpCa = exportedPdb.split('\n').find(line => line.startsWith('ATOM  ') && line.includes(' CA '))!
  const refX = Number.parseFloat(firstRefCa.slice(30, 38))
  const expX = Number.parseFloat(firstExpCa.slice(30, 38))
  expect(Math.abs(expX - refX)).toBeLessThan(0.05)

  // 切换浅色背景截图验证
  await page.getByRole('button', { name: '浅色背景' }).click()
  await page.waitForTimeout(600)
  if (shotDir) {
    await page.screenshot({ path: path.join(shotDir, 'viewer-light-bg.png') })
  }

  expect(pageErrors).toEqual([])
})
