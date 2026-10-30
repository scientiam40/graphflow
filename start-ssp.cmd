@echo off
setlocal
cd /d "%~dp0"
set "SSP_PYTHON=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe"
if exist "%SSP_PYTHON%" (
  "%SSP_PYTHON%" scripts\run_ssp.py %*
) else (
  py -3 scripts\run_ssp.py %*
)
if errorlevel 1 pause
