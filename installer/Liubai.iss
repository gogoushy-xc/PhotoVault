; 留白 Liubai 2.0.0 Windows 11 简体中文安装向导（Inno Setup 6）
; 一步步选择安装路径、关联常见图片格式、右键菜单与引导设为默认看图软件
; 无需外部语言包文件，UTF-8 with BOM 内置完整简体中文文案，卸载自动清理注册表

#define MyAppName "Liubai"
#define MyAppDisplayName "留白"
#define MyAppVersion "2.0.0"
#define MyAppExeName "Liubai.exe"
#define MyAppId "{{9B2D6E4A-3F81-4C7D-A5E0-71C8B4D9F2A6}"
#define SourceDir "..\dist\release-app"
#define OutputDir "..\dist\installer"

[Setup]
AppId={#MyAppId}
AppName={#MyAppDisplayName}
AppVersion={#MyAppVersion}
AppPublisher=留白 Liubai
DefaultDirName={localappdata}\{#MyAppName}
DefaultGroupName={#MyAppDisplayName}
AllowNoIcons=yes
DisableDirPage=no
DisableProgramGroupPage=yes
OutputDir={#OutputDir}
OutputBaseFilename=Liubai-Setup-{#MyAppVersion}
SetupIconFile=..\assets\icon.ico
UninstallDisplayIcon={app}\{#MyAppExeName}
Compression=lzma2/max
SolidCompression=yes
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
WizardStyle=modern
CloseApplications=force
VersionInfoVersion={#MyAppVersion}

[Languages]
Name: "chinesesimplified"; MessagesFile: "compiler:Default.isl"

[Messages]
SetupWindowTitle=安装 — %1
UninstallAppFullTitle=卸载 %1
ButtonNext=下一步(&N) >
ButtonBack=< 上一步(&B)
ButtonInstall=立即安装(&I)
ButtonFinish=完成(&F)
ButtonCancel=取消
ButtonBrowse=浏览(&R)...
WelcomeLabel1=欢迎使用 [name] 安装向导
WelcomeLabel2=本向导将在您的电脑上安装 [name/ver]（轻快的 Windows 11 本地图片浏览器）。%n%n建议在继续之前关闭已运行的「留白」窗口。
WizardSelectDir=选择安装位置
SelectDirDesc=您希望将 [name] 安装到哪个文件夹？
SelectDirLabel3=安装程序将把 [name] 安装到以下文件夹中。
SelectDirBrowseLabel=若要继续，请单击“下一步”。若要选择其他文件夹，请单击“浏览”。
DiskSpaceGBLabel=至少需要 [gb] GB 可用磁盘空间。
DiskSpaceMBLabel=至少需要 [mb] MB 可用磁盘空间。
WizardSelectTasks=选择附加任务与系统集成
SelectTasksDesc=请选择希望安装程序执行的系统集成选项：
SelectTasksLabel2=选择安装 [name] 时要同时配置的选项，然后单击“下一步”。
WizardReady=准备安装
ReadyLabel1=安装程序已准备好在您的电脑上安装 [name]。
ReadyLabel2a=单击“立即安装”开始安装；如需检查或修改设置，请单击“上一步”。
ReadyMemoDir=安装位置：
ReadyMemoTasks=附加任务：
WizardInstalling=正在安装
InstallingLabel=正在将 [name] 安装到您的电脑，请稍候...
FinishedHeadingLabel=[name] 安装完成
FinishedLabelNoIcons=安装程序已将 [name] 安装到您的电脑中。
FinishedLabel=安装程序已将 [name] 安装到您的电脑中。您可以通过桌面或开始菜单快捷方式启动它。
ClickFinish=单击“完成”退出安装向导。
ExitSetupTitle=退出安装
ExitSetupMessage=安装尚未完成。如果现在退出，程序将不会被安装。%n%n确定要退出安装向导吗？
ConfirmUninstall=确定要彻底卸载 %1 及其所有组件吗？（将同步清理注册表图片关联）
UninstalledAll=%1 已从您的电脑中干净卸载。

[Tasks]
Name: "assoc"; Description: "关联常见图片格式（JPG、PNG、WebP、AVIF、HEIC、GIF、BMP、SVG）"; GroupDescription: "Windows 系统集成："
Name: "foldermenu"; Description: "添加到文件夹右键菜单（使用 留白 浏览图片）"; GroupDescription: "Windows 系统集成："
Name: "desktopicon"; Description: "创建桌面快捷方式"; GroupDescription: "快捷方式："

[Files]
Source: "{#SourceDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\{#MyAppDisplayName}"; Filename: "{app}\{#MyAppExeName}"
Name: "{group}\卸载 {#MyAppDisplayName}"; Filename: "{uninstallexe}"
Name: "{userdesktop}\{#MyAppDisplayName}"; Filename: "{app}\{#MyAppExeName}"; Tasks: desktopicon

[Run]
Filename: "{app}\{#MyAppExeName}"; Parameters: "--install-shell --with-folder-menu"; Tasks: assoc and foldermenu; Flags: runhidden waituntilterminated
Filename: "{app}\{#MyAppExeName}"; Parameters: "--install-shell"; Tasks: assoc and not foldermenu; Flags: runhidden waituntilterminated
Filename: "{app}\{#MyAppExeName}"; Parameters: "--install-folder-menu-only"; Tasks: not assoc and foldermenu; Flags: runhidden waituntilterminated
Filename: "{app}\{#MyAppExeName}"; Parameters: "--open-default-apps"; Description: "打开 Windows 默认应用设置，将「留白」设为默认看图软件"; Flags: nowait postinstall skipifsilent unchecked
Filename: "{app}\{#MyAppExeName}"; Description: "立即启动 留白"; Flags: nowait postinstall skipifsilent

[UninstallRun]
Filename: "{app}\{#MyAppExeName}"; Parameters: "--remove-shell"; Flags: runhidden waituntilterminated; RunOnceId: "RemoveShellIntegration"
