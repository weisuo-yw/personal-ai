import ctypes
from ctypes import wintypes
import json


class LASTINPUTINFO(ctypes.Structure):
    _fields_ = [("cbSize", wintypes.UINT), ("dwTime", wintypes.DWORD)]


def main():
    """Privacy-safe Win32 presence helper: foreground PID + idle seconds only (no screenshots, no window titles)."""
    user32 = ctypes.windll.user32
    kernel32 = ctypes.windll.kernel32

    hwnd = user32.GetForegroundWindow()
    pid = wintypes.DWORD(0)
    if hwnd:
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))

    lii = LASTINPUTINFO()
    lii.cbSize = ctypes.sizeof(LASTINPUTINFO)
    idle_sec = 0
    if user32.GetLastInputInfo(ctypes.byref(lii)):
        ticks = kernel32.GetTickCount()
        idle_sec = max(0, int((ticks - lii.dwTime) // 1000))

    print(
        json.dumps(
            {
                "pid": pid.value,
                "idleSeconds": idle_sec,
            },
            ensure_ascii=False,
        )
    )


if __name__ == "__main__":
    main()
