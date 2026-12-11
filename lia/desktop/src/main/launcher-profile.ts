import { existsSync, realpathSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'

/** Keep the original cipher profile when present, independent of package name. */
export function launcherProfilePath(appData: string, exists: (path: string) => boolean = existsSync) {
  const previous = join(appData, '@lia', 'lia-app')
  return exists(previous) ? previous : join(appData, 'Lia', 'launcher-profile')
}

/** The opt-in preview keeps Chromium and Stage in distinct folders of a test profile. */
export function isolatedLauncherProfile(isPackaged: boolean, enabled: boolean, productDirectory: string | undefined) {
  if (isPackaged || !enabled)
    return undefined
  if (!productDirectory || !isAbsolute(productDirectory))
    throw new Error('A prévia integrada precisa do caminho absoluto do perfil de teste.')
  return join(productDirectory, 'native-launcher-profile')
}

export function sameProfileDirectory(left: string, right: string) {
  const canonical = (path: string) => {
    try {
      return realpathSync(path).toLowerCase()
    }
    catch {
      return resolve(path).toLowerCase()
    }
  }
  return canonical(left) === canonical(right)
}
