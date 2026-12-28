@echo off
cd /d "%~dp0"
echo.
echo  ============================================================
echo   Oga - reset stale encryption sessions
echo  ============================================================
echo.
echo  Use this if messages SEND but nothing comes IN (and commands
echo  stop responding). It clears the Signal session files so they
echo  re-handshake. Your login stays - you do NOT need to re-link.
echo.
echo  STEP 1: Make sure the Oga bot window is CLOSED first.
echo.
pause
echo.
echo  Clearing stale sessions (keeping your login)...
for /d %%d in (auth\*) do (
  del /q "%%d\session-*" >nul 2>&1
  del /q "%%d\sender-key-*" >nul 2>&1
)
echo  Done.
echo.
echo  STEP 2: Now double-click "Start bot.cmd", then send yourself a
echo  message from the phone. Inbound should work again.
echo.
pause
