@echo off
setlocal
pushd "%~dp0"
if errorlevel 1 goto failed

if not exist ".venv\Scripts\python.exe" (
    python -m venv .venv
    if errorlevel 1 goto failed
)
".venv\Scripts\python.exe" -c "import httpx, PIL, starlette, uvicorn, zhipuai" >nul 2>&1
if errorlevel 1 (
    ".venv\Scripts\python.exe" -m pip install -r requirements-react.txt
    if errorlevel 1 goto failed
)

if not exist "web\dist\index.html" (
    call npm.cmd --prefix web ci --no-audit --no-fund
    if errorlevel 1 goto failed
    call npm.cmd --prefix web run build
    if errorlevel 1 goto failed
)

".venv\Scripts\python.exe" -m uvicorn kitchen_api:app --host 127.0.0.1 --port 8510
if errorlevel 1 goto failed
popd
exit /b 0

:failed
echo Could not start Xianzhi. See the error above.
pause
exit /b 1
