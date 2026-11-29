@echo off
rem Starts the 4 local Mopao servers, each in its own window. Double-click to run; close a window to stop that server.
cd /d "%~dp0"
start "Mopao API 3100" cmd /k "set MOPAO_BACKGROUND_AUTOMATION=false&& node --import tsx --env-file=.env --env-file-if-exists=.env.rpc src/server.ts"
start "Mopao Trenches 3102" cmd /k "node --env-file=.env --env-file-if-exists=.env.rpc scripts/trenches-server.mjs"
start "Mopao Markets 3104" cmd /k "node --env-file=.env --env-file-if-exists=.env.rpc scripts/market-explorer-server.mjs"
start "Mopao Web 5181" cmd /k "cd web && npm run dev -- --host 0.0.0.0 --port 5181 --strictPort"
echo Mopao servers starting... open http://localhost:5181 in a few seconds.
