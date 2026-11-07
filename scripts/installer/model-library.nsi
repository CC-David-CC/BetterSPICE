; BetterSPICE Model library setup (Windows). Built by scripts/installer/build-model-setup.ps1:
;   makensis /DZIP=<BetterSPICE-Model-Library-x.zip> /DUNZIP=<bs-unzip.exe> /DVERSION=x /DOUTFILE=<setup.exe> /DROOT=<repo> model-library.nsi
; Unpacks the vendor model files (catalog/, library/, sources/) into <BetterSPICE install folder>\models, where the app
; and bspice look for them (crates/bs-models/src/catalog.rs, installed_model_dirs). Per user, no administrator rights.
Unicode true
ManifestDPIAware true
!include MUI2.nsh
!include LogicLib.nsh
!include FileFunc.nsh

!define PRODUCT "BetterSPICE Model Library"
!define UNKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\BetterSPICE Model Library"
Name "${PRODUCT}"
OutFile "${OUTFILE}"
RequestExecutionLevel user
; the zip inside is compressed already
SetCompress off
BrandingText "BetterSPICE ${VERSION}"
InstallDir "$LOCALAPPDATA\BetterSPICE\models"
ShowInstDetails show
ShowUninstDetails show
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "${PRODUCT}"
VIAddVersionKey "FileDescription" "${PRODUCT} setup"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "CompanyName" "BetterSPICE"
VIAddVersionKey "LegalCopyright" "BetterSPICE contributors; model files by their makers"

!define MUI_ICON "${ROOT}\src-tauri\icons\icon.ico"
!define MUI_UNICON "${ROOT}\src-tauri\icons\icon.ico"
!define MUI_HEADERIMAGE
!define MUI_HEADERIMAGE_BITMAP "${ROOT}\src-tauri\installer\header.bmp"
!define MUI_HEADERIMAGE_UNBITMAP "${ROOT}\src-tauri\installer\header.bmp"
!define MUI_WELCOMEFINISHPAGE_BITMAP "${ROOT}\src-tauri\installer\model-sidebar.bmp"
!define MUI_UNWELCOMEFINISHPAGE_BITMAP "${ROOT}\src-tauri\installer\model-sidebar.bmp"
!define MUI_ABORTWARNING

!define MUI_WELCOMEPAGE_TITLE "BetterSPICE Model Library"
!define MUI_WELCOMEPAGE_TEXT "This adds the vendor SPICE model files behind the BetterSPICE model catalog, so that Simulate can run the vendor parts you place from the library (op-amps, regulators, MOSFETs, diodes and more from 150+ libraries).$\r$\n$\r$\nInstall BetterSPICE first: the models go into its folder, where it looks for them. About 2.8 GB on disk (208,000 files); unpacking takes a few minutes.$\r$\n$\r$\nThe files are the makers' own models, unchanged.$\r$\n$\r$\nClick Next to continue."
!insertmacro MUI_PAGE_WELCOME
!define MUI_DIRECTORYPAGE_TEXT_TOP "The model files go into the models folder inside the BetterSPICE install folder (found for you below). Keep this folder unless you also set the BSPICE_MODELS environment variable to the folder you choose."
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_TITLE "Model library installed"
!define MUI_FINISHPAGE_TEXT "BetterSPICE finds the models the next time it starts (restart it if it is open).$\r$\n$\r$\nCheck: place a vendor part from the library (for example an op-amp model) and press Simulate.$\r$\n$\r$\nRemove it from Settings > Apps > Installed apps > BetterSPICE Model Library."
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Function .onInit
  ; /DBS_QA_KEEP_INSTDIR: a test build keeps /D=<folder> even on a PC where BetterSPICE is installed
  !ifdef BS_QA_KEEP_INSTDIR
    Return
  !endif
  ; BetterSPICE's own install folder (Tauri's NSIS writes it to HKCU\Software\<publisher>\<product>)
  ReadRegStr $0 HKCU "Software\BetterSPICE\BetterSPICE" ""
  ${If} $0 == ""
    ReadRegStr $0 HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\BetterSPICE" "InstallLocation"
  ${EndIf}
  ; InstallLocation is written in quotes
  StrCpy $1 $0 1
  ${If} $1 == '"'
    StrCpy $0 $0 "" 1
  ${EndIf}
  StrCpy $1 $0 1 -1
  ${If} $1 == '"'
    StrCpy $0 $0 -1
  ${EndIf}
  ${If} $0 != ""
    StrCpy $INSTDIR "$0\models"
  ${EndIf}
FunctionEnd

Section "Model library" SecModels
  SectionIn RO
  SetOutPath "$INSTDIR"
  ; a previous version: replace its files
  nsExec::Exec 'cmd.exe /c rd /s /q "\\?\$INSTDIR\catalog"'
  nsExec::Exec 'cmd.exe /c rd /s /q "\\?\$INSTDIR\library"'
  nsExec::Exec 'cmd.exe /c rd /s /q "\\?\$INSTDIR\sources"'
  DetailPrint "Copying the model archive..."
  InitPluginsDir
  File "/oname=$PLUGINSDIR\models.zip" "${ZIP}"
  File "/oname=$PLUGINSDIR\bs-unzip.exe" "${UNZIP}"
  DetailPrint "Unpacking the model files into $INSTDIR (a few minutes)..."
  ; bs-unzip (crates/bs-unzip), not Windows' tar.exe: tar skips the names that don't fit the PC's code page and the paths
  ; over 260 characters
  nsExec::ExecToLog '"$PLUGINSDIR\bs-unzip.exe" "$PLUGINSDIR\models.zip" "$INSTDIR" --strip 1'
  Pop $1
  Delete "$PLUGINSDIR\models.zip"
  Delete "$PLUGINSDIR\bs-unzip.exe"
  ${IfNot} ${FileExists} "$INSTDIR\catalog\categories.json"
    MessageBox MB_ICONSTOP "Unpacking the model files failed (code $1). Check the free disk space (about 3 GB), then run the setup again." /SD IDOK
    Abort
  ${EndIf}
  ${If} $1 != "0"
    DetailPrint "Some model files could not be unpacked (code $1): they are listed above"
    MessageBox MB_ICONEXCLAMATION "Some model files could not be unpacked (code $1): the log of this setup lists them. Parts that use them cannot run in Simulate. Check the free disk space (about 3 GB) and run the setup again." /SD IDOK
  ${EndIf}
  WriteUninstaller "$INSTDIR\uninstall-model-library.exe"
  ; the unpacked size (about 2.9 GB; walking 200,000 files with GetSize took minutes)
  StrCpy $2 3000000
  WriteRegStr HKCU "${UNKEY}" "DisplayName" "${PRODUCT}"
  WriteRegStr HKCU "${UNKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNKEY}" "Publisher" "BetterSPICE"
  WriteRegStr HKCU "${UNKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNKEY}" "DisplayIcon" "$INSTDIR\uninstall-model-library.exe,0"
  WriteRegStr HKCU "${UNKEY}" "UninstallString" '"$INSTDIR\uninstall-model-library.exe"'
  WriteRegStr HKCU "${UNKEY}" "QuietUninstallString" '"$INSTDIR\uninstall-model-library.exe" /S'
  WriteRegDWORD HKCU "${UNKEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNKEY}" "NoRepair" 1
  WriteRegDWORD HKCU "${UNKEY}" "EstimatedSize" $2
  DetailPrint "Model library installed in $INSTDIR"
SectionEnd

Section "Uninstall"
  ; only what this setup put there (never the whole folder: it may have been pointed somewhere shared)
  DetailPrint "Removing the model files (a few minutes)..."
  nsExec::Exec 'cmd.exe /c rd /s /q "\\?\$INSTDIR\catalog"'
  nsExec::Exec 'cmd.exe /c rd /s /q "\\?\$INSTDIR\library"'
  nsExec::Exec 'cmd.exe /c rd /s /q "\\?\$INSTDIR\sources"'
  Delete "$INSTDIR\README.txt"
  Delete "$INSTDIR\uninstall-model-library.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "${UNKEY}"
SectionEnd
