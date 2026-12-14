$TaskName = "TerrariumHostPresenceProbe"
$NodeExe = (Get-Command node).Source
$ScriptPath = Join-Path $PSScriptRoot "host-presence-probe.mjs"
$ProbeConfig = Join-Path $PSScriptRoot "probe-config.json"

if (-not (Test-Path $ProbeConfig)) {
    Copy-Item (Join-Path $PSScriptRoot "probe-config.example.json") $ProbeConfig
    Write-Output "Created $ProbeConfig - please fill in your X-Terrarium-Token before starting."
}

$Action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-WindowStyle Hidden -Command `"& '$NodeExe' '$ScriptPath'`""
$Trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$Settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable

Register-ScheduledTask -TaskName $TaskName -Action $Action -Trigger $Trigger -Settings $Settings -Force | Out-Null
Write-Output "Scheduled Task '$TaskName' registered successfully (using $ProbeConfig)."
