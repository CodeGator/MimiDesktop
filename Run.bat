@echo off
cd /d "%~dp0"
set "EXE=dist\win-unpacked\Mimi Desktop.exe"
if exist "%EXE%" (
  start "" "%EXE%"
) else (
  echo Exe not found. Run npm run dist first, or: npm start
  start "" cmd /c "npm start"
)
exit /b 0
