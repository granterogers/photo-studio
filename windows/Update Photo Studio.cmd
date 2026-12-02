@echo off
rem Downloads the latest version and rebuilds it. Your photos and settings are kept.
cd /d "%~dp0.."
git pull || (echo Couldn't download the update. & pause & exit /b 1)
docker compose up -d --build || (echo The update didn't build. The messages above say why. & pause & exit /b 1)
echo Photo Studio is up to date.
pause
