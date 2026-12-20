@echo off
setlocal
cd /d "%~dp0"
set "ELECTRON_RUN_AS_NODE="

if exist "dist\Liubai\Liubai.exe" (
  start "" "dist\Liubai\Liubai.exe"
  exit /b 0
)

if exist "node_modules\electron\dist\electron.exe" (
  start "" "node_modules\electron\dist\electron.exe" .
  exit /b 0
)

echo Liubai package not found.
echo Run "npm install" and "npm run pack" in this folder first.
pause
