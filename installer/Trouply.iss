; Trouply per-user installer. Built by scripts/build-installer.ps1, which stages
; build\stage first and passes /DAppVersion from package.json:
;
;   ISCC.exe /DAppVersion=1.6 installer\Trouply.iss
;
; Everything shipped comes from build\stage (scripts/stage.ps1). Setup downloads nothing:
; profiles run on the Chrome already on the PC, or on Trouply Chromium or ABS, which are
; downloaded from their makers when the user asks for them in Settings > Browsers.

#if VER < EncodeVer(6, 6, 0)
  #error Inno Setup 6.6 or newer is required (modern dynamic wizard style, PNG wizard images)
#endif
#ifndef AppVersion
  #error Pass /DAppVersion=x.y.z (scripts/build-installer.ps1 does this)
#endif
#define AppName "Trouply"
#define AppExe "Trouply.exe"
#define Stage "..\build\stage"
#define Mutexes "Local\Trouply.SingleInstance,Local\SessionManagerPro.SingleInstance"
#define VCRedistUrl "https://aka.ms/vs/17/release/vc_redist.x64.exe"

[Setup]
; Never change the AppId: upgrades and the uninstall entry are keyed on it.
AppId={{8A83969A-BA8E-40EE-8628-18718BA73ED9}
AppName={#AppName}
AppVersion={#AppVersion}
AppVerName={#AppName} {#AppVersion}
AppPublisher={#AppName}
VersionInfoVersion={#AppVersion}
; Per user, no UAC: {autopf} is %LOCALAPPDATA%\Programs, writable by the app itself (data\, updates\).
PrivilegesRequired=lowest
; An update stays in the folder of the old install, also when that is still called SessionManagerPro: its data is in there.
DefaultDirName={autopf}\{#AppName}
DisableProgramGroupPage=yes
DisableWelcomePage=no
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
WizardStyle=modern dynamic windows11
WizardSizePercent=120
; Setup picks the image closest to the screen's DPI (scripts\make-brand.js draws them).
WizardImageFile=WizardImage-*.png
WizardSmallImageFile=WizardSmallImage-*.png
SetupIconFile=..\assets\Trouply.ico
UninstallDisplayIcon={app}\{#AppExe}
UninstallDisplayName={#AppName}
; The launcher holds this mutex while it runs; Setup asks to close it first.
AppMutex={#Mutexes}
CloseApplications=yes
Compression=lzma2/max
SolidCompression=yes
SetupLogging=yes
OutputDir=..\release
OutputBaseFilename={#AppName}-Setup-{#AppVersion}

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked

[InstallDelete]
; Rebuilt wholesale on every version: stale hashed bundles, packages and runtime files must
; not linger. An old *.dist-info left beside a new one breaks invisible_core's version pin,
; and then no browser starts. None of these hold user data.
Type: filesandordirs; Name: "{app}\frontend\dist"
; Shortcuts from before the app was called Trouply.
Type: files; Name: "{autoprograms}\SessionManagerPro.lnk"
Type: files; Name: "{autodesktop}\SessionManagerPro.lnk"
Type: filesandordirs; Name: "{app}\backend\node_modules"
; The app was called SessionManagerPro before.
Type: files; Name: "{app}\SessionManagerPro.exe"
Type: files; Name: "{app}\assets\SessionManagerPro.ico"
Type: filesandordirs; Name: "{app}\backend\src"
Type: filesandordirs; Name: "{app}\runtime\node"
Type: filesandordirs; Name: "{app}\runtime\python"

[Files]
Source: "{#Stage}\{#AppExe}"; DestDir: "{app}"; Flags: ignoreversion
; The dashboard window (WebView2): loaded from beside the exe.
Source: "{#Stage}\Microsoft.Web.WebView2.Core.dll"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#Stage}\Microsoft.Web.WebView2.WinForms.dll"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#Stage}\WebView2Loader.dll"; DestDir: "{app}"; Flags: ignoreversion
; The panel reads the app version from here.
Source: "{#Stage}\package.json"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#Stage}\LICENSE"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#Stage}\assets\Trouply.ico"; DestDir: "{app}\assets"; Flags: ignoreversion
Source: "{#Stage}\backend\package.json"; DestDir: "{app}\backend"; Flags: ignoreversion
Source: "{#Stage}\backend\src\*"; DestDir: "{app}\backend\src"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#Stage}\backend\node_modules\*"; DestDir: "{app}\backend\node_modules"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#Stage}\frontend\dist\*"; DestDir: "{app}\frontend\dist"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#Stage}\runtime\node\*"; DestDir: "{app}\runtime\node"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#Stage}\runtime\python\*"; DestDir: "{app}\runtime\python"; Flags: ignoreversion recursesubdirs createallsubdirs

[Dirs]
; No flags: these hold the user's data, so the uninstaller leaves them unless asked (below).
Name: "{app}\data"
Name: "{app}\updates"
Name: "{app}\resources\proxies"
Name: "{app}\resources\fpts"

[Icons]
Name: "{autoprograms}\{#AppName}"; Filename: "{app}\{#AppExe}"
Name: "{autodesktop}\{#AppName}"; Filename: "{app}\{#AppExe}"; Tasks: desktopicon

[Run]
Filename: "{app}\{#AppExe}"; Description: "{cm:LaunchProgram,{#AppName}}"; Flags: nowait postinstall skipifsilent

; The app's own updater (backend\src\features\updates.js) runs Setup silently and expects the app back.
Filename: "{app}\{#AppExe}"; Flags: nowait; Check: IsUpdate

[UninstallDelete]
; Written at run time, so the uninstaller does not know them otherwise.
Type: filesandordirs; Name: "{localappdata}\Trouply\updates"
Type: filesandordirs; Name: "{app}\backend\src\__pycache__"
Type: filesandordirs; Name: "{localappdata}\Trouply\edge_profile"
Type: filesandordirs; Name: "{localappdata}\Trouply\webview2"
Type: files; Name: "{localappdata}\Trouply\window.json"
Type: dirifempty; Name: "{localappdata}\Trouply"

[Code]
const
  VCKey = 'SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\x64';

{ The x64 redistributable registers in either registry view depending on its version. }
function VCRuntimeInstalled: Boolean;
var
  Installed: Cardinal;
begin
  Result := (RegQueryDWordValue(HKLM64, VCKey, 'Installed', Installed) and (Installed = 1)) or
            (RegQueryDWordValue(HKLM32, VCKey, 'Installed', Installed) and (Installed = 1));
end;

function IsUpdate: Boolean;
begin
  Result := ExpandConstant('{param:UPDATE|0}') = '1';
end;

function InitializeSetup: Boolean;
var
  ErrorCode, I: Integer;
begin
  Result := True;
  if IsUpdate then
  begin
    { The app started us and is closing its browsers, which takes a while with many of them.
      After two minutes Setup asks to close it, as it always does. }
    for I := 1 to 600 do
    begin
      if not CheckForMutexes('{#Mutexes}') then Break;
      Sleep(200);
    end;
    Exit;
  end;
  if VCRuntimeInstalled then Exit;
  Log('Visual C++ 2015-2022 x64 runtime not found');
  { Warn and carry on: the app installs fine, only starting a profile may need the runtime. }
  if SuppressibleMsgBox(
       '{#AppName} needs the Microsoft Visual C++ 2015-2022 runtime (x64), which is not installed.' + #13#10#13#10 +
       'Setup will continue. Install the runtime before starting a profile:' + #13#10 + '{#VCRedistUrl}' + #13#10#13#10 +
       'Open the download now?',
       mbInformation, MB_YESNO, IDNO) = IDYES then
    ShellExec('open', '{#VCRedistUrl}', '', '', SW_SHOWNORMAL, ewNoWait, ErrorCode);
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if CurUninstallStep <> usPostUninstall then Exit;
  { The engine cache in %LOCALAPPDATA%\invisible-playwright stays: a developer checkout shares it. }
  if not UninstallSilent and
     (MsgBox('Also delete your profiles, cookies, proxies and logs?' + #13#10#13#10 +
        ExpandConstant('{app}') + #13#10#13#10 + 'This cannot be undone.',
        mbConfirmation, MB_YESNO or MB_DEFBUTTON2) = IDYES) then
  begin
    { Only what the app writes: a folder typed into the directory box may hold other things. }
    DelTree(ExpandConstant('{app}\data'), True, True, True);
    DelTree(ExpandConstant('{app}\updates'), True, True, True);
    DelTree(ExpandConstant('{app}\resources'), True, True, True);
    RemoveDir(ExpandConstant('{app}'));
  end;
end;
