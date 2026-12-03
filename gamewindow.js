// Where the League game window is on screen, so the overlay can sit inside it (windowed or
// borderless), instead of in a corner of the monitor that the game might not cover.
// Uses Windows' GetWindowRect on the "League of Legends" process; returns screen pixels.

const { execFile } = require('child_process');

const SCRIPT = `
Add-Type @"
using System; using System.Runtime.InteropServices;
public class DwWin {
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  public struct RECT { public int Left, Top, Right, Bottom; }
}
"@
$p = Get-Process -Name "League of Legends" -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
if ($p) { $r = New-Object DwWin+RECT; [void][DwWin]::GetWindowRect($p.MainWindowHandle, [ref]$r); "$($r.Left),$($r.Top),$($r.Right),$($r.Bottom),$([DwWin]::IsIconic($p.MainWindowHandle))" }
`;

function gameWindowRect() {
  if (process.platform !== 'win32') return Promise.resolve(null);
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', SCRIPT], { windowsHide: true, timeout: 8000 }, (err, out) => {
      const m = String(out || '').trim().match(/^(-?\d+),(-?\d+),(-?\d+),(-?\d+),(True|False)$/m);
      if (err || !m) return resolve(null);
      const [l, t, r, b] = m.slice(1, 5).map(Number);
      if (m[5] === 'True' || r - l < 200 || b - t < 200) return resolve(null); // minimised or not real
      resolve({ x: l, y: t, width: r - l, height: b - t });
    });
  });
}

module.exports = { gameWindowRect };
