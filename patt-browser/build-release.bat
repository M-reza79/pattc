@echo off
setlocal
cd /d "%~dp0"
echo Building Patt Browser release...
python tools\build_release.py
if errorlevel 1 (
  echo.
  echo Release build failed. See the message above.
  pause
  exit /b 1
)
echo.
echo Done. Files are in the "release" folder.
if /i not "%1"=="nopause" pause
