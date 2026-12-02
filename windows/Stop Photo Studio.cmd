@echo off
rem Stops Photo Studio. Your photos and settings stay where they are.
cd /d "%~dp0.."
docker compose stop
echo Photo Studio is stopped. Your data is kept.
timeout /t 3 >nul
