@echo off
setlocal
cd /d "%~dp0"
title Polyglot Studio
where.exe node >nul 2>&1
if errorlevel 1 (
  echo Can cai Node.js de chay Polyglot Studio.
  pause
  exit /b 1
)
node -e "fetch('http://127.0.0.1:1420/',{signal:AbortSignal.timeout(2000)}).then(r=>r.text()).then(s=>process.exit(s.includes('Polyglot Studio')?0:1)).catch(()=>process.exit(1))"
if not errorlevel 1 (
  start "" "http://127.0.0.1:1420/"
  exit /b 0
)
if not exist "node_modules\vite\bin\vite.js" (
  call npm ci
  if errorlevel 1 (
    pause
    exit /b 1
  )
)
echo Dang mo Polyglot Studio. Giu cua so nay trong luc hoc.
call npm run dev -- --host 127.0.0.1 --open
if errorlevel 1 pause
