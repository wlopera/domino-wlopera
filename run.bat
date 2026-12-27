@echo off

REM ==========================================
REM   domino-wlopera - WLOPERA
REM   Iniciar Backend + Frontend
REM   cloudflared tunnel --url http://localhost:3001
REM ==========================================

REM --- Backend ---
start "domino-wlopera BACKEND" cmd /k "cd /d C:\2026\domino-wlopera\backend && npm start"

REM --- Frontend ---
start "domino-wlopera FRONTEND" cmd /k "cd /d C:\2026\domino-wlopera\frontend && npm run dev"

REM --- Git Bash --- 
REM start "domino-wlopera GIT BASH" "C:\Program Files\Git\git-bash.exe" --cd="C:\2026\domino-wlopera"

exit
