@echo off
setlocal
py -3 -c "import sys; sys.exit(sys.version_info < (3, 8))" >nul 2>&1
if not errorlevel 1 (
    py -3 "%~dp0serve_hud.py" %*
    goto done
)
python -c "import sys; sys.exit(sys.version_info < (3, 8))" >nul 2>&1
if errorlevel 1 (
    echo The HUD launcher requires Python 3.8 or later.
    pause
    exit /b 1
)
python "%~dp0serve_hud.py" %*
:done
if errorlevel 1 (
    pause
    exit /b 1
)
exit /b 0
