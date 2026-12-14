<#
  开机自启：在当前用户的「启动」文件夹里创建 / 删除一个快捷方式（不需要管理员权限，不改注册表）。

    -Install    开启开机自启（登录后在后台启动前端并打开浏览器）
    -NoBrowser  配合 -Install：登录后只启动服务，不自动打开浏览器
    -Dev        配合 -Install：用开发服务器（5173）而不是构建版
    -Remove     关闭开机自启（删除快捷方式）
    -Status     查看现在是否已开启
#>
param(
  [switch]$Install,
  [switch]$Remove,
  [switch]$Status,
  [switch]$NoBrowser,
  [switch]$Dev
)

$startup = [Environment]::GetFolderPath('Startup')
$lnk = Join-Path $startup 'Terrarium-Studio.lnk'
$vbs = Join-Path $PSScriptRoot 'launch-terrarium-hidden.vbs'
$root = Split-Path -Parent $PSScriptRoot

if ($Install) {
  $argList = @("`"$vbs`"")
  if ($NoBrowser) { $argList += '-NoBrowser' }
  if ($Dev) { $argList += '-Dev' }
  $sh = New-Object -ComObject WScript.Shell
  $s = $sh.CreateShortcut($lnk)
  $s.TargetPath = Join-Path $env:WINDIR 'System32\wscript.exe'
  $s.Arguments = $argList -join ' '
  $s.WorkingDirectory = $root
  $s.Description = '生态缸前端（Terrarium Studio）开机自启'
  $s.Save()
  Write-Host "[生态缸] 已开启开机自启：$lnk"
  Write-Host '         下次登录 Windows 时会在后台启动前端' -NoNewline
  if (-not $NoBrowser) { Write-Host '，并打开浏览器' -NoNewline }
  Write-Host '。'
}
elseif ($Remove) {
  if (Test-Path $lnk) { Remove-Item $lnk -Force; Write-Host '[生态缸] 已关闭开机自启' }
  else { Write-Host '[生态缸] 本来就没有开启开机自启' }
}
else {
  if (Test-Path $lnk) {
    $s = (New-Object -ComObject WScript.Shell).CreateShortcut($lnk)
    Write-Host "[生态缸] 开机自启：已开启  ($($s.Arguments))"
  }
  else { Write-Host '[生态缸] 开机自启：未开启' }
}
