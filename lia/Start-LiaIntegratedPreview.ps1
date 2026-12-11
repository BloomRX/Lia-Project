param([switch]$PrepareOnly, [switch]$CheckOnly)

$ErrorActionPreference = 'Stop'
if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT) {
  throw 'A prévia integrada é para Windows.'
}
if ($PrepareOnly -and $CheckOnly) {
  throw 'Use -PrepareOnly ou -CheckOnly.'
}

function Invoke-PreviewPnpm([string]$Folder, [string[]]$Command) {
  & corepack pnpm@11.24.0 --dir $Folder @Command
  if ($LASTEXITCODE -ne 0) {
    throw "Falha ao preparar a prévia (código $LASTEXITCODE)."
  }
}

$runtime = Join-Path $PSScriptRoot 'runtime'
$stage = Join-Path $PSScriptRoot 'stage'
$launcher = Join-Path $PSScriptRoot 'desktop'
$electron = Join-Path $stage 'node_modules\electron\dist\electron.exe'
$entry = Join-Path $launcher 'out\main\index.js'

if ($PrepareOnly) {
  if (!(Get-Command corepack -ErrorAction SilentlyContinue)) {
    throw 'Instale o Node.js com Corepack antes de preparar a prévia.'
  }
  foreach ($folder in @($runtime, $stage, $launcher)) {
    Invoke-PreviewPnpm $folder @('install', '--frozen-lockfile', '--ignore-scripts')
  }
  Invoke-PreviewPnpm $runtime @('run', 'build')
  Invoke-PreviewPnpm $stage @('exec', 'electron-vite', 'build')
  Invoke-PreviewPnpm $launcher @('exec', 'electron-vite', 'build')
  if (!(Test-Path -LiteralPath $electron -PathType Leaf)) {
    Invoke-PreviewPnpm $stage @('exec', 'install-electron')
  }
}

foreach ($appFolder in @($launcher, $stage)) {
  foreach ($output in @('out\main\index.js', 'out\preload\index.cjs', 'out\renderer\index.html')) {
    if (!(Test-Path -LiteralPath (Join-Path $appFolder $output) -PathType Leaf)) {
      throw 'A prévia não foi compilada. Execute este roteiro com -PrepareOnly.'
    }
  }
}
if (!(Test-Path -LiteralPath $electron -PathType Leaf)) {
  throw 'O Electron da prévia está ausente. Execute este roteiro com -PrepareOnly.'
}

$localRoot = [Environment]::GetFolderPath([Environment+SpecialFolder]::LocalApplicationData)
if (!$localRoot) {
  throw 'O Windows não informou o diretório local do usuário.'
}
$profile = Join-Path $localRoot 'Lia-Desktop-Preview-Integrada'
$roaming = Join-Path $profile 'Roaming'
$local = Join-Path $profile 'Local'
$product = Join-Path $profile 'Produto'

if ($CheckOnly -or $PrepareOnly) {
  Write-Output "Prévia pronta. Perfil dedicado: $profile"
  return
}

$launcherProfile = Join-Path $product 'native-launcher-profile'
$stageProfile = Join-Path $product 'native-stage-profile'
foreach ($directory in @($profile, $roaming, $local, $product, $launcherProfile, $stageProfile)) {
  if (!(Test-Path -LiteralPath $directory)) {
    [System.IO.Directory]::CreateDirectory($directory) | Out-Null
  }
  $item = Get-Item -LiteralPath $directory -Force
  if (!$item.PSIsContainer -or ($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint)) {
    throw "O diretório da prévia é inválido: $directory"
  }
}

$start = New-Object System.Diagnostics.ProcessStartInfo
$start.FileName = $electron
$start.Arguments = ('"{0}"' -f $entry)
$start.WorkingDirectory = $launcher
$start.UseShellExecute = $false
foreach ($name in @($start.EnvironmentVariables.Keys)) {
  if ($name -like 'LIA_*' -or $name -like 'ELECTRON_*' -or $name -in @('APP_USER_DATA_PATH', 'NODE_OPTIONS')) {
    $start.EnvironmentVariables.Remove($name)
  }
}
$start.EnvironmentVariables['APPDATA'] = $roaming
$start.EnvironmentVariables['LOCALAPPDATA'] = $local
$start.EnvironmentVariables['LIA_USER_DATA'] = $product
$start.EnvironmentVariables['LIA_ISOLATED_PREVIEW'] = '1'

$preview = [System.Diagnostics.Process]::Start($start)
try {
  $preview.WaitForExit()
  exit $preview.ExitCode
}
finally {
  $preview.Dispose()
}
