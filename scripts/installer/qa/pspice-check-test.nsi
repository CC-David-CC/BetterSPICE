; Runs the setup's PSpice for TI server check (BS_PSPICE_SERVER_CHECK in src-tauri/installer/installer-hooks.nsh) alone,
; silent (its message boxes answer OK), and writes "<result> <http code>" to the file named by /DRESULT:
;   makensis /DOUTFILE=<test.exe> /DROOT=<repo> /DRESULT=<result.txt> pspice-check-test.nsi
;   set BSPICE_SETUP_PSPICE_URL=<address> (optional), then <test.exe> /S
Unicode true
!include LogicLib.nsh
!define MAINBINARYNAME "betterspice"
!include "${ROOT}\src-tauri\installer\installer-hooks.nsh"

Name "BetterSPICE PSpice server check test"
OutFile "${OUTFILE}"
RequestExecutionLevel user
SilentInstall silent
InstallDir "$TEMP\bs-pspice-check-test"

Section
  !insertmacro BS_PSPICE_SERVER_CHECK
  FileOpen $2 "${RESULT}" w
  FileWrite $2 "$R8 $1"
  FileClose $2
SectionEnd
