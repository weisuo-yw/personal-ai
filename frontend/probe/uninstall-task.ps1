$TaskName = "TerrariumHostPresenceProbe"
Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match 'host-presence-probe\.mjs' } | ForEach-Object {
    Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
}
Write-Output "Scheduled Task '$TaskName' unregistered and background probe stopped."
