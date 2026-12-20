@echo off
setlocal
cd /d "%~dp0"

if exist "src-tauri\target\release\Liubai.exe" (
  start "" "src-tauri\target\release\Liubai.exe" %*
  exit /b 0
)

if exist "dist\Liubai\Liubai.exe" (
  start "" "dist\Liubai\Liubai.exe" %*
  exit /b 0
)

if exist "src-tauri\target\debug\Liubai.exe" (
  start "" "src-tauri\target\debug\Liubai.exe" %*
  exit /b 0
)

echo 未找到 Liubai.exe，请先在项目根目录运行 verify.ps1 -Release 编译。
pause
