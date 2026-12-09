; Astro Plan Sender for Windows: the installer (Inno Setup 6). Built by
; windows\build.ps1, which passes /DAppVersion=... and /DStage=<folder with
; python\, app\, icon.ico, VERSION, BUILD>.
;
; Installs for the current user only (no admin rights), into %LOCALAPPDATA%\
; Programs. It registers the asiairplan:// link the planner opens and the
; .asiairplan file type, and adds a Start-menu shortcut that opens an empty
; window. Settings live in %LOCALAPPDATA%\ASIAIR Plan Sender (its name before the rename) and are kept on
; uninstall.

#ifndef AppVersion
  #define AppVersion "0.0.0"
#endif
#ifndef Stage
  #define Stage "build\stage"
#endif

[Setup]
AppId={{E4F7B3A1-9C2D-4E6B-8A0F-7D1C2B3E4F50}
AppName=Astro Plan Sender
AppVersion={#AppVersion}
AppVerName=Astro Plan Sender {#AppVersion}
AppPublisher=Astro Target Planner
AppPublisherURL=https://github.com/dgsgc/astro-target-planner
AppSupportURL=https://github.com/dgsgc/astro-target-planner/issues
AppUpdatesURL=https://github.com/dgsgc/astro-target-planner/releases
DefaultDirName={localappdata}\Programs\Astro Plan Sender
DisableDirPage=yes
DisableProgramGroupPage=yes
DisableReadyPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputBaseFilename=Astro-Plan-Sender-Setup
SetupIconFile={#Stage}\icon.ico
UninstallDisplayIcon={app}\icon.ico
UninstallDisplayName=Astro Plan Sender
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
CloseApplications=no
RestartApplications=no

[Files]
Source: "{#Stage}\*"; DestDir: "{app}"; Flags: recursesubdirs ignoreversion createallsubdirs

[Icons]
Name: "{autoprograms}\Astro Plan Sender"; Filename: "{app}\python\pythonw.exe"; Parameters: "-s -B -m sendwin"; WorkingDir: "{app}"; IconFilename: "{app}\icon.ico"; Comment: "Send plans to an ASIAIR"

[Registry]
; The asiairplan:// link the planner opens in the browser.
Root: HKCU; Subkey: "Software\Classes\asiairplan"; ValueType: string; ValueName: ""; ValueData: "URL:ASIAIR Plan"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Classes\asiairplan"; ValueType: string; ValueName: "URL Protocol"; ValueData: ""
Root: HKCU; Subkey: "Software\Classes\asiairplan\DefaultIcon"; ValueType: string; ValueName: ""; ValueData: "{app}\icon.ico"
; The name browsers show when asking to open the link (otherwise "Python").
Root: HKCU; Subkey: "Software\Classes\asiairplan\shell\open"; ValueType: string; ValueName: "FriendlyAppName"; ValueData: "Astro Plan Sender"
Root: HKCU; Subkey: "Software\Classes\asiairplan\shell\open\command"; ValueType: string; ValueName: ""; ValueData: """{app}\python\pythonw.exe"" -s -B -m sendwin ""%1"""
; The .asiairplan file the planner's "Save as a file" makes.
Root: HKCU; Subkey: "Software\Classes\.asiairplan"; ValueType: string; ValueName: ""; ValueData: "ASIAIRPlanSender.plan"; Flags: uninsdeletevalue
Root: HKCU; Subkey: "Software\Classes\ASIAIRPlanSender.plan"; ValueType: string; ValueName: ""; ValueData: "ASIAIR plan"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Classes\ASIAIRPlanSender.plan\DefaultIcon"; ValueType: string; ValueName: ""; ValueData: "{app}\icon.ico"
Root: HKCU; Subkey: "Software\Classes\ASIAIRPlanSender.plan\shell\open"; ValueType: string; ValueName: "FriendlyAppName"; ValueData: "Astro Plan Sender"
Root: HKCU; Subkey: "Software\Classes\ASIAIRPlanSender.plan\shell\open\command"; ValueType: string; ValueName: ""; ValueData: """{app}\python\pythonw.exe"" -s -B -m sendwin ""%1"""

[Run]
Filename: "{app}\python\pythonw.exe"; Parameters: "-s -B -m sendwin"; WorkingDir: "{app}"; Description: "Open Astro Plan Sender"; Flags: postinstall nowait skipifsilent

[InstallDelete]
; Before the rename (0.1.4 and earlier) the shortcut was "ASIAIR Plan Sender". An update keeps the old
; install folder (same AppId), so only the shortcut needs replacing.
Type: files; Name: "{autoprograms}\ASIAIR Plan Sender.lnk"

[UninstallDelete]
Type: filesandordirs; Name: "{app}"

[Code]
// Stop any of this app's Python processes (from this app's folder only), so the
// files can be replaced on update or removed on uninstall.
procedure StopApp();
var
  R: Integer;
  Dir: String;
begin
  Dir := ExpandConstant('{app}');
  Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'),
    '-NoProfile -NonInteractive -Command "Get-Process python,pythonw -ErrorAction SilentlyContinue | ' +
    'Where-Object { $_.Path -and $_.Path.StartsWith(''' + Dir + '\'', [StringComparison]::OrdinalIgnoreCase) } | Stop-Process -Force"',
    '', SW_HIDE, ewWaitUntilTerminated, R);
  Sleep(400);
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  if DirExists(ExpandConstant('{app}')) then
    StopApp();
  Result := '';
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if CurUninstallStep = usUninstall then
    StopApp();
end;
