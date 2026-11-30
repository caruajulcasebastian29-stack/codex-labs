Unicode true
ManifestSupportedOS all
ManifestDPIAware true
RequestExecutionLevel user
SetCompressor /SOLID lzma
CRCCheck on
ShowInstDetails nevershow
!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "FileFunc.nsh"
!include "x64.nsh"
Name "Actualizar Resumen Labs"
Caption "Corrección privada de Resumen Labs"
OutFile "${OUTPUT_FILE}"
BrandingText "Resumen Labs · sólo en tu computadora"
VIProductVersion "${APP_VERSION}.0"
VIAddVersionKey /LANG=1034 "ProductName" "Resumen Labs"
VIAddVersionKey /LANG=1034 "FileDescription" "Actualización privada de Resumen Labs"
VIAddVersionKey /LANG=1034 "FileVersion" "${APP_VERSION}"
VIAddVersionKey /LANG=1034 "LegalCopyright" "Resumen Labs contributors"
!define MUI_WELCOMEPAGE_TITLE "Actualiza sólo la aplicación"
!define MUI_WELCOMEPAGE_TEXT "Este archivo aplica una corrección privada al estudio ya instalado.$\r$\n$\r$\nNo reinstala los modelos ni las herramientas grandes y no necesita publicar tu proyecto en Internet.$\r$\n$\r$\nGuarda los cambios que estés editando y espera a que terminen los procesos antes de continuar. Tus películas y avances guardados permanecen en su carpeta."
!define MUI_FINISHPAGE_TITLE "Actualización completada"
!define MUI_FINISHPAGE_TEXT "El motor ha comprobado la nueva versión y abrirá el estudio local.$\r$\n$\r$\nSe han conservado tus modelos, herramientas y proyectos."
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_LANGUAGE "Spanish"
Var Port
Var PowerShell
Var Result
Var Message
Var DiagnosticsDirectory
Var RunBase
Var StateFile
Var ExecOutput
Var StageMessage
Function .onInit
  ${IfNot} ${RunningX64}
    IfSilent +2
      MessageBox MB_OK|MB_ICONSTOP "Esta actualización necesita Windows de 64 bits."
    SetErrorLevel 1
    Abort
  ${EndIf}
  StrCpy $Port "3711"
  ${GetParameters} $0
  ${GetOptions} $0 "/PORT=" $1
  ${If} $1 != ""
    StrCpy $Port $1
  ${EndIf}
  System::Call 'shlwapi::StrToIntExW(w "$Port", i 0, *i .r0) i.r1'
  IntFmt $2 "%u" $0
  ${If} $1 == 0
  ${OrIf} $2 != $Port
  ${OrIf} $0 < 1024
  ${OrIf} $0 > 65535
    SetErrorLevel 1
    Abort
  ${EndIf}
  StrCpy $PowerShell "$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe"
  IfFileExists "$PowerShell" +3
    SetErrorLevel 1
    Abort
  InitPluginsDir
  StrCpy $DiagnosticsDirectory "$LOCALAPPDATA\ResumenLabs\InstallerCache"
  ClearErrors
  CreateDirectory "$DiagnosticsDirectory"
  GetTempFileName $RunBase "$DiagnosticsDirectory"
  ${If} ${Errors}
    IfSilent +2
      MessageBox MB_OK|MB_ICONSTOP "Windows no permitió crear el registro del reparador en tu carpeta de usuario. No se ha modificado la aplicación."
    SetErrorLevel 1
    Abort
  ${EndIf}
  Delete "$RunBase"
  StrCpy $StateFile "$RunBase.result.ini"
  SetOutPath "$PLUGINSDIR"
  File /oname=private-update.ps1 "${DRIVER_FILE}"
  File /oname=find-installation.ps1 "${DISCOVERY_FILE}"
  File /oname=application.zip "${PACKAGE_FILE}"
  File /oname=release.json "${ENVELOPE_FILE}"
  SetOutPath "$PLUGINSDIR\recovery"
  File /oname=launch.ps1 "${RECOVERY_LAUNCHER_FILE}"
  File /oname=apply-update.ps1 "${RECOVERY_WORKER_FILE}"
  File /oname=update-tools.mjs "${RECOVERY_TOOLS_FILE}"
  File /oname=files.json "${RECOVERY_CATALOG_FILE}"
  SetOutPath "$PLUGINSDIR"
FunctionEnd
Section "Corrección de la aplicación"
  SetOutPath "$PLUGINSDIR"
  DetailPrint "Comprobando firma y actualizando el estudio local…"
  StrCpy $0 '$\"$PowerShell$\" -NoLogo -NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -WindowStyle Hidden -File .\private-update.ps1 -PackagePath application.zip -EnvelopePath release.json -StatePath $\"$StateFile$\" -TargetVersion ${APP_VERSION} -Port $Port'
  IfSilent 0 +2
    StrCpy $0 '$0 -Silent'
  nsExec::ExecToStack $0
  Pop $Result
  Pop $ExecOutput
  ReadINIStr $1 "$StateFile" "privateUpdate" "status"
  ReadINIStr $Message "$StateFile" "privateUpdate" "message"
  FileOpen $2 "$RunBase-executor.log" w
  FileWriteUTF16LE /BOM $2 "Resumen Labs: resultado del reparador$\r$\nCódigo del proceso: $Result$\r$\nEstado final: $1$\r$\nÚltimo mensaje: $Message$\r$\nSalida de PowerShell: $ExecOutput$\r$\nRegistro de etapas: $StateFile.log$\r$\nEstado detallado: $StateFile$\r$\n"
  FileClose $2
  CopyFiles /SILENT "$RunBase-executor.log" "$DiagnosticsDirectory\last-private-update-executor.log"
  ${If} $Result != 0
  ${OrIf} $1 != "success"
    ${If} $1 != "failed"
      StrCpy $StageMessage $Message
      StrCpy $Message "El reparador terminó sin confirmar el resultado (código $Result). Última etapa: $StageMessage. El registro conserva los detalles."
    ${ElseIf} $Message == ""
      StrCpy $Message "El reparador devolvió un error sin descripción (código $Result). El registro conserva los detalles."
    ${EndIf}
    IfSilent skip_diagnostic
      MessageBox MB_YESNO|MB_ICONSTOP "$Message$\r$\n$\r$\n¿Abrir el diagnóstico para consultar el error real?" IDNO skip_diagnostic
      Exec '$\"$WINDIR\System32\notepad.exe$\" $\"$RunBase-executor.log$\"'
    skip_diagnostic:
    SetErrorLevel 1
    Abort
  ${EndIf}
  SetErrorLevel 0
SectionEnd
