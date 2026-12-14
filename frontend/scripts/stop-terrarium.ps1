<#
  停止由 launch-terrarium 启动的前端服务。
    默认      只停构建版（端口 4173）
    -Dev      同时停开发服务器（端口 5173，可能是你正在开发用的那个）
#>
param([switch]$Dev)

$ports = @(4173)
if ($Dev) { $ports += 5173 }
$stopped = 0
foreach ($p in $ports) {
  $conns = Get-NetTCPConnection -State Listen -LocalPort $p -ErrorAction SilentlyContinue
  foreach ($c in $conns) {
    $proc = Get-Process -Id $c.OwningProcess -ErrorAction SilentlyContinue
    if ($proc -and $proc.ProcessName -eq 'node') {
      Stop-Process -Id $proc.Id -Force
      Write-Host "[生态缸] 已停止端口 $p 上的服务（node，进程 $($proc.Id)）"
      $stopped++
    }
    elseif ($proc) {
      Write-Host "[生态缸] 端口 $p 被 $($proc.ProcessName) 占用，不是 node，没有动它" -ForegroundColor Yellow
    }
  }
}
if (-not $stopped) { Write-Host '[生态缸] 没有在运行的前端服务' }
