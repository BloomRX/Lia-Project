import { join, resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

import { isolatedLauncherProfile, launcherProfilePath, sameProfileDirectory } from './launcher-profile'

describe('launcher cipher profile', () => {
  it('isolates the preview profile only for the explicit unpackaged run', () => {
    const root = resolve('fixture', 'preview-product')
    expect(isolatedLauncherProfile(false, true, root)).toBe(join(root, 'native-launcher-profile'))
    expect(isolatedLauncherProfile(false, false, root)).toBeUndefined()
    expect(isolatedLauncherProfile(true, true, root)).toBeUndefined()
    expect(() => isolatedLauncherProfile(false, true, undefined)).toThrow(/caminho absoluto/)
    expect(() => isolatedLauncherProfile(false, true, 'relative')).toThrow(/caminho absoluto/)
  })
  it('keeps the original profile rather than changing cipher when package name changes', () => {
    const data = join('fixture', 'AppData')
    const previous = join(data, '@lia', 'lia-app')
    expect(launcherProfilePath(data, path => path === previous)).toBe(previous)
  })
  it('separates a fresh Launcher from the Stage product root', () => {
    const data = join('fixture', 'AppData')
    const profile = launcherProfilePath(data, () => false)
    expect(profile).toBe(join(data, 'Lia', 'launcher-profile'))
    expect(sameProfileDirectory(profile, join(data, 'Lia'))).toBe(false)
    expect(sameProfileDirectory(profile, profile.toUpperCase())).toBe(true)
  })
})
