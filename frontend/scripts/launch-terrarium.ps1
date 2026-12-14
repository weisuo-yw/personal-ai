<#
  启动生态缸前端并打开浏览器。

    默认      用构建后的版本，端口 4173（占用资源少，适合一直开着）；源码比 dist 新时会先重新构建
    -Dev      改用开发服务器，端口 5173（热更新）
    -Rebuild  强制重新构建
    -NoBrowser 只启动服务，不打开浏览器
    -Hidden   后台运行（开机自启用）：输出写进 tmp\launch.log，出错时不等待按键

  服务已经在运行时，只打开浏览器，不会重复启动。
  后端地址、令牌在页面的设置里配置；这里不保存任何令牌。
#>
param(
  [switch]$Dev,
  [switch]$Rebuild,
  [switch]$NoBrowser,
  [switch]$Hidden
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$port = if ($Dev) { 5173 } else { 4173 }
$url = "http://localhost:$port/"
$vite = Join-Path $root 'node_modules\vite\bin\vite.js'
$logDir = Join-Path $root 'tmp'
$log = Join-Path $logDir 'launch.log'

function Write-Info($msg) { Write-Host "[生态缸] $msg" }

# 后台模式：把输出按 UTF-8 追加到日志（去掉颜色码；native 命令的 stderr 不当作错误）
function Invoke-Logged([string[]]$NodeArgs) {
  $prev = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  $env:NO_COLOR = '1'
  $prevEnc = [Console]::OutputEncoding
  [Console]::OutputEncoding = [Text.Encoding]::UTF8   # node 输出的是 UTF-8
  try {
    & node $vite @NodeArgs 2>&1 | ForEach-Object { if ($_ -is [Management.Automation.ErrorRecord]) { $_.Exception.Message } else { "$_" } } | Out-File -FilePath $log -Append -Encoding utf8
  }
  finally { $ErrorActionPreference = $prev; [Console]::OutputEncoding = $prevEnc }
}

function Test-Listening([int]$p) {
  $c = Get-NetTCPConnection -State Listen -LocalPort $p -ErrorAction SilentlyContinue
  return [bool]$c
}

function Open-When-Ready([string]$target, [int]$p) {
  # 单独的后台小进程：端口通了再开浏览器，最多等 2 分钟
  $code = @"
for (`$i = 0; `$i -lt 240; `$i++) {
  try { `$c = New-Object Net.Sockets.TcpClient; `$c.Connect('127.0.0.1', $p); `$c.Close(); Start-Process '$target'; break }
  catch { Start-Sleep -Milliseconds 500 }
}
"@
  $enc = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($code))
  Start-Process powershell -WindowStyle Hidden -ArgumentList '-NoProfile', '-EncodedCommand', $enc | Out-Null
}

function Needs-Build {
  $index = Join-Path $root 'dist\index.html'
  if (-not (Test-Path $index)) { return $true }
  $built = (Get-Item $index).LastWriteTime
  foreach ($p in 'src', 'public', 'index.html', 'package.json', 'vite.config.ts') {
    $full = Join-Path $root $p
    if (-not (Test-Path $full)) { continue }
    $newer = Get-ChildItem $full -Recurse -File -ErrorAction SilentlyContinue | Where-Object { $_.LastWriteTime -gt $built } | Select-Object -First 1
    if ($newer) { return $true }
  }
  return $false
}

try {
  if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw '找不到 node，请先安装 Node.js（建议 22）。' }
  if (-not (Test-Path $vite)) { throw '还没安装依赖。请先在项目目录运行一次：npm.cmd install' }

  if (Test-Listening $port) {
    Write-Info "已经在运行：$url"
    if (-not $NoBrowser) { Start-Process $url }
    return
  }

  New-Item -ItemType Directory -Force $logDir | Out-Null
  if ($Hidden) { Set-Content -Path $log -Value "[$(Get-Date -Format s)] launch (dev=$Dev)" -Encoding UTF8 }

  if (-not $Dev -and ($Rebuild -or (Needs-Build))) {
    Write-Info '正在构建前端（首次或源码有更新，约十几秒）…'
    if ($Hidden) { Invoke-Logged @('build') } else { & node $vite build }
    if ($LASTEXITCODE -ne 0) { throw "构建失败（退出码 $LASTEXITCODE），详情见上方输出或 tmp\launch.log" }
  }

  if (-not $NoBrowser) { Open-When-Ready $url $port }

  $viteArgs = if ($Dev) { @('--host', '--port', '5173', '--strictPort') } else { @('preview', '--host', '--port', '4173', '--strictPort') }
  Write-Info "启动 $url  （关闭这个窗口或按 Ctrl+C 即可停止）"
  if ($Hidden) { Invoke-Logged $viteArgs } else { & node $vite @viteArgs }
}
catch {
  Write-Host "[生态缸] 出错：$($_.Exception.Message)" -ForegroundColor Red
  if ($Hidden) { Add-Content -Path $log -Value "ERROR: $($_.Exception.Message)" }
  exit 1
}
