<#
.SYNOPSIS
    Checks that MC-Studio Bridge's hidden texture-upload window ("mcsb texture upload") stays out of the taskbar,
    Alt+Tab and Task View (Win+Tab) on Windows.

.DESCRIPTION
    Run it while Minecraft with the mod is on the title screen or in a world (the window is created on the title screen):

        powershell -ExecutionPolicy Bypass -File mod\tools\check-upload-window.ps1

    It lists every top-level window of the java/javaw processes and applies the rules Windows uses for the taskbar,
    Alt+Tab and Task View: a window is listed when it is visible, not cloaked, and either has WS_EX_APPWINDOW or is
    unowned without WS_EX_TOOLWINDOW (Alt+Tab also skips WS_EX_NOACTIVATE windows). The main Minecraft window is the
    control: it must be listed, or the check itself is not working.

    Exit code 0 = PASS, 1 = FAIL, 2 = could not check (Minecraft or the window not found).
#>
param(
    [string]$Title = 'mcsb texture upload'
)

$ErrorActionPreference = 'Stop'

Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class McsbWin {
    public delegate bool EnumProc(IntPtr hwnd, IntPtr lParam);
    [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc proc, IntPtr lParam);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr hwnd, uint cmd);
    [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")] public static extern IntPtr GetWindowLongPtr(IntPtr hwnd, int index);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr hwnd, StringBuilder text, int max);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassNameW(IntPtr hwnd, StringBuilder text, int max);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
    [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr hwnd, int attr, out int value, int size);

    public static List<IntPtr> TopLevel() {
        var all = new List<IntPtr>();
        EnumWindows((h, l) => { all.Add(h); return true; }, IntPtr.Zero);
        return all;
    }

    public static string Text(IntPtr hwnd) { var sb = new StringBuilder(512); GetWindowTextW(hwnd, sb, sb.Capacity); return sb.ToString(); }
    public static string Class(IntPtr hwnd) { var sb = new StringBuilder(256); GetClassNameW(hwnd, sb, sb.Capacity); return sb.ToString(); }
    public static uint Pid(IntPtr hwnd) { uint pid; GetWindowThreadProcessId(hwnd, out pid); return pid; }
    public static bool Cloaked(IntPtr hwnd) { int v; return DwmGetWindowAttribute(hwnd, 14 /* DWMWA_CLOAKED */, out v, 4) == 0 && v != 0; }
}
'@

$GW_OWNER = 4
$GWL_EXSTYLE = -20
$WS_EX_TOOLWINDOW = 0x00000080
$WS_EX_APPWINDOW = 0x00040000
$WS_EX_NOACTIVATE = 0x08000000

$pids = @(Get-Process -Name java, javaw -ErrorAction SilentlyContinue | ForEach-Object { [uint32]$_.Id })
if ($pids.Count -eq 0) {
    Write-Host 'No java/javaw process found. Start Minecraft with the mod and open the title screen first.'
    exit 2
}

$rows = foreach ($hwnd in [McsbWin]::TopLevel()) {
    if ($pids -notcontains [McsbWin]::Pid($hwnd)) { continue }
    $ex = [int64][McsbWin]::GetWindowLongPtr($hwnd, $GWL_EXSTYLE)
    $visible = [McsbWin]::IsWindowVisible($hwnd)
    $cloaked = [McsbWin]::Cloaked($hwnd)
    $owned = [McsbWin]::GetWindow($hwnd, $GW_OWNER) -ne [IntPtr]::Zero
    $tool = ($ex -band $WS_EX_TOOLWINDOW) -ne 0
    $app = ($ex -band $WS_EX_APPWINDOW) -ne 0
    $noActivate = ($ex -band $WS_EX_NOACTIVATE) -ne 0
    $listed = $visible -and -not $cloaked -and ($app -or (-not $owned -and -not $tool))
    [pscustomobject]@{
        Title       = [McsbWin]::Text($hwnd)
        Class       = [McsbWin]::Class($hwnd)
        Visible     = $visible
        Cloaked     = $cloaked
        Owned       = $owned
        ToolWindow  = $tool
        AppWindow   = $app
        Taskbar     = $listed
        AltTab      = $listed -and -not $noActivate
        TaskView    = $listed -and -not $noActivate
    }
}

$rows | Format-Table -AutoSize Title, Class, Visible, Cloaked, Owned, ToolWindow, AppWindow, Taskbar, AltTab, TaskView

$upload = @($rows | Where-Object { $_.Title -eq $Title })
$main = @($rows | Where-Object { $_.Title -like 'Minecraft*' -and $_.Title -ne $Title })

if ($upload.Count -eq 0) {
    Write-Host "Window '$Title' not found: the mod is not loaded, the title screen was not shown yet, or uploads fell back to the render thread (see the log)."
    exit 2
}
if ($main.Count -eq 0 -or -not ($main | Where-Object { $_.AltTab })) {
    Write-Host 'CONTROL FAILED: the main Minecraft window is not detected as listed, so this check cannot be trusted.'
    exit 2
}

$bad = @($upload | Where-Object { $_.Taskbar -or $_.AltTab -or $_.TaskView })
if ($bad.Count -gt 0) {
    Write-Host "FAIL: '$Title' would appear in the taskbar / Alt+Tab / Task View."
    exit 1
}
$hint = if ($upload | Where-Object { -not $_.ToolWindow }) { ' (hidden, but WS_EX_TOOLWINDOW is not set)' } else { ' (hidden and WS_EX_TOOLWINDOW)' }
Write-Host "PASS: '$Title' is not in the taskbar, Alt+Tab or Task View$hint; the main window is."
exit 0
