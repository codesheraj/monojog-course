@echo off
cd /d "%~dp0"
start "Monojog local server" /min cmd /c "py -m http.server 8000 --bind 127.0.0.1"
timeout /t 2 /nobreak >nul
start "" "http://127.0.0.1:8000/"
