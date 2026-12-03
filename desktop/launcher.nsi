; Photo Studio.exe: the whole of Photo Studio in one file.
;
; Double-click it and it starts Photo Studio. Everything Photo Studio keeps (photos, database, settings,
; logs) goes in a "Photo Studio Data" folder next to it, so the two belong together. The app itself is
; unpacked into that folder too (Photo Studio Data\program\<version>), the first time each version starts;
; after that it starts straight from there with no window of its own. An update is unpacked ahead of time,
; while the old version is still in use: Photo Studio starts the downloaded file with PHOTO_STUDIO_PREPARE
; set to the data folder, and it unpacks there silently and exits, so the update itself is just a restart. Nothing is installed or registered
; with Windows, and it needs no administrator rights.
;
; Built by the Windows workflow after electron-builder has made release\win-unpacked:
;   makensis /DVERSION=1.4.40 /DSRC=<win-unpacked> /DOUT=<Photo-Studio.exe> desktop\launcher.nsi

Unicode true
ManifestDPIAware true
RequestExecutionLevel user
SetCompressor /SOLID lzma
SetCompressorDictSize 64
XPStyle on

!ifndef VERSION
  !error "Pass /DVERSION=major.minor.patch"
!endif
!ifndef SRC
  !error "Pass /DSRC=<the unpacked app folder>"
!endif
!ifndef OUT
  !define OUT "Photo-Studio.exe"
!endif
!define DATA_FOLDER "Photo Studio Data"

!include FileFunc.nsh
!include LogicLib.nsh

Name "Photo Studio"
Caption "Photo Studio"
SubCaption 3 ": getting ready"
SubCaption 4 ": ready"
OutFile "${OUT}"
Icon "build\icon.ico"
BrandingText "Photo Studio ${VERSION}"
ShowInstDetails nevershow
AutoCloseWindow true
InstallDir "$EXEDIR"

VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "Photo Studio"
VIAddVersionKey "FileDescription" "Photo Studio"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "Photo Studio"

Page instfiles

Var Data
Var App
Var Args
Var Smoke
Var Prepare

; Starts the unpacked app. It is told where this file is, so it can update it.
Function Launch
  SetOutPath "$App"
  ${If} $Smoke == 1
    ; Self-test: wait for it and pass on its result.
    ExecWait '"$App\Photo Studio.exe" --launcher="$EXEPATH" $Args' $0
    SetErrorLevel $0
  ${Else}
    Exec '"$App\Photo Studio.exe" --launcher="$EXEPATH" $Args'
  ${EndIf}
FunctionEnd

; $0 = a folder: does this file's folder sit inside it?
Function InFolder
  StrCpy $1 0
  ${If} $0 != ""
    StrCpy $0 "$0\"
    StrLen $2 $0
    StrCpy $3 "$EXEDIR\" $2
    ${If} $3 == $0
      StrCpy $1 1
    ${EndIf}
  ${EndIf}
FunctionEnd

; The first start in a folder: warn about places that are a poor home for a photo library and database.
Function CheckFolder
  StrCpy $4 0
  ReadEnvStr $0 OneDrive
  Call InFolder
  IntOp $4 $4 | $1
  ReadEnvStr $0 OneDriveConsumer
  Call InFolder
  IntOp $4 $4 | $1
  ReadEnvStr $0 OneDriveCommercial
  Call InFolder
  IntOp $4 $4 | $1
  ${If} $4 == 1
    MessageBox MB_YESNO|MB_ICONEXCLAMATION|MB_DEFBUTTON2 "Photo Studio keeps your photos and its database in a $\"${DATA_FOLDER}$\" folder next to this file.$\r$\n$\r$\nThis folder is synced by OneDrive. OneDrive would upload all of it (it grows to several GB) and can damage the database while Photo Studio is using it.$\r$\n$\r$\nBest: click No, make a folder that isn't synced (for example C:\Photo Studio), move this file there and start it from there.$\r$\n$\r$\nUse this folder anyway?" IDYES done
    Quit
  ${EndIf}
  ${If} $EXEDIR == "$PROFILE\Downloads"
  ${OrIf} $EXEDIR == "$DESKTOP"
    MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "Photo Studio keeps your photos and its database in a $\"${DATA_FOLDER}$\" folder next to this file, so it would all go in:$\r$\n$EXEDIR$\r$\n$\r$\nBest: click No, make a folder for Photo Studio (for example C:\Photo Studio), move this file there and start it from there.$\r$\n$\r$\nKeep it here anyway?" IDYES done
    Quit
  ${EndIf}
  done:
FunctionEnd

Function .onInit
  ${GetParameters} $Args
  StrCpy $Data "$EXEDIR\${DATA_FOLDER}"
  StrCpy $App "$Data\program\${VERSION}"
  StrCpy $Smoke 0
  StrCpy $Prepare 0
  ; Unpack only, out of sight, for the version of Photo Studio that downloaded this update.
  ReadEnvStr $0 PHOTO_STUDIO_PREPARE
  ${If} $0 != ""
    StrCpy $Prepare 1
    StrCpy $Data $0
    StrCpy $App "$Data\program\${VERSION}"
    SetSilent silent
    ${If} ${FileExists} "$App\.ready"
      Quit
    ${EndIf}
  ${EndIf}
  ClearErrors
  ${GetOptions} $Args "--smoke-test" $0
  ${IfNot} ${Errors}
    StrCpy $Smoke 1
  ${EndIf}

  ; This version is unpacked already: just start it (no window from here).
  ${If} ${FileExists} "$App\.ready"
    Call Launch
    Quit
  ${EndIf}

  ${IfNot} ${FileExists} "$Data\*.*"
  ${AndIf} $Smoke != 1
  ${AndIf} $Prepare != 1
    Call CheckFolder
  ${EndIf}

  ; Somewhere Photo Studio can write (not Program Files, a CD or a read-only share).
  ClearErrors
  CreateDirectory "$Data\program"
  FileOpen $0 "$Data\program\.write-test" w
  ${If} ${Errors}
    MessageBox MB_OK|MB_ICONSTOP "Photo Studio can't save anything in this folder:$\r$\n$EXEDIR$\r$\n$\r$\nIt keeps your photos and its database next to this file. Move it to a folder of your own (for example C:\Photo Studio) and start it from there." /SD IDOK
    SetErrorLevel 2
    Quit
  ${EndIf}
  FileClose $0
  Delete "$Data\program\.write-test"
FunctionEnd

Section
  SetDetailsPrint textonly
  DetailPrint "Getting Photo Studio ready (about a minute, only this once)..."
  SetDetailsPrint none
  ; Unpack beside the final folder and only then put it in place, so a half-unpacked copy is never used.
  RMDir /r "$App.part"
  SetOutPath "$App.part"
  File /r "${SRC}\*.*"
  SetOutPath "$Data\program"
  RMDir /r "$App"
  ClearErrors
  Rename "$App.part" "$App"
  ${If} ${Errors}
    MessageBox MB_OK|MB_ICONSTOP "Photo Studio couldn't finish unpacking into:$\r$\n$App$\r$\n$\r$\nClose anything using that folder and start Photo Studio again." /SD IDOK
    SetErrorLevel 3
    Quit
  ${EndIf}
  FileOpen $0 "$App\.ready" w
  FileWrite $0 "${VERSION}"
  FileClose $0
  ${If} $Prepare == 1
    Return
  ${EndIf}
  SetDetailsPrint textonly
  DetailPrint "Starting Photo Studio..."
  Call Launch
SectionEnd
