; Runs the Full setup's own model-library step (BS_UNPACK_MODELS in src-tauri/installer/installer-hooks.nsh) in a folder of
; its own, with no shortcuts, file types or registry keys: the real Full setup can't be run on a PC whose BetterSPICE
; shortcuts must stay. Silent runs only:
;   makensis /DZIP=<models.zip> /DUNZIP=<bs-unzip.exe> /DVERSION=x /DOUTFILE=<test.exe> /DROOT=<repo> full-hook-test.nsi
;   <test.exe> /S /D=<empty folder>
Unicode true
!include LogicLib.nsh
!define MAINBINARYNAME "betterspice"
!include "${ROOT}\src-tauri\installer\installer-hooks.nsh"

Name "BetterSPICE Full setup hook test"
OutFile "${OUTFILE}"
RequestExecutionLevel user
SilentInstall silent
SetCompress off
InstallDir "$TEMP\bs-full-hook-test"

Section
  SetOutPath "$INSTDIR"
  File "/oname=models.zip" "${ZIP}"
  File "/oname=bs-unzip.exe" "${UNZIP}"
  !insertmacro BS_UNPACK_MODELS
SectionEnd
