; BetterSPICE NSIS installer hooks (bundle.windows.nsis.installerHooks in tauri.conf.json), shared by every Windows
; variant. Included near the top of Tauri's installer.nsi, before the pages.
;   - welcome / finish texts in place of the generic ones;
;   - one icon per file type and a quoted open command (Tauri registers the app icon and an unquoted path);
;   - Full installer: the vendor model library (models.zip, a resource of tauri.full.json) is unpacked into
;     $INSTDIR\models, where the app and bspice look (crates/bs-models/src/catalog.rs), and removed on uninstall;
;   - prereq\vc_redist.x64.exe (tauri.prereq.json): the VC++ 2015-2022 runtime, run if it is missing;
;   - prereq\PSpice-For-TI_setup.exe (tauri.prereq.json, the owner's builds only): offered after the install and run
;     interactively (the user goes through TI's own pages and accepts TI's licence there); without it the offer opens
;     TI's download page instead. Never in silent mode.

!include LogicLib.nsh

!define MUI_WELCOMEPAGE_TITLE "Welcome to BetterSPICE (beta)"
!define MUI_WELCOMEPAGE_TEXT "Beta build for internal testing.$\r$\n$\r$\nThis sets up BetterSPICE, the live circuit simulator, for your Windows account. No administrator rights are needed.$\r$\n$\r$\nInstalled:$\r$\n  - BetterSPICE with its built-in engine and ngspice 47$\r$\n  - bspice, the command-line tool and AI control server$\r$\n  - examples, the parts library and the user manual$\r$\n  - the vendor model library (Full setup; else a separate setup)$\r$\n  - Start menu shortcut and the .bsc, .bspart, .bssym file types$\r$\n$\r$\nAfterwards it offers PSpice for TI, needed only for TI models encrypted by Cadence.$\r$\n$\r$\nClick Next to continue."
!define MUI_FINISHPAGE_TITLE "BetterSPICE is installed"
!define MUI_FINISHPAGE_TEXT "Start it from the Start menu or double-click a .bsc circuit.$\r$\n$\r$\nCheck it: open the Examples menu, pick an example, press Simulate (F5). Help > User manual (F1) opens the manual."

!define BS_TI_URL "https://www.ti.com/tool/PSPICE-FOR-TI"
!define BS_PSPICE_EXE "C:\Cadence\PSpiceTI\tools\bin\pspice.exe"

; ---- Full installer: the vendor model library. bs-unzip (crates/bs-unzip), not Windows' tar.exe: tar skips the names that
; don't fit the PC's code page and the paths over 260 characters. A macro of its own so that
; scripts/installer/qa/full-hook-test.nsi can run this code without touching shortcuts or file types.
!macro BS_UNPACK_MODELS
  ${If} ${FileExists} "$INSTDIR\models.zip"
    DetailPrint "Unpacking the vendor model library into $INSTDIR\models (2.8 GB, a few minutes)..."
    ; rd with the \\?\ prefix: some vendor files are deeper than MAX_PATH (RMDir /r stops at them)
    nsExec::Exec 'cmd.exe /c rd /s /q "\\?\$INSTDIR\models"'
    Pop $0
    nsExec::ExecToLog '"$INSTDIR\bs-unzip.exe" "$INSTDIR\models.zip" "$INSTDIR"'
    Pop $0
    Delete "$INSTDIR\models.zip"
    Delete "$INSTDIR\bs-unzip.exe"
    ${If} ${FileExists} "$INSTDIR\models\catalog\categories.json"
      ; marks the library as part of this install: the uninstaller removes it (never one from the separate setup)
      FileOpen $1 "$INSTDIR\models\.installed-with-betterspice" w
      FileWrite $1 "BetterSPICE ${VERSION} Full setup"
      FileClose $1
      ${If} $0 == 0
        DetailPrint "Vendor model library installed"
      ${Else}
        DetailPrint "Some model files could not be unpacked (code $0): they are listed above"
        IfSilent +2
        MessageBox MB_ICONEXCLAMATION "Some files of the vendor model library could not be unpacked (code $0): the log of this setup lists them. Parts that use them cannot run in Simulate. Check the free disk space (about 3 GB) and run the setup again."
      ${EndIf}
    ${Else}
      DetailPrint "Unpacking the model library failed (code $0): check the free disk space and run the setup again"
      IfSilent +2
      MessageBox MB_ICONEXCLAMATION "The vendor model library could not be unpacked (code $0). BetterSPICE works without it, but vendor parts from the library cannot run in Simulate. Check the free disk space (about 3 GB) and run the setup again."
    ${EndIf}
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ; one icon per file type (the app's icon stays on the shortcuts and the window)
  WriteRegStr SHCTX "Software\Classes\BetterSPICE circuit\DefaultIcon" "" "$INSTDIR\icons\filetypes\bsc.ico"
  WriteRegStr SHCTX "Software\Classes\BetterSPICE part\DefaultIcon" "" "$INSTDIR\icons\filetypes\bspart.ico"
  WriteRegStr SHCTX "Software\Classes\BetterSPICE symbol\DefaultIcon" "" "$INSTDIR\icons\filetypes\bssym.ico"
  ; the open command with the exe path in quotes (an install folder whose path has a space)
  WriteRegStr SHCTX "Software\Classes\BetterSPICE circuit\shell\open\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" "%1"'
  WriteRegStr SHCTX "Software\Classes\BetterSPICE part\shell\open\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" "%1"'
  WriteRegStr SHCTX "Software\Classes\BetterSPICE symbol\shell\open\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" "%1"'
  ; Explorer reads the new icons now instead of after the next sign-in
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
  DetailPrint "File types: .bsc, .bspart, .bssym open in BetterSPICE"

  ; ---- VC++ 2015-2022 runtime (BetterSPICE links it statically; installed for completeness when missing)
  ${If} ${FileExists} "$INSTDIR\prereq\vc_redist.x64.exe"
    SetRegView 64
    ReadRegDWORD $0 HKLM "SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\x64" "Installed"
    SetRegView lastused
    ${If} $0 == 1
      DetailPrint "Visual C++ 2015-2022 runtime: already installed"
    ${Else}
      DetailPrint "Installing the Visual C++ 2015-2022 runtime (Windows may ask for permission)..."
      ExecWait '"$INSTDIR\prereq\vc_redist.x64.exe" /install /quiet /norestart' $0
      DetailPrint "Visual C++ runtime setup finished (code $0)"
    ${EndIf}
  ${EndIf}

  !insertmacro BS_UNPACK_MODELS

  ; ---- PSpice for TI (optional, interactive, never in silent mode)
  IfSilent bs_pspice_done
  ; BSPICE_SETUP_OFFER_PSPICE=1 shows the offer even when PSpice is installed (to test this step)
  ReadEnvStr $R9 BSPICE_SETUP_OFFER_PSPICE
  ${If} ${FileExists} "${BS_PSPICE_EXE}"
  ${AndIf} $R9 != "1"
    DetailPrint "PSpice for TI found: BetterSPICE uses it for Cadence-encrypted models"
    Goto bs_pspice_done
  ${EndIf}
  ${If} ${FileExists} "$INSTDIR\prereq\PSpice-For-TI_setup.exe"
    MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON1 "Install PSpice for TI now?$\r$\n$\r$\nIt is needed only for TI vendor models encrypted by Cadence (marked $\"Needs PSpice$\" in the library). Without it those parts use fitted behavioural models (approximate); everything else works.$\r$\n$\r$\nTI's own installer opens next: you choose the parts and accept TI's licence agreement there. It downloads from TI and asks you to sign in with a free TI account." IDNO bs_pspice_done
    DetailPrint "Running TI's PSpice for TI installer..."
    ; TI's setup asks for administrator rights: ExecShellWait lets Windows show the UAC prompt (ExecWait cannot start it)
    ExecShellWait "open" "$INSTDIR\prereq\PSpice-For-TI_setup.exe"
    StrCpy $0 "done"
    ${If} ${FileExists} "${BS_PSPICE_EXE}"
      DetailPrint "PSpice for TI installed: BetterSPICE will use ${BS_PSPICE_EXE}"
      MessageBox MB_ICONINFORMATION "PSpice for TI is installed. BetterSPICE uses it for Cadence-encrypted models (the status bar says $\"PSpice found$\")."
    ${Else}
      DetailPrint "PSpice for TI is not at ${BS_PSPICE_EXE} (TI installer $0): BetterSPICE uses fitted models for encrypted parts"
      MessageBox MB_ICONINFORMATION "PSpice for TI was not found at ${BS_PSPICE_EXE}. If you installed it elsewhere, set the BSPICE_PSPICE environment variable to its pspice.exe. You can run the installer later from $INSTDIR\prereq."
    ${EndIf}
  ${Else}
    MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON1 "Open TI's PSpice for TI download page?$\r$\n$\r$\nPSpice for TI is needed only for TI vendor models encrypted by Cadence. Without it those parts use fitted behavioural models (approximate). Install it at its default folder C:\Cadence\PSpiceTI and BetterSPICE finds it." IDNO bs_pspice_done
    ExecShell "open" "${BS_TI_URL}"
  ${EndIf}
  bs_pspice_done:
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  ; the model library the Full setup unpacked (not one from the separate Model library setup)
  ${If} ${FileExists} "$INSTDIR\models\.installed-with-betterspice"
    DetailPrint "Removing the vendor model library (a few minutes)..."
    nsExec::Exec 'cmd.exe /c rd /s /q "\\?\$INSTDIR\models"'
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ; Tauri's unassociate restores the previous default, which leaves an empty .bsc / .bspart / .bssym key behind, or
  ; one naming our own (now deleted) class after a reinstall: either way the key is ours to remove
  ; what patches added or left since the setup ran: the setup's list doesn't know these files (crates/bs-update)
  ${If} $UpdateMode <> 1
    nsExec::Exec 'cmd.exe /c rd /s /q "\\?\$INSTDIR\.bs-update"'
    nsExec::Exec 'cmd.exe /c rd /s /q "\\?\$INSTDIR\examples"'
    nsExec::Exec 'cmd.exe /c rd /s /q "\\?\$INSTDIR\parts"'
    Delete "$INSTDIR\update.json"
    RMDir "$INSTDIR"
  ${EndIf}
  ${If} $UpdateMode <> 1
    ReadRegStr $0 SHCTX "Software\Classes\.bsc" ""
    ${If} $0 == ""
    ${OrIf} $0 == "BetterSPICE circuit"
      DeleteRegKey SHCTX "Software\Classes\.bsc"
    ${EndIf}
    ReadRegStr $0 SHCTX "Software\Classes\.bspart" ""
    ${If} $0 == ""
    ${OrIf} $0 == "BetterSPICE part"
      DeleteRegKey SHCTX "Software\Classes\.bspart"
    ${EndIf}
    ReadRegStr $0 SHCTX "Software\Classes\.bssym" ""
    ${If} $0 == ""
    ${OrIf} $0 == "BetterSPICE symbol"
      DeleteRegKey SHCTX "Software\Classes\.bssym"
    ${EndIf}
  ${EndIf}
!macroend
