import { test } from 'vitest'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')

function readSource(relativePath: string): string {
  return readFileSync(resolve(rootDir, relativePath), 'utf8')
}

test('项目设置页应成为成员管理入口', () => {
  const routerSource = readSource('src/router/index.ts')
  const overviewSource = readSource('src/views/projects/Overview.vue')
  const navSource = readSource('src/domain/projects/navigation.ts')
  const pagePath = resolve(rootDir, 'src/views/projects/Settings.vue')

  assert.equal(existsSync(pagePath), true)
  assert.equal(routerSource.includes("path: '/projects/:projectId/settings'"), true)
  assert.equal(routerSource.includes("name: 'ProjectSettings'"), true)
  assert.equal(overviewSource.includes('<ProjectWorkspaceNav'), true)
  assert.equal(navSource.includes('`/projects/${projectId}/settings`'), true)
  assert.equal(navSource.includes('项目设置'), true)
})

test('项目成员 API 与类型应覆盖列表、添加、改角色和移除', () => {
  const apiSource = readSource('src/api/projects.ts')
  const typeSource = readSource('src/types/projects.ts')

  assert.equal(typeSource.includes('ProjectMember'), true)
  assert.equal(typeSource.includes('ProjectMemberCreateInput'), true)
  assert.equal(typeSource.includes('ProjectMemberUpdateInput'), true)
  assert.equal(apiSource.includes('listProjectMembers'), true)
  assert.equal(apiSource.includes('addProjectMember'), true)
  assert.equal(apiSource.includes('updateProjectMember'), true)
  assert.equal(apiSource.includes('removeProjectMember'), true)
  assert.equal(apiSource.includes("`/projects/${projectId}/members`"), true)
})

test('项目设置页应调用成员接口并按项目角色展示管理操作', () => {
  const source = readSource('src/views/projects/Settings.vue')

  assert.equal(source.includes('listProjectMembers'), true)
  assert.equal(source.includes('listProjectMemberCandidates'), true)
  assert.equal(source.includes('addProjectMember'), true)
  assert.equal(source.includes('updateProjectMember'), true)
  assert.equal(source.includes('removeProjectMember'), true)
  assert.equal(source.includes('transferProjectOwner'), true)
  assert.equal(source.includes('canManageMembers'), true)
  // 严格遵循 #430 项目成员隔离：只有项目 owner 可管理成员，不再把平台 admin 当作项目角色。
  assert.equal(source.includes("project.value?.role === 'owner'"), true)
})
