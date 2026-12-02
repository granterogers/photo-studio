@echo off
rem Starts Photo Studio (and Docker Desktop if needed), then opens it in your browser.
cd /d "%~dp0.."
title Photo Studio

docker info >nul 2>&1
if errorlevel 1 (
  echo Starting Docker Desktop...
  if exist "%ProgramFiles%\Docker\Docker\Docker Desktop.exe" start "" "%ProgramFiles%\Docker\Docker\Docker Desktop.exe"
  for /l %%i in (1,1,60) do (
    docker info >nul 2>&1 && goto docker_ready
    timeout /t 2 /nobreak >nul
  )
  echo Docker Desktop didn't start. Open it from the Start menu, wait until it says it's running, then try again.
  pause
  exit /b 1
)
:docker_ready

if not exist ".env" (
  echo No .env file found. Follow "Run it on your Windows PC" in README.md first.
  pause
  exit /b 1
)

echo Starting Photo Studio...
docker compose up -d
if errorlevel 1 (
  echo Photo Studio didn't start. The messages above say why.
  pause
  exit /b 1
)

for /l %%i in (1,1,60) do (
  curl -s -o nul -f http://localhost:8080/api/health && goto app_ready
  timeout /t 2 /nobreak >nul
)
echo Photo Studio is taking a while to start. Try http://localhost:8080 in a minute.
pause
exit /b 1
:app_ready
start "" http://localhost:8080
