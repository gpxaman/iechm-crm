@echo off
cd /d "%~dp0"
title IECHM CRM - keep this window open
start "" /min cmd /c "timeout /t 2 >nul & start http://localhost:4321"
node server.js
if errorlevel 1 pause
