$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes

$diagnostics = if ($env:LIA_UIA_DIAGNOSTICS -eq '1') {
  [ordered]@{
    composerWindowSeen = $false
    composerRootSeen = $false
    composerFound = $false
    sendFound = $false
    invokeAtMs = $null
    invokeReturned = $false
    invokeReturnedAtMs = $null
    replyFound = $false
    replyFoundAtMs = $null
  }
}

function Wait-StageElement([string]$Name, $ControlType, [int]$Seconds) {
  $observeComposer = $null -ne $diagnostics -and $Name -eq 'Mensagem'
  $deadline = [datetime]::UtcNow.AddSeconds($Seconds)
  do {
    $stageProcess.Refresh()
    if ($stageProcess.HasExited) { throw 'O Stage encerrou antes de completar o ensaio.' }
    if ($stageProcess.MainWindowHandle -ne [IntPtr]::Zero) {
      if ($observeComposer) { $diagnostics.composerWindowSeen = $true }
      $window = [System.Windows.Automation.AutomationElement]::FromHandle($stageProcess.MainWindowHandle)
      if ($observeComposer -and $null -ne $window) { $diagnostics.composerRootSeen = $true }
      $conditions = @(
        [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::NameProperty, $Name)
        [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, $ControlType)
      )
      $match = $window.FindFirst([System.Windows.Automation.TreeScope]::Descendants,
        [System.Windows.Automation.AndCondition]::new([System.Windows.Automation.Condition[]]$conditions))
      if ($null -ne $match) { return $match }
    }
    Start-Sleep -Milliseconds 150
  } while ([datetime]::UtcNow -lt $deadline)
  throw "Controle do Stage indisponível: $Name"
}

try {
  $stageProcess = Get-Process -Id ([int]$env:LIA_UIA_STAGE_PID)
  if ($env:LIA_UIA_ENABLE_HISTORY -eq '1') {
    $summary = Wait-StageElement 'Histórico da conversa' ([System.Windows.Automation.ControlType]::Button) 8
    $summary.GetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern).Expand()
    $checkbox = Wait-StageElement 'Guardar histórico' ([System.Windows.Automation.ControlType]::CheckBox) 5
    $toggle = $checkbox.GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern)
    if ($toggle.Current.ToggleState -eq [System.Windows.Automation.ToggleState]::Off) { $toggle.Toggle() }
    $null = Wait-StageElement 'Histórico ativado.' ([System.Windows.Automation.ControlType]::Text) 8
  }
  if ($env:LIA_UIA_PREVIOUS_REPLY) {
    $null = Wait-StageElement $env:LIA_UIA_PREVIOUS_REPLY ([System.Windows.Automation.ControlType]::Text) 8
  }
  $message = Wait-StageElement 'Mensagem' ([System.Windows.Automation.ControlType]::Edit) 8
  if ($null -ne $diagnostics) { $diagnostics.composerFound = $true }
  $value = $message.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
  $value.SetValue($env:LIA_UIA_MESSAGE)
  $send = Wait-StageElement 'Enviar' ([System.Windows.Automation.ControlType]::Button) 4
  if ($null -ne $diagnostics) {
    $diagnostics.sendFound = $true
    $diagnostics.invokeAtMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  }
  $send.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
  if ($null -ne $diagnostics) {
    $diagnostics.invokeReturned = $true
    $diagnostics.invokeReturnedAtMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  }
  $null = Wait-StageElement $env:LIA_UIA_REPLY ([System.Windows.Automation.ControlType]::Text) ([int]$env:LIA_UIA_REPLY_SECONDS)
  if ($null -ne $diagnostics) {
    $diagnostics.replyFound = $true
    $diagnostics.replyFoundAtMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  }
}
finally {
  if ($null -ne $diagnostics) {
    try { $diagnostics | ConvertTo-Json -Compress }
    catch { '{}' }
  }
}
