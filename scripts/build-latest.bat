@echo off
rem One click: build what changed and install it into target\release (see scripts\build-latest.sh for the rules).
rem Works while BetterSPICE is open: the running exe is renamed aside and the new one copied in; restart the app to use it.
setlocal
cd /d "%~dp0\.."
set "GITBASH="
for %%P in ("%ProgramFiles%\Git\bin\bash.exe" "%ProgramFiles(x86)%\Git\bin\bash.exe" "%LocalAppData%\Programs\Git\bin\bash.exe") do if exist %%P if not defined GITBASH set "GITBASH=%%~P"
if not defined GITBASH for /f "delims=" %%B in ('where bash 2^>nul') do if not defined GITBASH set "GITBASH=%%B"
if not defined GITBASH (
  echo Git Bash was not found. Install Git for Windows, then run this again.
  pause
  exit /b 1
)
echo BetterSPICE build: only what changed is rebuilt. Started %TIME%.
"%GITBASH%" scripts/build-latest.sh %*
set RC=%ERRORLEVEL%
echo.
if %RC%==0 (echo Finished %TIME%. Restart BetterSPICE to use the new build.) else (echo The build stopped with code %RC%: see the messages above.)
pause
exit /b %RC%
