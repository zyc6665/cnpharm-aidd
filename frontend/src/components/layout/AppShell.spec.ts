import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const FRONTEND_ROOT = resolve(__dirname, '../../..')

describe('P0 shell, CSP, and offline compliance contracts (#698)', () => {
  it('prevents collapsed sidebar hover expansion from covering admin submenu and avoids 1px logo crush', () => {
    const shellSource = readFileSync(
      resolve(FRONTEND_ROOT, 'src/components/layout/AppShell.vue'),
      'utf-8',
    )

    expect(shellSource).toContain(
      '.sidebar-collapsed:not(.sidebar-hover-suppressed):not(.admin-mode) .shell-sidebar:hover',
    )
    expect(shellSource).toContain('.sidebar-collapsed .brand-link {\n  display: none;\n}')
    expect(shellSource).toContain('data-testid="sidebar-login"')
  })

  it('externalizes theme initialization script out of index.html to satisfy strict CSP', () => {
    const indexHtml = readFileSync(resolve(FRONTEND_ROOT, 'index.html'), 'utf-8')
    const themeInitScript = readFileSync(
      resolve(FRONTEND_ROOT, 'public/theme-init.js'),
      'utf-8',
    )

    expect(indexHtml).toContain('<script src="%BASE_URL%theme-init.js"></script>')
    expect(indexHtml).not.toMatch(/<script(?:\s[^>]*)?>\s*[^<]+<\/script>/)
    expect(themeInitScript).toContain("cpumodel_theme")
    expect(themeInitScript).toContain("setAttribute('data-theme', theme)")
  })

  it('allows data: in nginx connect-src for Mol* embedded binary fetches', () => {
    const nginxConf = readFileSync(resolve(FRONTEND_ROOT, 'nginx.conf'), 'utf-8')
    const cspLines = nginxConf
      .split(/\r?\n/)
      .filter((line) => line.includes('Content-Security-Policy'))

    expect(cspLines.length).toBeGreaterThanOrEqual(3)
    for (const line of cspLines) {
      expect(line).toContain("connect-src 'self' blob: data:")
    }
  })
})
