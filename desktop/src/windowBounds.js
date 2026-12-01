// Vordergrundfenster (Windows zuerst, dann macOS). Ohne Ergebnis: null → Vollbild-Rand.
const { execFile } = require('node:child_process');

function exec(cmd, args, timeout = 2500) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout, windowsHide: true }, (err, stdout) => {
      if (err) reject(err);
      else resolve(String(stdout || ''));
    });
  });
}

function parseBounds(raw) {
  const n = String(raw || '').trim().split(/[\s,;]+/).map(Number).filter((x) => Number.isFinite(x));
  if (n.length < 4) return null;
  const [x, y, w, h] = n;
  if (w < 80 || h < 80) return null;
  return { x: Math.round(x), y: Math.round(y), width: Math.round(w), height: Math.round(h) };
}

async function foregroundBounds(platform = process.platform) {
  try {
    if (platform === 'win32') {
      const ps = [
        'Add-Type @"',
        'using System; using System.Runtime.InteropServices;',
        'public class ApexWin {',
        '  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();',
        '  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);',
        '  public struct RECT { public int L; public int T; public int R; public int B; }',
        '}',
        '"@',
        '$h = [ApexWin]::GetForegroundWindow(); $r = New-Object ApexWin+RECT;',
        '[void][ApexWin]::GetWindowRect($h, [ref]$r);',
        'Write-Output ("{0} {1} {2} {3}" -f $r.L, $r.T, ($r.R - $r.L), ($r.B - $r.T))',
      ].join('\n');
      return parseBounds(await exec('powershell.exe', ['-NoProfile', '-STA', '-Command', ps]));
    }
    if (platform === 'darwin') {
      const script = 'tell application "System Events" to get {position, size} of first window of (first process whose frontmost is true)';
      return parseBounds((await exec('osascript', ['-e', script])).replace(/,/g, ' '));
    }
  } catch {
    return null;
  }
  return null;
}

module.exports = { foregroundBounds, parseBounds };
