; Compiled by scripts/package-windows.mjs, which passes the definitions below.
#ifndef AppVersion
  #error AppVersion is required
#endif
#ifndef FileVersion
  #error FileVersion is required
#endif
#ifndef SourceDir
  #error SourceDir is required
#endif
#ifndef OutputDir
  #error OutputDir is required
#endif
#ifndef Arch
  #error Arch is required
#endif

#define AppName "Feishin-lite"
#define AppExe "Feishin-lite.exe"
; Must match WINDOWS_APP_ID in src/main/features/core/backend/windows-media-identity.ts.
#define AppUserModelId "org.feishinlite.player"

[Setup]
; Identifies upgrades. Never change it.
AppId={{CC9C07A3-4400-414F-9692-7FB6B8695D17}
AppName={#AppName}
AppVersion={#AppVersion}
AppVerName={#AppName} {#AppVersion}
AppPublisher=Feishin-lite contributors
VersionInfoVersion={#FileVersion}
DefaultDirName={autopf}\{#AppName}
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog commandline
MinVersion=10.0.17763
#if Arch == "arm64"
ArchitecturesAllowed=arm64
ArchitecturesInstallIn64BitMode=arm64
#else
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
#endif
LicenseFile=..\LICENSE
SetupIconFile=..\assets\icons\icon.ico
UninstallDisplayIcon={app}\{#AppExe}
UninstallDisplayName={#AppName}
OutputDir={#OutputDir}
OutputBaseFilename={#AppName}-{#AppVersion}-windows-{#Arch}-setup
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
; [Code] asks the user to exit the application instead of closing it for them.
CloseApplications=no

[Languages]
Name: "en"; MessagesFile: "compiler:Default.isl"
Name: "zhhans"; MessagesFile: "compiler:Default.isl,ChineseSimplified.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked

[Files]
Source: "{#SourceDir}\*"; DestDir: "{app}"; Excludes: "\resources\default_app.asar"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "..\LICENSE"; DestDir: "{app}"; DestName: "LICENSE.feishin-lite.txt"; Flags: ignoreversion

[Icons]
Name: "{autoprograms}\{#AppName}"; Filename: "{app}\{#AppExe}"; AppUserModelID: "{#AppUserModelId}"
Name: "{autodesktop}\{#AppName}"; Filename: "{app}\{#AppExe}"; AppUserModelID: "{#AppUserModelId}"; Tasks: desktopicon

[Run]
Filename: "{app}\{#AppExe}"; Description: "{cm:LaunchProgram,{#AppName}}"; Flags: nowait postinstall skipifsilent

[Code]
function IsAppRunning: Boolean;
var
  ExitCode: Integer;
begin
  Result := Exec(ExpandConstant('{cmd}'),
    '/C tasklist /NH /FI "IMAGENAME eq {#AppExe}" | find /I "{#AppExe}"',
    '', SW_HIDE, ewWaitUntilTerminated, ExitCode) and (ExitCode = 0);
end;

{ Returns once the user has exited the application, or False when they cancel. }
function WaitForAppExit(Prompt: String): Boolean;
begin
  Result := True;
  while Result and IsAppRunning do
    Result := SuppressibleMsgBox(Prompt, mbError, MB_OKCANCEL, IDCANCEL) = IDOK;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Prompt: String;
begin
  Result := '';
  Prompt := FmtMessage(SetupMessage(msgSetupAppRunningError), ['{#AppName}']);
  if not WaitForAppExit(Prompt) then
    Result := Prompt;
end;

function InitializeUninstall: Boolean;
begin
  Result := WaitForAppExit(
    FmtMessage(SetupMessage(msgUninstallAppRunningError), ['{#AppName}']));
end;
