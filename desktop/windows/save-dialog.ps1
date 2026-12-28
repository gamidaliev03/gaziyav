# Windows CI only: if Electron's actual File System Access picker opens, choose the scratch filename
# in that application's native Save As dialog. No simulated picker/renderer APIs and no global keystrokes.
param(
    [Parameter(Mandatory=$true)][int]$TargetPid,
    [Parameter(Mandatory=$true)][string]$OutputFile
)
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or -not $env:RUNNER_TEMP) { throw 'Disposable Windows CI only' }
$full = [IO.Path]::GetFullPath($OutputFile)
$temp = [IO.Path]::GetFullPath($env:RUNNER_TEMP).TrimEnd('\') + '\'
if (-not $full.StartsWith($temp,[StringComparison]::OrdinalIgnoreCase) -or [IO.Path]::GetFileName($full) -ne 'gaziyav-windows-smoke.mp4') { throw 'Unexpected save destination' }
$owned = Get-Process -Id $TargetPid
if ($owned.ProcessName -ne 'Gaziyav') { throw 'Not the Gaziyav executable under test' }
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$pidCondition = [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ProcessIdProperty, $TargetPid)
$editId = [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::AutomationIdProperty, '1001')
$saveId = [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::AutomationIdProperty, '1')
$seen = @{}
$until = [DateTime]::UtcNow.AddSeconds(35)
do {
    foreach ($window in ([System.Windows.Automation.AutomationElement]::RootElement).FindAll([System.Windows.Automation.TreeScope]::Children, $pidCondition)) {
        try {
            # Classic IFileDialog window, in the exact process. Ignore warning/message windows.
            # Keep UTF-8 without BOM ASCII-only: Windows PowerShell 5.1 interprets it with the ANSI code page.
            # .NET regex Unicode escapes preserve the two exact Russian title alternatives.
            $signature = $window.Current.ClassName + ' | ' + $window.Current.Name
            if (-not $seen.ContainsKey($signature)) { $seen[$signature] = $true; Write-Output ('Owned window: ' + $signature) }
            if ($window.Current.ClassName -ne '#32770') { continue }
            if ($window.Current.Name -notmatch '^(Save As|Save|\u0421\u043e\u0445\u0440\u0430\u043d\u0435\u043d\u0438\u0435|\u0421\u043e\u0445\u0440\u0430\u043d\u0438\u0442\u044c \u043a\u0430\u043a)$') { continue }
            $edit = $window.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $editId)
            $save = $window.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $saveId)
            if (-not $edit -or -not $save -or $edit.Current.ControlType -ne [System.Windows.Automation.ControlType]::Edit -or $save.Current.ControlType -ne [System.Windows.Automation.ControlType]::Button) {
                $controls = 'Matching title; edit=' + [bool]$edit + '; save=' + [bool]$save
                if (-not $seen.ContainsKey($controls)) { $seen[$controls] = $true; Write-Output $controls }
                continue
            }
            $value = $edit.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
            $invoke = $save.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
            $value.SetValue($full)
            $invoke.Invoke()
            Write-Output 'Native Save As accepted for the isolated export path'
            exit 0
        } catch [System.Windows.Automation.ElementNotAvailableException] {
            # A chooser might disappear during enumeration. Retry only the same PID.
        }
    }
    Start-Sleep -Milliseconds 250
} while ([DateTime]::UtcNow -lt $until)
Write-Output 'No matching native Save As dialog; ordinary download may have been used.'
exit 3
