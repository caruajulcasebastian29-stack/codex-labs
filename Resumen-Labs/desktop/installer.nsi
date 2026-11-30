Unicode true
ManifestSupportedOS all
ManifestDPIAware true
RequestExecutionLevel user
SetCompressor /SOLID lzma
SetCompressorDictSize 16
ShowInstDetails nevershow
ShowUninstDetails nevershow
CRCCheck on

!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "nsDialogs.nsh"
!include "FileFunc.nsh"
!include "x64.nsh"

!ifndef DESKTOP_DIR
  !error "DESKTOP_DIR is required; run build-installer.mjs."
!endif
!ifndef BOOTSTRAP_FILE
  !error "Native resource paths are required; run build-installer.mjs."
!endif
!ifndef LAUNCHER_FILE
  !error "LAUNCHER_FILE is required."
!endif
!ifndef UPDATE_WORKER_FILE
  !error "UPDATE_WORKER_FILE is required."
!endif
!ifndef UPDATE_TOOLS_FILE
  !error "UPDATE_TOOLS_FILE is required."
!endif
!ifndef CATALOG_FILE
  !error "CATALOG_FILE is required."
!endif
!ifndef UNINSTALL_GUARD_FILE
  !error "UNINSTALL_GUARD_FILE is required."
!endif
!ifndef PAYLOAD_FILE
  !error "PAYLOAD_FILE is required."
!endif
!ifndef PAYLOAD_SHA256
  !error "PAYLOAD_SHA256 is required."
!endif
!ifndef OUTPUT_FILE
  !error "OUTPUT_FILE is required."
!endif
!ifndef APP_VERSION
  !define APP_VERSION "0.8.0"
!endif
!ifndef FILE_VERSION
  !define FILE_VERSION "0.8.0.0"
!endif

!define APP_ID "resumen-labs-local-v1"
!define UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\ResumenLabs"
Name "Resumen Labs"
Caption "Instalar Resumen Labs"
OutFile "${OUTPUT_FILE}"
InstallDir "$LOCALAPPDATA\Programs\Resumen Labs"
InstallDirRegKey HKCU "${UNINSTALL_KEY}" "InstallLocation"
BrandingText "Resumen Labs · procesamiento local"
VIProductVersion "${FILE_VERSION}"
VIAddVersionKey /LANG=1034 "ProductName" "Resumen Labs"
VIAddVersionKey /LANG=1034 "ProductVersion" "${APP_VERSION}"
VIAddVersionKey /LANG=1034 "FileVersion" "${APP_VERSION}"
VIAddVersionKey /LANG=1034 "FileDescription" "Instalador de Resumen Labs"
VIAddVersionKey /LANG=1034 "LegalCopyright" "Resumen Labs contributors"

!define MUI_WELCOMEPAGE_TITLE "Prepara Resumen Labs en este equipo"
!define MUI_WELCOMEPAGE_TEXT "Este asistente instala la aplicación y descarga sus herramientas de video desde fuentes oficiales.$\r$\n$\r$\nNecesita Internet y Windows 10 u 11 de 64 bits. Si falta el componente de Microsoft Visual C++, Windows pedirá permiso para instalarlo.$\r$\n$\r$\nDespués podrás preparar las voces y modelos locales desde botones dentro de la aplicación. Esas descargas adicionales pueden ocupar varios GB.$\r$\n$\r$\nTus películas, proyectos y modelos se conservan al actualizar o desinstalar."
!define MUI_FINISHPAGE_TITLE "Resumen Labs está instalado"
!define MUI_FINISHPAGE_TEXT "Abre Resumen Labs y entra en Preparar equipo para descargar los modelos que necesites.$\r$\n$\r$\nEl motor funciona en tu equipo. Para cerrarlo, usa su icono junto al reloj de Windows.$\r$\n$\r$\nLa calidad narrativa con películas completas y el rendimiento en cada equipo todavía requieren validación."
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_TEXT "Abrir Resumen Labs"
!define MUI_FINISHPAGE_RUN_FUNCTION OpenApplication
!define MUI_CUSTOMFUNCTION_ABORT HandleUserAbort
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
Page custom PreparationPage PreparationLeave
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_UNPAGE_FINISH
!insertmacro MUI_LANGUAGE "Spanish"

Var PowerShell
Var StatePath
Var CancelPath
Var WorkerHandle
Var WorkerRunning
Var WorkerExit
Var Status
Var StateMessage
Var StateDetail
Var Dialog
Var StatusLabel
Var DetailLabel
Var ProgressBar
Var RetryButton
Var CancelRequested
Var Polling

Function .onInit
  SetShellVarContext current
  StrCpy $WorkerHandle 0
  StrCpy $WorkerRunning 0
  StrCpy $CancelRequested 0
  StrCpy $Status "idle"
  StrCpy $Polling 0
  ${IfNot} ${RunningX64}
    IfSilent +2
      MessageBox MB_OK|MB_ICONSTOP "Esta versión necesita Windows 10 u 11 de 64 bits."
    SetErrorLevel 1
    Abort
  ${EndIf}
  StrCpy $PowerShell "$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe"
  IfFileExists "$PowerShell" +5
    IfSilent +2
      MessageBox MB_OK|MB_ICONSTOP "No se encontró Windows PowerShell. Repara este componente de Windows antes de instalar."
    SetErrorLevel 1
    Abort
  InitPluginsDir
  SetOutPath "$PLUGINSDIR"
  File /oname=bootstrap.ps1 "${BOOTSTRAP_FILE}"
  File /oname=launch.ps1 "${LAUNCHER_FILE}"
  File /oname=apply-update.ps1 "${UPDATE_WORKER_FILE}"
  File /oname=update-tools.mjs "${UPDATE_TOOLS_FILE}"
  File /oname=runtime-catalog.json "${CATALOG_FILE}"
  File /oname=ResumenLabs-payload.zip "${PAYLOAD_FILE}"
  StrCpy $StatePath "$PLUGINSDIR\install-progress.ini"
  StrCpy $CancelPath "$PLUGINSDIR\cancel.requested"
  IfSilent 0 done
    Call StartPreparation
    ${If} $WorkerRunning == 1
      System::Call 'kernel32::WaitForSingleObject(p $WorkerHandle, i 0xFFFFFFFF) i.r0'
      Call ReadWorkerExit
    ${EndIf}
    Call ReadState
    Call SaveDiagnostic
    ${If} $Status != "success"
      ${If} $Status == "cancelled"
        SetErrorLevel 2
      ${Else}
        SetErrorLevel 1
      ${EndIf}
      Quit
    ${EndIf}
  done:
FunctionEnd

; CreateProcessW with CREATE_NO_WINDOW prevents a console flash. All arguments
; are native -File arguments; paths are never interpolated into PowerShell code.
Function StartPreparation
  ${If} $WorkerRunning == 1
    Return
  ${EndIf}
  Delete "$StatePath"
  Delete "$CancelPath"
  StrCpy $CancelRequested 0
  StrCpy $Status "running"
  StrCpy $StateMessage "Iniciando la preparación local..."
  StrCpy $StateDetail "Las descargas comprobadas se conservan para volver a intentarlo."
  ; Relative resource paths keep the command within the standard NSIS string
  ; limit even when Windows has a long temporary-directory name.
  StrCpy $0 '$\"$PowerShell$\" -NoLogo -NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -WindowStyle Hidden -File .\bootstrap.ps1 -InstallDir $\"$INSTDIR$\" -PayloadZip ResumenLabs-payload.zip -PayloadSha256 ${PAYLOAD_SHA256} -CatalogPath runtime-catalog.json -SourceDir . -StatePath install-progress.ini -CancelPath cancel.requested'
  IfSilent 0 +2
    StrCpy $0 '$0 -Silent'
  System::Call 'kernel32::GlobalAlloc(i 0x40, p 68) p.r1'
  System::Call 'kernel32::GlobalAlloc(i 0x40, p 16) p.r2'
  System::Call '*$1(i 68)'
  System::Call 'kernel32::CreateProcessW(w "$PowerShell", w r0, p 0, p 0, i 0, i 0x08000000, p 0, w "$PLUGINSDIR", p r1, p r2) i.r3'
  ${If} $3 != 0
    System::Call '*$2(p .r4, p .r5, i, i)'
    StrCpy $WorkerHandle $4
    System::Call 'kernel32::CloseHandle(p r5)'
    StrCpy $WorkerRunning 1
  ${Else}
    StrCpy $WorkerExit 1
    StrCpy $Status "failed"
    StrCpy $StateMessage "Windows no pudo iniciar la preparación."
    StrCpy $StateDetail "Vuelve a abrir el instalador. Comprueba que Windows PowerShell está disponible."
    Call WriteFallbackState
  ${EndIf}
  System::Call 'kernel32::GlobalFree(p r1)'
  System::Call 'kernel32::GlobalFree(p r2)'
FunctionEnd

Function ReadWorkerExit
  ${If} $WorkerRunning != 1
    Return
  ${EndIf}
  System::Call 'kernel32::GetExitCodeProcess(p $WorkerHandle, *i .r0) i.r1'
  ${If} $1 != 0
  ${AndIf} $0 == 259
    Return
  ${EndIf}
  StrCpy $WorkerExit $0
  StrCpy $WorkerRunning 0
  System::Call 'kernel32::CloseHandle(p $WorkerHandle)'
  StrCpy $WorkerHandle 0
  Call ReadState
  ${If} $WorkerExit != 0
  ${AndIf} $Status == "success"
    StrCpy $Status "failed"
    StrCpy $StateMessage "Windows interrumpió la preparación al finalizar."
    StrCpy $StateDetail "El proceso terminó con código $WorkerExit. Vuelve a intentarlo antes de abrir la aplicación."
    Call WriteFallbackState
  ${EndIf}
  ${If} $Status != "success"
  ${AndIf} $Status != "failed"
  ${AndIf} $Status != "cancelled"
    StrCpy $Status "failed"
    StrCpy $StateMessage "La preparación se interrumpió antes de completarse."
    StrCpy $StateDetail "Windows PowerShell terminó con código $WorkerExit. Vuelve a intentarlo; si continúa, consulta el diagnóstico de instalación."
    Call WriteFallbackState
  ${EndIf}
  Call SaveDiagnostic
FunctionEnd

Function ReadState
  IfFileExists "$StatePath" 0 done
  ReadINIStr $0 "$StatePath" "progress" "status"
  ${If} $0 != ""
    StrCpy $Status $0
    ReadINIStr $StateMessage "$StatePath" "progress" "message"
    ReadINIStr $StateDetail "$StatePath" "progress" "detail"
  ${EndIf}
  done:
FunctionEnd

Function WriteFallbackState
  WriteINIStr "$StatePath" "progress" "status" "$Status"
  WriteINIStr "$StatePath" "progress" "percent" "0"
  WriteINIStr "$StatePath" "progress" "message" "$StateMessage"
  WriteINIStr "$StatePath" "progress" "detail" "$StateDetail"
FunctionEnd

Function SaveDiagnostic
  CreateDirectory "$LOCALAPPDATA\ResumenLabs\InstallerCache"
  CopyFiles /SILENT "$StatePath" "$LOCALAPPDATA\ResumenLabs\InstallerCache\last-install.ini"
FunctionEnd

Function PreparationPage
  !insertmacro MUI_HEADER_TEXT "Preparando Resumen Labs" "El asistente descarga y comprueba las herramientas locales."
  nsDialogs::Create 1018
  Pop $Dialog
  ${If} $Dialog == error
    Abort
  ${EndIf}
  ${NSD_CreateLabel} 0 0 100% 30u "No necesitas comandos. Mantén la conexión a Internet mientras se prepara la aplicación. Las voces y los modelos se descargarán después desde la aplicación."
  Pop $0
  ${NSD_CreateLabel} 0 38u 100% 28u "Iniciando..."
  Pop $StatusLabel
  ${NSD_CreateProgressBar} 0 69u 100% 13u ""
  Pop $ProgressBar
  ${NSD_CreateLabel} 0 91u 100% 44u ""
  Pop $DetailLabel
  ${NSD_CreateButton} 0 141u 90u 18u "Volver a intentar"
  Pop $RetryButton
  ${NSD_OnClick} $RetryButton RetryPreparation
  ShowWindow $RetryButton ${SW_HIDE}
  GetDlgItem $0 $HWNDPARENT 1
  EnableWindow $0 0
  GetDlgItem $0 $HWNDPARENT 3
  EnableWindow $0 0
  Call StartPreparation
  StrCpy $Polling 1
  ${NSD_CreateTimer} PollPreparation 250
  nsDialogs::Show
FunctionEnd

Function RetryPreparation
  ${If} $WorkerRunning == 1
    Return
  ${EndIf}
  ShowWindow $RetryButton ${SW_HIDE}
  GetDlgItem $0 $HWNDPARENT 2
  EnableWindow $0 1
  Call StartPreparation
  ${If} $Polling != 1
    StrCpy $Polling 1
    ${NSD_CreateTimer} PollPreparation 250
  ${EndIf}
FunctionEnd

Function PollPreparation
  Call ReadWorkerExit
  Call ReadState
  ${If} $CancelRequested == 1
  ${AndIf} $WorkerRunning == 1
    ${NSD_SetText} $StatusLabel "Cancelando de forma segura..."
    ${NSD_SetText} $DetailLabel "Espera a que termine la operación actual. Tus proyectos y las descargas comprobadas se conservan."
  ${Else}
    ${NSD_SetText} $StatusLabel "$StateMessage"
    ${NSD_SetText} $DetailLabel "$StateDetail"
  ${EndIf}
  ReadINIStr $0 "$StatePath" "progress" "percent"
  SendMessage $ProgressBar ${PBM_SETPOS} $0 0
  ${If} $WorkerRunning == 0
    ${NSD_KillTimer} PollPreparation
    StrCpy $Polling 0
    Call SaveDiagnostic
    ${If} $Status == "success"
      GetDlgItem $0 $HWNDPARENT 1
      EnableWindow $0 1
      SendMessage $HWNDPARENT ${WM_COMMAND} 1 0
    ${ElseIf} $Status == "cancelled"
      SetErrorLevel 2
      Quit
    ${Else}
      GetDlgItem $0 $HWNDPARENT 2
      EnableWindow $0 1
      ShowWindow $RetryButton ${SW_SHOW}
      SetErrorLevel 1
    ${EndIf}
  ${EndIf}
FunctionEnd

Function PreparationLeave
  ${If} $Status != "success"
  ${OrIf} $WorkerRunning == 1
    Abort
  ${EndIf}
FunctionEnd

Function HandleUserAbort
  ${If} $WorkerRunning == 1
    FileOpen $0 "$CancelPath" w
    FileWrite $0 "cancel"
    FileClose $0
    StrCpy $CancelRequested 1
    GetDlgItem $0 $HWNDPARENT 2
    EnableWindow $0 0
    Abort
  ${EndIf}
  ${If} $Status == "failed"
    SetErrorLevel 1
  ${Else}
    SetErrorLevel 2
  ${EndIf}
FunctionEnd

Section "Resumen Labs" MainSection
  ${If} $Status != "success"
    SetErrorLevel 1
    Abort "La preparación no terminó correctamente."
  ${EndIf}
  SetShellVarContext current
  ClearErrors
  SetOutPath "$INSTDIR"
  WriteUninstaller "$INSTDIR\uninstall.exe"
  CreateDirectory "$SMPROGRAMS\Resumen Labs"
  CreateShortCut "$DESKTOP\Resumen Labs.lnk" "$WINDIR\System32\WindowsPowerShell\v1.0\powershell.exe" '-NoLogo -NoProfile -ExecutionPolicy RemoteSigned -WindowStyle Hidden -File "$INSTDIR\launch.ps1"' "$INSTDIR\runtimes\node\node.exe" 0 SW_SHOWMINIMIZED "" "Abrir Resumen Labs"
  CreateShortCut "$SMPROGRAMS\Resumen Labs\Resumen Labs.lnk" "$WINDIR\System32\WindowsPowerShell\v1.0\powershell.exe" '-NoLogo -NoProfile -ExecutionPolicy RemoteSigned -WindowStyle Hidden -File "$INSTDIR\launch.ps1"' "$INSTDIR\runtimes\node\node.exe" 0 SW_SHOWMINIMIZED "" "Abrir Resumen Labs"
  CreateShortCut "$SMPROGRAMS\Resumen Labs\Desinstalar Resumen Labs.lnk" "$INSTDIR\uninstall.exe"
  ; The web portal can open this already prepared local motor. The command is
  ; fixed: no URL or query is interpolated into PowerShell code or file paths.
  WriteRegStr HKCU "Software\Classes\resumenlabs" "" "URL:Resumen Labs"
  WriteRegStr HKCU "Software\Classes\resumenlabs" "URL Protocol" ""
  WriteRegStr HKCU "Software\Classes\resumenlabs" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "Software\Classes\resumenlabs" "AppId" "${APP_ID}"
  WriteRegStr HKCU "Software\Classes\resumenlabs\DefaultIcon" "" "$INSTDIR\runtimes\node\node.exe,0"
  WriteRegStr HKCU "Software\Classes\resumenlabs\shell\open\command" "" '$\"$WINDIR\System32\WindowsPowerShell\v1.0\powershell.exe$\" -NoLogo -NoProfile -ExecutionPolicy RemoteSigned -WindowStyle Hidden -File $\"$INSTDIR\launch.ps1$\"'
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayName" "Resumen Labs"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "Publisher" "Resumen Labs"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "UninstallString" '$\"$INSTDIR\uninstall.exe$\"'
  WriteRegStr HKCU "${UNINSTALL_KEY}" "QuietUninstallString" '$\"$INSTDIR\uninstall.exe$\" /S'
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayIcon" "$INSTDIR\runtimes\node\node.exe,0"
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoRepair" 1
  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "EstimatedSize" $0
  IfErrors registration_failed
  SetErrorLevel 0
  Goto registration_done
  registration_failed:
    StrCpy $Status "failed"
    StrCpy $StateMessage "La aplicación se preparó, pero Windows no pudo crear todos los accesos de instalación."
    StrCpy $StateDetail "Vuelve a ejecutar el instalador con el mismo usuario y carpeta. Los proyectos y las descargas comprobadas se conservarán."
    Call WriteFallbackState
    Call SaveDiagnostic
    IfSilent +2
      MessageBox MB_OK|MB_ICONSTOP "$StateMessage $StateDetail"
    SetErrorLevel 1
    Abort
  registration_done:
SectionEnd

Function OpenApplication
  Exec '$\"$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe$\" -NoLogo -NoProfile -ExecutionPolicy RemoteSigned -WindowStyle Hidden -File $\"$INSTDIR\launch.ps1$\"'
FunctionEnd

Function un.onInit
  SetShellVarContext current
  InitPluginsDir
  SetOutPath "$PLUGINSDIR"
  File /oname=uninstall-guard.ps1 "${UNINSTALL_GUARD_FILE}"
  Call un.VerifyInstallation
FunctionEnd

Function un.VerifyInstallation
  nsExec::ExecToStack '$\"$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe$\" -NoLogo -NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -WindowStyle Hidden -File $\"$PLUGINSDIR\uninstall-guard.ps1$\" -InstallDir $\"$INSTDIR$\" -StatePath $\"$PLUGINSDIR\uninstall-progress.ini$\"'
  Pop $0
  Pop $1
  ${If} $0 != 0
    ReadINIStr $1 "$PLUGINSDIR\uninstall-progress.ini" "progress" "message"
    ${If} $1 == ""
      StrCpy $1 "No se pudo comprobar la instalación. No se eliminaron archivos."
    ${EndIf}
    CreateDirectory "$LOCALAPPDATA\ResumenLabs\InstallerCache"
    CopyFiles /SILENT "$PLUGINSDIR\uninstall-progress.ini" "$LOCALAPPDATA\ResumenLabs\InstallerCache\last-uninstall.ini"
    IfSilent +2
      MessageBox MB_OK|MB_ICONSTOP "$1"
    SetErrorLevel 1
    Abort
  ${EndIf}
FunctionEnd

Section "Uninstall"
  ; Remove only directories and files managed by this installer. Additional
  ; user files in the root, and all AppData projects/models, are preserved.
  SetShellVarContext current
  ; Check again after the confirmation page, immediately before removal.
  Call un.VerifyInstallation
  SetOutPath "$TEMP"
  ClearErrors
  RMDir /r "$INSTDIR\app"
  RMDir /r "$INSTDIR\runtimes"
  IfErrors removal_failed
  Delete "$INSTDIR\launch.ps1"
  Delete "$INSTDIR\apply-update.ps1"
  Delete "$INSTDIR\update-tools.mjs"
  Delete "$INSTDIR\runtime-catalog.json"
  IfErrors removal_failed
  Delete "$INSTDIR\installation.json"
  Delete "$INSTDIR\uninstall.exe"
  IfErrors removal_failed
  RMDir "$INSTDIR"
  Delete "$DESKTOP\Resumen Labs.lnk"
  Delete "$SMPROGRAMS\Resumen Labs\Resumen Labs.lnk"
  Delete "$SMPROGRAMS\Resumen Labs\Desinstalar Resumen Labs.lnk"
  RMDir "$SMPROGRAMS\Resumen Labs"
  DeleteRegKey HKCU "${UNINSTALL_KEY}"
  ReadRegStr $0 HKCU "Software\Classes\resumenlabs" "InstallLocation"
  ${If} $0 == "$INSTDIR"
    DeleteRegKey HKCU "Software\Classes\resumenlabs"
  ${EndIf}
  SetErrorLevel 0
  Goto removal_done
  removal_failed:
    CreateDirectory "$LOCALAPPDATA\ResumenLabs\InstallerCache"
    WriteINIStr "$LOCALAPPDATA\ResumenLabs\InstallerCache\last-uninstall.ini" "progress" "status" "failed"
    WriteINIStr "$LOCALAPPDATA\ResumenLabs\InstallerCache\last-uninstall.ini" "progress" "message" "Windows no pudo eliminar algunos archivos del programa. Cierra Resumen Labs y vuelve a desinstalar. Tus proyectos se conservaron."
    IfSilent +2
      MessageBox MB_OK|MB_ICONSTOP "Windows no pudo eliminar algunos archivos del programa. Cierra Resumen Labs y vuelve a desinstalar. Tus proyectos se conservaron."
    SetErrorLevel 1
    Abort
  removal_done:
SectionEnd
