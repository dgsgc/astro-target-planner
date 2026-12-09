"""Where the Windows app's files live, and finding Microsoft Edge."""

import json
import os
import subprocess
from pathlib import Path

APP = Path(__file__).resolve().parents[2]      # the install folder (holds python\ and app\)
PYTHONW = APP / "python" / "pythonw.exe"
ICON = APP / "icon.ico"

DATA = Path(os.environ.get("LOCALAPPDATA") or Path.home() / "AppData" / "Local") / "ASIAIR Plan Sender"  # its name before the rename: settings carry over
CONFIG = DATA / "config.json"

CREATE_NO_WINDOW = 0x08000000


def version() -> str:
    try:
        return (APP / "VERSION").read_text(encoding="utf-8").strip() or "dev"
    except OSError:
        from . import __version__
        return __version__


def load_config() -> dict:
    try:
        return json.loads(CONFIG.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def save_config(cfg: dict):
    DATA.mkdir(parents=True, exist_ok=True)
    CONFIG.write_text(json.dumps(cfg, indent=2), encoding="utf-8")


def edge() -> str:
    """Microsoft Edge's program (every Windows 10/11 PC has it), or "" if missing."""
    try:
        import winreg
        for root in (winreg.HKEY_CURRENT_USER, winreg.HKEY_LOCAL_MACHINE):
            try:
                p = winreg.QueryValue(root, r"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe")
                if p and os.path.exists(p.strip('"')):
                    return p.strip('"')
            except OSError:
                pass
    except ImportError:
        pass
    for base in (os.environ.get("ProgramFiles(x86)"), os.environ.get("ProgramFiles")):
        if base:
            p = os.path.join(base, "Microsoft", "Edge", "Application", "msedge.exe")
            if os.path.exists(p):
                return p
    return ""


def window_size(width: int = 580, height: int = 1000) -> str:
    """The window's size, no taller than the screen's work area (small laptops are 768 high)."""
    try:
        import ctypes
        from ctypes import wintypes
        r = wintypes.RECT()
        if ctypes.windll.user32.SystemParametersInfoW(0x30, 0, ctypes.byref(r), 0):  # SPI_GETWORKAREA
            height = max(500, min(height, r.bottom - r.top - 20))
    except (AttributeError, OSError):
        pass
    return f"{width},{height}"


def open_app_window(url: str, size: str | None = None):
    """Open the page in a window of its own (Edge app mode), or the normal browser."""
    e = edge()
    size = size or window_size()
    if e:
        try:
            subprocess.Popen([e, f"--app={url}", f"--window-size={size}", "--window-position=40,10"],
                             creationflags=CREATE_NO_WINDOW)
            return
        except OSError:
            pass
    import webbrowser
    webbrowser.open(url)


def pick_key_file() -> str | None:
    """Show a native Open dialog (via PowerShell) and return the chosen path, or None."""
    ps = (
        "Add-Type -AssemblyName System.Windows.Forms; "
        "$d = New-Object System.Windows.Forms.OpenFileDialog; "
        "$d.Title = 'Choose your ASIAIR RSA key file'; "
        "$d.Filter = 'Key files (*.pem;*.key;*.txt)|*.pem;*.key;*.txt|All files (*.*)|*.*'; "
        "if ($d.ShowDialog() -eq 'OK') { [Console]::Out.Write($d.FileName) }"
    )
    try:
        out = subprocess.run(
            ["powershell.exe", "-NoProfile", "-STA", "-NonInteractive", "-Command", ps],
            capture_output=True, text=True, timeout=300, creationflags=CREATE_NO_WINDOW)
        path = out.stdout.strip()
        return path or None
    except (OSError, subprocess.SubprocessError):
        return None
