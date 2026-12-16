@echo off
setlocal
cd /d "%~dp0"
python run.py %*
if not errorlevel 1 exit /b
pause
exit /b 1
