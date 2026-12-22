; Tauri lifecycle hooks. Business data lives outside $INSTDIR.

!macro NSIS_HOOK_PREINSTALL
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  ; This is an app-owned, disposable first-run WebView2 cache beside the EXE.
  RMDir /r "$INSTDIR\.webview-bootstrap"
  ; DATA_ROOT is intentionally retained during uninstall.
!macroend
