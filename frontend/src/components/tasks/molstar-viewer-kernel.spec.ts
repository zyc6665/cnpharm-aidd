import { describe, expect, it, vi } from 'vitest'
import {
  createRevocableResourceRegistry,
  stripMolstarExternalLogo,
} from './molstar-viewer-kernel'

describe('createRevocableResourceRegistry', () => {
  it('revokes registered resources when cleared', () => {
    const revoke = vi.fn()
    const registry = createRevocableResourceRegistry()

    registry.add(revoke)
    registry.clear()

    expect(revoke).toHaveBeenCalledTimes(1)
  })

  it('does not revoke the same resources again after clearing', () => {
    const revoke = vi.fn()
    const registry = createRevocableResourceRegistry()

    registry.add(revoke)
    registry.clear()
    registry.clear()

    expect(revoke).toHaveBeenCalledTimes(1)
  })
})

describe('stripMolstarExternalLogo', () => {
  it('neutralizes existing and dynamically reinserted .msp-logo nodes in place without detaching from React parent', async () => {
    const host = document.createElement('div')
    const initialLogo = document.createElement('a')
    initialLogo.className = 'msp-logo'
    initialLogo.setAttribute('href', 'https://example.invalid')
    initialLogo.setAttribute('target', '_blank')
    host.appendChild(initialLogo)

    const dispose = stripMolstarExternalLogo(host)
    expect(host.contains(initialLogo)).toBe(true)
    expect(initialLogo.hasAttribute('href')).toBe(false)
    expect(initialLogo.hasAttribute('target')).toBe(false)
    expect(initialLogo.getAttribute('aria-hidden')).toBe('true')
    expect(initialLogo.style.display).toBe('none')

    const reinserted = document.createElement('a')
    reinserted.className = 'msp-logo'
    reinserted.setAttribute('href', 'https://example.invalid')
    host.appendChild(reinserted)
    await Promise.resolve()
    expect(host.contains(reinserted)).toBe(true)
    expect(reinserted.hasAttribute('href')).toBe(false)
    expect(reinserted.style.display).toBe('none')

    dispose()
    const afterDispose = document.createElement('a')
    afterDispose.className = 'msp-logo'
    afterDispose.setAttribute('href', 'https://example.invalid')
    host.appendChild(afterDispose)
    await Promise.resolve()
    expect(afterDispose.getAttribute('href')).toBe('https://example.invalid')
  })
})
