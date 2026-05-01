@echo off
cd /d "%~dp0"
if not exist node_modules npm install
node_modules\.bin\electron .
pause
