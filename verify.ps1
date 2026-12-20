[CmdletBinding()]
param(
    [switch]$Release,
    [switch]$Step0Only
)

$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8

$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$CargoBin = Join-Path $env:USERPROFILE ".cargo\bin"
if ((Test-Path $CargoBin) -and ($env:PATH -notlike "*$CargoBin*")) {
    $env:PATH = "$CargoBin;$env:PATH"
}

Push-Location $Root
$failed = $false
$smokeDir = Join-Path $env:TEMP ("liubai-smoke-" + $PID)
$proc = $null

function Fail-Step([string]$Msg) {
    Write-Host "[FAIL] $Msg" -ForegroundColor Red
    $script:failed = $true
}

try {
    Write-Host "=== [0/5] 工程红线与视觉反模式门禁 (qa-kit) ==="
    $qaRedlines = [System.IO.Path]::GetFullPath((Join-Path $Root "..\..\tool\qa-kit\redlines.ps1"))
    if (Test-Path -LiteralPath $qaRedlines) {
        & $qaRedlines -ProjectRoot $Root
        if ($LASTEXITCODE -ne 0) { Fail-Step "红线/视觉门禁未通过 ($LASTEXITCODE)"; exit 1 }
    } else {
        Write-Host "[SKIP] 未检测到外部 qa-kit 脚本，跳过本地扩展红线检查" -ForegroundColor DarkGray
    }
    if ($Step0Only) { Write-Host "`n[VERIFY PASSED] photovault 第 0 步通过" -ForegroundColor Green; exit 0 }

    Write-Host "`n=== [1/5] 编译 Rust + Tauri 后端 ==="
    $cargoArgs = @("build", "--manifest-path", "src-tauri/Cargo.toml")
    if ($Release) { $cargoArgs += "--release" }
    & cargo @cargoArgs
    if ($LASTEXITCODE -ne 0) {
        Fail-Step "cargo build 失败 ($LASTEXITCODE)"
        exit 1
    }
    $targetProfile = if ($Release) { "release" } else { "debug" }
    $exeSrc = Join-Path $Root "src-tauri\target\$targetProfile\Liubai.exe"
    if (-not (Test-Path $exeSrc)) {
        Fail-Step "未找到编译产物: $exeSrc"
        exit 1
    }

    Write-Host "`n=== [2/5] Rust 单元测试 (cargo test) ==="
    & cargo test --manifest-path "src-tauri/Cargo.toml"
    if ($LASTEXITCODE -ne 0) { Fail-Step "cargo test 失败 ($LASTEXITCODE)" }

    Write-Host "`n=== [3/5] 核心逻辑单测与 UI 质量门禁 (test-core + ui-gate) ==="
    & node "scripts/test-core.js"
    if ($LASTEXITCODE -ne 0) { Fail-Step "test-core.js 失败 ($LASTEXITCODE)" }

    & node "scripts/ui-gate.js"
    if ($LASTEXITCODE -ne 0) { Fail-Step "ui-gate.js 失败 ($LASTEXITCODE)" }

    Write-Host "`n=== [4/5] 真实桌面窗口启动冒烟与实窗截屏 ==="
    $running = Get-Process -Name "Liubai" -ErrorAction SilentlyContinue
    if ($running) {
        Write-Host "[BLOCKED] 检测到 Liubai.exe 正在运行 (PID=$($running.Id -join ',')), single-instance 互斥锁会阻断独立冒烟；请先关闭窗口后重跑 verify.ps1" -ForegroundColor Yellow
        exit 2
    }

    New-Item -ItemType Directory -Force -Path $smokeDir | Out-Null
    Copy-Item $exeSrc (Join-Path $smokeDir "Liubai.exe") -Force
    if (Test-Path (Join-Path $Root "src-tauri\resources")) {
        Copy-Item (Join-Path $Root "src-tauri\resources") (Join-Path $smokeDir "resources") -Recurse -Force
    }
    if (Test-Path (Join-Path $Root "demo")) {
        Copy-Item (Join-Path $Root "demo") (Join-Path $smokeDir "demo") -Recurse -Force
    }
    Set-Content -Path (Join-Path $smokeDir "PORTABLE") -Value "smoke" -Encoding UTF8

    Add-Type -AssemblyName System.Drawing
    Add-Type @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class WinCapture {
    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
    [StructLayout(LayoutKind.Sequential)]
    public struct RECT { public int Left, Top, Right, Bottom; }
    [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
    [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr hWnd, IntPtr hdcBlt, uint nFlags);
    [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);

    public static IntPtr FindMainAppWindow(uint pid, out string title, out RECT outRect) {
        IntPtr found = IntPtr.Zero;
        string foundTitle = "";
        RECT foundRect = new RECT();
        EnumWindows((hWnd, lParam) => {
            uint wPid;
            GetWindowThreadProcessId(hWnd, out wPid);
            if (wPid != pid || !IsWindowVisible(hWnd)) return true;
            StringBuilder cls = new StringBuilder(128);
            GetClassName(hWnd, cls, cls.Capacity);
            if (cls.ToString() == "LiubaiMpvHost") return true;
            RECT r;
            if (!GetWindowRect(hWnd, out r)) return true;
            if ((r.Right - r.Left) < 400 || (r.Bottom - r.Top) < 300) return true;
            StringBuilder sb = new StringBuilder(256);
            GetWindowText(hWnd, sb, sb.Capacity);
            found = hWnd;
            foundTitle = sb.ToString();
            foundRect = r;
            return false;
        }, IntPtr.Zero);
        title = foundTitle;
        outRect = foundRect;
        return found;
    }

    public static bool HasVisibleClass(uint pid, string className) {
        bool found = false;
        EnumWindows((hWnd, lParam) => {
            uint wPid;
            GetWindowThreadProcessId(hWnd, out wPid);
            if (wPid != pid || !IsWindowVisible(hWnd)) return true;
            StringBuilder cls = new StringBuilder(128);
            GetClassName(hWnd, cls, cls.Capacity);
            if (cls.ToString() == className) { found = true; return false; }
            return true;
        }, IntPtr.Zero);
        return found;
    }
}
"@

    function Invoke-SmokeLaunch([string]$ArgLine, [int]$HoldSec, [switch]$CaptureShot, [switch]$RequireMpv) {
        $p = Start-Process -FilePath (Join-Path $smokeDir "Liubai.exe") -ArgumentList $ArgLine -WorkingDirectory $smokeDir -PassThru
        $script:proc = $p
        $h = [IntPtr]::Zero
        $t = ""
        $r = New-Object WinCapture+RECT
        for ($i = 0; $i -lt 40; $i++) {
            Start-Sleep -Milliseconds 400
            $p.Refresh()
            if ($p.HasExited) {
                Fail-Step "Liubai.exe ($ArgLine) 提前退出 (exit=$($p.ExitCode))"
                return $null
            }
            $h = [WinCapture]::FindMainAppWindow([uint32]$p.Id, [ref]$t, [ref]$r)
            if ($h -ne [IntPtr]::Zero) { break }
        }
        if ($h -eq [IntPtr]::Zero) {
            Fail-Step "16 秒内未检测到可见主窗口 ($ArgLine)"
            return $null
        }
        Start-Sleep -Seconds $HoldSec
        $p.Refresh()
        if ($p.HasExited) {
            Fail-Step "窗口拉起后 ${HoldSec}s 内意外退出 ($ArgLine, exit=$($p.ExitCode))"
            return $null
        }
        [void][WinCapture]::FindMainAppWindow([uint32]$p.Id, [ref]$t, [ref]$r)
        $w = [Math]::Max(1, $r.Right - $r.Left)
        $hh = [Math]::Max(1, $r.Bottom - $r.Top)
        $mpvSeen = [WinCapture]::HasVisibleClass([uint32]$p.Id, "LiubaiMpvHost")
        if ($RequireMpv -and (-not $mpvSeen)) {
            Fail-Step "视频冒烟未检测到可见的 LiubaiMpvHost 宿主窗 ($ArgLine)"
        }
        if ($CaptureShot) {
            $bmp = New-Object System.Drawing.Bitmap($w, $hh)
            $g = [System.Drawing.Graphics]::FromImage($bmp)
            $hdc = $g.GetHdc()
            $ok = [WinCapture]::PrintWindow($h, $hdc, 2)
            $g.ReleaseHdc($hdc)
            if (-not $ok) {
                $g.CopyFromScreen($r.Left, $r.Top, 0, 0, (New-Object System.Drawing.Size($w, $hh)))
            }
            $g.Dispose()
            $shotDir = Join-Path $Root "screenshots"
            New-Item -ItemType Directory -Force -Path $shotDir | Out-Null
            $shotPath = Join-Path $shotDir "smoke-verify.png"
            $bmp.Save($shotPath, [System.Drawing.Imaging.ImageFormat]::Png)
            $bmp.Dispose()
            Write-Host "[PASS] 已保存实窗冒烟截图: $shotPath (${w}x${hh})" -ForegroundColor Green
        }
        [void][WinCapture]::PostMessage($h, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero)
        if (-not $p.WaitForExit(6000)) {
            $p.Kill()
            [void]$p.WaitForExit(2000)
            Fail-Step "Liubai.exe ($ArgLine) 收到 WM_CLOSE 后 6 秒内未正常退出"
        }
        $script:proc = $null
        Start-Sleep -Milliseconds 600
        return @{ Title = $t; Width = $w; Height = $hh; Mpv = $mpvSeen }
    }

    # 4a. 演示图库启动 + 窗口尺寸持久化零漂移校验（连跑两次，第二次热启动截屏确保首图 HEIC 完整渲染）
    $run1 = Invoke-SmokeLaunch -ArgLine "--demo" -HoldSec 6
    if ($run1) {
        Write-Host "[PASS] 实窗启动存活 (Title='$($run1.Title)', Size=$($run1.Width)x$($run1.Height))" -ForegroundColor Green
    }
    $stateFile = Join-Path $smokeDir "data\window-state.json"
    $ws1 = if (Test-Path $stateFile) { Get-Content $stateFile -Raw | ConvertFrom-Json } else { $null }
    $run2 = Invoke-SmokeLaunch -ArgLine "--demo" -HoldSec 4 -CaptureShot
    $ws2 = if (Test-Path $stateFile) { Get-Content $stateFile -Raw | ConvertFrom-Json } else { $null }
    if ($ws1 -and $ws2) {
        if ($ws1.width -ne $ws2.width -or $ws1.height -ne $ws2.height) {
            Fail-Step "连续重启窗口尺寸漂移: $($ws1.width)x$($ws1.height) -> $($ws2.width)x$($ws2.height)"
        } else {
            Write-Host "[PASS] 连续重启窗口尺寸零漂移 ($($ws2.width)x$($ws2.height))" -ForegroundColor Green
        }
    }

    # 4b. 真机视频播放 + EOF 自动切下一视频 + 直接打开实况配对 mp4 校验
    $liveVideoSrc = Join-Path $Root "test-fixtures\live\IMG_1000.mp4"
    $liveImgSrc = Join-Path $Root "test-fixtures\live\IMG_1000.jpg"
    $rtLog = Join-Path $smokeDir "data\logs\liubai-runtime.log"
    if (Test-Path $liveVideoSrc) {
        $vidDir = Join-Path $smokeDir "vid"
        New-Item -ItemType Directory -Force -Path $vidDir | Out-Null
        Copy-Item $liveVideoSrc (Join-Path $vidDir "clip-a.mp4") -Force
        Copy-Item $liveVideoSrc (Join-Path $vidDir "clip-b.mp4") -Force
        $clipA = Join-Path $vidDir "clip-a.mp4"
        $vidRun = Invoke-SmokeLaunch -ArgLine "`"$clipA`"" -HoldSec 8 -RequireMpv
        $rtText = if (Test-Path $rtLog) { Get-Content $rtLog -Raw -Encoding UTF8 } else { "" }
        if ($rtText -match "clip-a\.mp4" -and $rtText -match "clip-b\.mp4") {
            Write-Host "[PASS] 原生 libmpv 播放与 EOF 自动切下一视频验证通过 (clip-a -> clip-b)" -ForegroundColor Green
        } else {
            Fail-Step "原生 libmpv 未在 EOF 后自动切换至 clip-b.mp4"
        }

        if (Test-Path $liveImgSrc) {
            $liveDir = Join-Path $smokeDir "live"
            New-Item -ItemType Directory -Force -Path $liveDir | Out-Null
            Copy-Item $liveImgSrc (Join-Path $liveDir "IMG_1000.jpg") -Force
            Copy-Item $liveVideoSrc (Join-Path $liveDir "IMG_1000.mp4") -Force
            $liveMp4 = Join-Path $liveDir "IMG_1000.mp4"
            [void](Invoke-SmokeLaunch -ArgLine "`"$liveMp4`"" -HoldSec 3 -RequireMpv)
            $rtText2 = if (Test-Path $rtLog) { Get-Content $rtLog -Raw -Encoding UTF8 } else { "" }
            if ($rtText2 -match "IMG_1000\.mp4") {
                Write-Host "[PASS] 直接打开实况配对视频 (IMG_1000.mp4) 正常进入播放" -ForegroundColor Green
            } else {
                Fail-Step "直接打开实况配对视频 IMG_1000.mp4 未触发播放"
            }
        }
    }

    # 4c. 进程清零检查
    Start-Sleep -Seconds 2
    $leftLiubai = Get-Process -Name "Liubai" -ErrorAction SilentlyContinue
    if ($leftLiubai) {
        Fail-Step "冒烟关闭后残留 Liubai.exe 进程 (PID=$($leftLiubai.Id -join ','))"
    } else {
        Write-Host "[PASS] 冒烟关闭后 Liubai.exe 进程已清零" -ForegroundColor Green
    }

    Write-Host "`n=== [5/5] 冒烟日志零 ERROR 检查 ==="
    $logDir = Join-Path $smokeDir "data\logs"
    if (Test-Path $logDir) {
        $logFiles = Get-ChildItem -Path $logDir -File
        foreach ($lf in $logFiles) {
            if ($lf.Name -like "mpv*.log") {
                # mpv structured log lines tag severity as [time][e][component] or [time][f][component]
                $mpvLines = Get-Content $lf.FullName -Encoding UTF8 -ErrorAction SilentlyContinue
                $badLines = $mpvLines | Select-String -Pattern "\]\[(e|f)\]\[" -CaseSensitive
                $hdrVpp = $mpvLines | Select-String -Pattern "\[d3d11vpp\].*(p010|p016|dolbyvision|bt\.2020|/pq/|/hlg/)"
                if ($hdrVpp) {
                    $hdrVpp | ForEach-Object { Write-Output "$($lf.Name) [HDR/10bit-in-d3d11vpp]: $($_.Line)" }
                    Fail-Step "日志 $($lf.Name) 检测到 10bit/HDR 视频误入 d3d11vpp（会导致首帧蓝屏）"
                }
            } else {
                $badLines = Get-Content $lf.FullName -Encoding UTF8 -ErrorAction SilentlyContinue | Select-String -Pattern "\b(ERROR|FATAL|PANIC)\b|frontend \[" -CaseSensitive:$false
            }
            if ($badLines) {
                $badLines | ForEach-Object { Write-Output "$($lf.Name): $($_.Line)" }
                Fail-Step "日志 $($lf.Name) 中存在 ERROR/FATAL/前端异常"
            }
        }
        if (-not $failed) { Write-Host "[PASS] 冒烟日志目录 ($($logFiles.Count) 个文件) 零 ERROR" -ForegroundColor Green }
    } else {
        Write-Host "[PASS] 冒烟运行未产生错误日志" -ForegroundColor Green
    }
} finally {
    if ($proc -and (-not $proc.HasExited)) {
        try { $proc.Kill(); $proc.WaitForExit(2000) } catch {}
    }
    Start-Sleep -Milliseconds 300
    if (Test-Path $smokeDir) {
        Remove-Item -Path $smokeDir -Recurse -Force -ErrorAction SilentlyContinue
    }
    Pop-Location
}

if ($failed) {
    Write-Host "`n[VERIFY FAILED] photovault 验收未通过" -ForegroundColor Red
    exit 1
}
Write-Host "`n[VERIFY PASSED] photovault 全部验收项通过" -ForegroundColor Green
exit 0
