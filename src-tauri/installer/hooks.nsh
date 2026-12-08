; LLFA FSTD Records System - installer hooks
; The FRS database (frs.db) holds the record index and the hash-chained audit trail.
; If the person ticks "Also remove the FRS database" when uninstalling, copy the
; whole data folder to Documents first, so the official records can never be lost
; by one tick. Records folders on Google Drive are never touched by the uninstaller.

!macro NSIS_HOOK_PREUNINSTALL
  ${If} $DeleteAppDataCheckboxState = 1
  ${AndIf} $UpdateMode <> 1
    SetShellVarContext current
    ${If} ${FileExists} "$APPDATA\${BUNDLEID}\*.*"
      ${GetTime} "" "L" $0 $1 $2 $3 $4 $5 $6
      StrCpy $R9 "$PROFILE\Documents\LLFA FSTD Records System\04_Backups\Before uninstall $2-$1-$0 $4$5"
      CreateDirectory "$R9"
      CopyFiles /SILENT "$APPDATA\${BUNDLEID}\*.*" "$R9"
      DetailPrint "FRS data copied to $R9"
    ${EndIf}
    !if "${INSTALLMODE}" == "perMachine"
      SetShellVarContext all
    !endif
  ${EndIf}
!macroend
