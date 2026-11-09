; Runs the Full setup's search for the PSpice for TI install set beside the setup (BS_PSPICE_FIND_OFFLINE in
; src-tauri/installer/installer-hooks.nsh) alone, silent: put the test exe next to BetterSPICE-<v>-PSpice-for-TI-Offline.zip
; (or a PSpice-for-TI folder) and bs-unzip.exe; it writes the folder it found (or nothing) to /DRESULT. It never runs
; Cadence's installer.
;   makensis /DOUTFILE=<dir\test.exe> /DROOT=<repo> /DRESULT=<result.txt> pspice-offline-test.nsi
;   <dir\test.exe> /S
Unicode true
!include LogicLib.nsh
!define MAINBINARYNAME "betterspice"
!include "${ROOT}\src-tauri\installer\installer-hooks.nsh"

Name "BetterSPICE PSpice offline set test"
OutFile "${OUTFILE}"
RequestExecutionLevel user
SilentInstall silent
InstallDir "$EXEDIR"

Section
  !insertmacro BS_PSPICE_FIND_OFFLINE
  FileOpen $2 "${RESULT}" w
  FileWrite $2 "$R6"
  FileClose $2
SectionEnd
