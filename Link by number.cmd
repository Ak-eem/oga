@echo off
cd /d "%~dp0"
echo.
echo  Linking a WhatsApp number to Oga by PAIRING CODE (no QR scan).
echo  It will print an 8-character code. On that phone:
echo    WhatsApp - Linked devices - Link a device - "Link with phone number instead"
echo.
set /p NUM=Enter the number (country code, digits only, e.g. 2348012345678):
node src/link.js %NUM%
pause
