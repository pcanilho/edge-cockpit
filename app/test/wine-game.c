// Stands in for the game in linux.py: a window in Wine that writes down the raw input it gets, as
// Star Citizen reads it. Build: x86_64-w64-mingw32-gcc -municode -mwindows -o StarCitizen.exe wine-game.c
#include <stdio.h>
#include <windows.h>

static FILE *out;

static LRESULT CALLBACK proc(HWND w, UINT m, WPARAM a, LPARAM b) {
  if (m == WM_INPUT) {
    RAWINPUT r;
    UINT size = sizeof r;
    GetRawInputData((HRAWINPUT)b, RID_INPUT, &r, &size, sizeof r.header);
    if (r.header.dwType == RIM_TYPEKEYBOARD) {
      USHORT f = r.data.keyboard.Flags;
      fprintf(out, "key%s:%s%02x\n", f & RI_KEY_BREAK ? "up" : "down", f & RI_KEY_E0 ? "e0" : "", r.data.keyboard.MakeCode);
    } else if (r.header.dwType == RIM_TYPEMOUSE && r.data.mouse.usButtonFlags) {
      fprintf(out, "mouse:%04x:%d\n", r.data.mouse.usButtonFlags, (SHORT)r.data.mouse.usButtonData);
    }
    fflush(out);
  }
  if (m == WM_DESTROY) PostQuitMessage(0);
  return DefWindowProcW(w, m, a, b);
}

int WINAPI wWinMain(HINSTANCE self, HINSTANCE prev, PWSTR args, int show) {
  out = _wfopen(args, L"w");
  WNDCLASSW c = {.lpfnWndProc = proc, .hInstance = self, .lpszClassName = L"CryENGINE", .hbrBackground = (HBRUSH)COLOR_WINDOW};
  RegisterClassW(&c);
  HWND w = CreateWindowW(L"CryENGINE", L"Star Citizen", WS_OVERLAPPEDWINDOW | WS_VISIBLE, 0, 0, 1600, 900, NULL, NULL, self, NULL);
  RAWINPUTDEVICE d[] = {{1, 6, 0, w}, {1, 2, 0, w}};
  RegisterRawInputDevices(d, 2, sizeof *d);
  SetForegroundWindow(w);
  for (MSG m; GetMessageW(&m, NULL, 0, 0) > 0;) {
    TranslateMessage(&m);
    DispatchMessageW(&m);
  }
  return 0;
}
