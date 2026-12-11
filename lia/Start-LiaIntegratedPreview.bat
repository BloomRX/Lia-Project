@echo off
powershell.exe -NoProfile -File "%~dp0Start-LiaIntegratedPreview.ps1" %*
set "previewStatus=%errorlevel%"
if not "%previewStatus%"=="0" pause
exit /b %previewStatus%
