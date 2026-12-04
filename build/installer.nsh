; DraftWise installer additions (electron-builder includes this file).
;
; When updating, the installer first runs the previous version's uninstaller. If that uninstaller
; fails (for example because Windows or another program still has a file in the folder open), the
; stock installer stops with "Failed to uninstall old application files" and the update never
; lands. These two macros replace that check: the failure is noted and the installer carries on,
; writing the new files over the old ones.
!macro customUnInstallCheck
  ${if} $R0 != 0
    DetailPrint "The previous version's uninstaller returned $R0. Installing over the existing files."
  ${endif}
  ClearErrors
!macroend

!macro customUnInstallCheckCurrentUser
  ${if} $R0 != 0
    DetailPrint "The previous version's uninstaller returned $R0. Installing over the existing files."
  ${endif}
  ClearErrors
!macroend
