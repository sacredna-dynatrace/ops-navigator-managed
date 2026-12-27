<#
  Keeps Ops Navigator running on this Windows PC while you are signed in. For this user only; no administrator rights.

    powershell -ExecutionPolicy Bypass -File scripts\windows\autostart.ps1 install     start at every sign-in, and now
    ... autostart.ps1 status | start | stop | restart
    ... autostart.ps1 uninstall

  Every five minutes Windows starts it again if it is gone. keep-running.mjs restarts the app when only the app ends,
  but a software deployment that closes every node.exe ends both. After stop it stays off, also at sign-in, until start.
#>
param([Parameter(Mandatory)][ValidateSet("install", "uninstall", "start", "stop", "restart", "status")][string]$Action)
$ErrorActionPreference = "Stop"
$TaskName = "Ops Navigator Managed"
$Root = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$Runner = Join-Path $PSScriptRoot "keep-running.mjs"
$App = Join-Path $Root "server\dist\index.js"

function Get-Task { Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue }

# Only processes of this folder, started by the task: the runner first, so that it does not start the app again.
function Get-Own {
  $all = Get-CimInstance Win32_Process -Filter "Name='node.exe'"
  $runners = @($all | Where-Object { $_.CommandLine -and $_.CommandLine.IndexOf($Runner, [StringComparison]::OrdinalIgnoreCase) -ge 0 })
  $apps = @($all | Where-Object { $_.CommandLine -and $_.CommandLine.IndexOf($App, [StringComparison]::OrdinalIgnoreCase) -ge 0 })
  $children = @($all | Where-Object { $apps.ProcessId -contains $_.ParentProcessId })
  @($runners) + @($apps) + @($children)
}

function Stop-Own {
  # Disabled first, so that the five-minute check does not start it again.
  if (Get-Task) { Disable-ScheduledTask -TaskName $TaskName | Out-Null; Stop-ScheduledTask -TaskName $TaskName }
  foreach ($process in @(Get-Own)) { Stop-Process -Id $process.ProcessId -Force -ErrorAction SilentlyContinue }
}

function Get-Port {
  $config = Join-Path $Root "config\app.yaml"
  if ((Test-Path $config) -and ((Get-Content $config -Raw) -match '(?m)^\s+port:\s*(\d+)')) { return $Matches[1] }
  return 8080
}

function Test-App {
  try { (Invoke-RestMethod -Uri "http://127.0.0.1:$(Get-Port)/api/health" -TimeoutSec 10).version } catch { $null }
}

function Show-Status {
  $task = Get-Task
  $own = @(Get-Own)
  $version = Test-App
  Write-Host "Starts at sign-in: $(if (-not $task) { 'no' } elseif ($task.State -eq 'Disabled') { 'no, stopped; autostart.ps1 start turns it on again' } elseif (@($task.Triggers).Count -gt 1) { 'yes, and checked every 5 minutes' } else { 'yes; run install again to have it checked every 5 minutes' })"
  Write-Host "Running:           $(if ($own.Count) { 'yes, processes ' + ($own.ProcessId -join ', ') } else { 'no' })"
  Write-Host "Answers:           $(if ($version) { "yes, version $version, http://localhost:$(Get-Port)" } else { 'no' })"
  Write-Host "Log:               $(Join-Path $Root 'data\logs\app.log')"
}

function Start-Own {
  if (-not (Get-Task)) { throw "Not installed. Run: autostart.ps1 install" }
  if (@(Get-Own).Count -eq 0) {
    $listener = Get-NetTCPConnection -LocalPort (Get-Port) -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($listener) { throw "Port $(Get-Port) is used by process $($listener.OwningProcess), for example npm run dev or npm start. Close it first." }
    Enable-ScheduledTask -TaskName $TaskName | Out-Null
    Start-ScheduledTask -TaskName $TaskName
  }
  foreach ($try in 1..30) { if (Test-App) { break }; Start-Sleep -Seconds 1 }
  Show-Status
}

switch ($Action) {
  "install" {
    if (-not (Test-Path $App)) { throw "The app is not built. Run: npm run build" }
    $node = (Get-Command node -CommandType Application | Select-Object -First 1).Source
    $user = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
    # conhost --headless: no console window.
    $run = New-ScheduledTaskAction -Execute "$env:SystemRoot\System32\conhost.exe" -Argument "--headless `"$node`" `"$Runner`"" -WorkingDirectory $Root
    # IgnoreNew below: while it runs, the check does nothing. It only runs while the user is signed in.
    $triggers = @((New-ScheduledTaskTrigger -AtLogOn -User $user), (New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 5)))
    $principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
    $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero)
    Stop-Own
    Register-ScheduledTask -TaskName $TaskName -Action $run -Trigger $triggers -Principal $principal -Settings $settings -Force -Description "Runs $App and starts it again when it ends. Remove with scripts\windows\autostart.ps1 uninstall." | Out-Null
    Start-Own
  }
  "uninstall" { Stop-Own; if (Get-Task) { Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false }; Show-Status }
  "start" { Start-Own }
  "stop" { Stop-Own; Show-Status }
  "restart" { Stop-Own; Start-Own }
  "status" { Show-Status }
}
