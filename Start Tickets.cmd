@echo off
setlocal
cd /d "%~dp0"
if exist ".venv\Scripts\python.exe" (
    set "PYTHON_EXE=.venv\Scripts\python.exe"
    goto run
)
for /f "delims=" %%P in ('where.exe python.exe 2^>nul') do (
    "%%P" -c "import playwright.sync_api" >nul 2>&1
    if not errorlevel 1 (
        set "PYTHON_EXE=%%P"
        goto run
    )
)
echo Playwright is missing. See README.md for setup instructions.
pause
exit /b 1

:run
"%PYTHON_EXE%" -u "%~dp0ticket_alert.py" %*
if errorlevel 1 pause
