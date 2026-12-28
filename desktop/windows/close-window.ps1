# Disposable Windows CI only: send the normal WM_CLOSE to the exact owned BrowserWindow.
# Never dismiss a dialog, bypass the save guard, terminate a process or send global keystrokes.
param(
    [Parameter(Mandatory=$true)][int]$TargetPid,
    [Parameter(Mandatory=$true)][string]$TargetHwnd
)
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or -not $env:RUNNER_TEMP) { throw 'Disposable Windows CI only' }
if ($TargetHwnd -cnotmatch '^[1-9][0-9]{0,18}$') { throw 'Invalid owned window handle' }
$target = Get-Process -Id $TargetPid
if ($target.ProcessName -ne 'Gaziyav') { throw 'Not the executable under test' }
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class GaziyavTestWindow {
    [DllImport("user32.dll", SetLastError=true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    public static extern bool IsWindow(IntPtr hWnd);
    [DllImport("user32.dll", SetLastError=true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    public static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll", SetLastError=true)]
    public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
    [DllImport("user32.dll", SetLastError=true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    public static extern bool PostMessageW(IntPtr hWnd, uint message, IntPtr wParam, IntPtr lParam);
}
'@
$hwnd = [IntPtr]::new([Int64]::Parse($TargetHwnd))
[uint32]$ownerPid = 0
if (-not [GaziyavTestWindow]::IsWindow($hwnd) -or -not [GaziyavTestWindow]::IsWindowVisible($hwnd)) { throw 'Tracked editor window is not visible' }
$threadId = [GaziyavTestWindow]::GetWindowThreadProcessId($hwnd,[ref]$ownerPid)
if ($threadId -eq 0 -or $ownerPid -ne $TargetPid) { throw 'Tracked editor HWND not owned by the exact test process' }
if (-not [GaziyavTestWindow]::PostMessageW($hwnd,0x10,[IntPtr]::Zero,[IntPtr]::Zero)) { throw 'Normal WM_CLOSE request failed' }
Write-Output "WM_CLOSE posted to owned editor HWND $TargetHwnd (PID $TargetPid); process MainWindowHandle=$($target.MainWindowHandle)."
