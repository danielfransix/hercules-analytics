@echo off
rem Double-click to build and run Hercules Analytics. Close this window to stop it.
cd /d "%~dp0"
if not exist frontend\node_modules call npm.cmd --prefix frontend ci || goto :fail
call npm.cmd --prefix frontend run build || goto :fail
rem Open the browser once the server answers.
start "" /b powershell -NoProfile -Command "foreach($i in 1..120){try{irm http://127.0.0.1:8765/api/health|Out-Null; start http://127.0.0.1:8765; break}catch{sleep 1}}"
uv run --locked python -m hercules_analytics || goto :fail
exit /b 0
:fail
pause
exit /b 1
