import koffi from 'koffi';

const user32 = koffi.load('user32.dll');
const EnumProc = koffi.proto('bool __stdcall StrateEnumProc(intptr_t hwnd, intptr_t lparam)');
const EnumWindows = user32.func('__stdcall', 'EnumWindows', 'bool', [koffi.pointer(EnumProc), 'intptr_t']);
const GetWindowThreadProcessId = user32.func('__stdcall', 'GetWindowThreadProcessId', 'uint32_t', ['intptr_t', koffi.out(koffi.pointer('uint32_t'))]);
const IsWindowVisible = user32.func('__stdcall', 'IsWindowVisible', 'bool', ['intptr_t']);
const ShowWindowAsync = user32.func('__stdcall', 'ShowWindowAsync', 'bool', ['intptr_t', 'int']);
const GetWindowTextW = user32.func('__stdcall', 'GetWindowTextW', 'int', ['intptr_t', koffi.out(koffi.pointer('uint16_t')), 'int']);
const GetClassNameW = user32.func('__stdcall', 'GetClassNameW', 'int', ['intptr_t', koffi.out(koffi.pointer('uint16_t')), 'int']);
const GetWindowRect = user32.func('__stdcall', 'GetWindowRect', 'bool', ['intptr_t', koffi.out(koffi.pointer('int32_t'))]);
const LockSetForegroundWindow = user32.func('__stdcall', 'LockSetForegroundWindow', 'bool', ['uint32_t']);
const SetForegroundWindow = user32.func('__stdcall', 'SetForegroundWindow', 'bool', ['intptr_t']);
const SetWindowPos = user32.func('__stdcall', 'SetWindowPos', 'bool', ['intptr_t', 'intptr_t', 'int', 'int', 'int', 'int', 'uint32_t']);
const PostMessageW = user32.func('__stdcall', 'PostMessageW', 'bool', ['intptr_t', 'uint32_t', 'uintptr_t', 'intptr_t']);

const SHOW = 5;
const MAXIMIZE = 3;
const WM_CLOSE = 0x10;
const NOSIZE_NOMOVE_NOZORDER_NOACTIVATE = 0x17;
const HIDEWINDOW_NOSENDCHANGING = 0x480;

function text(fn, hwnd) {
  const b = new Uint16Array(256);
  const n = fn(hwnd, b, 256);
  return String.fromCharCode(...b.subarray(0, Math.max(0, n)));
}

export function windowsOf(pids, { onlyVisible = false } = {}) {
  const set = new Set([].concat(pids).filter(Boolean));
  const found = [];
  if (!set.size) return found;
  EnumWindows((hwnd) => {
    const pid = new Uint32Array(1);
    GetWindowThreadProcessId(hwnd, pid);
    if (set.has(pid[0]) && (!onlyVisible || IsWindowVisible(hwnd))) found.push(hwnd);
    return true;
  }, 0);
  return found;
}

export function describe(hwnd) {
  const r = new Int32Array(4);
  GetWindowRect(hwnd, r);
  return { hwnd, title: text(GetWindowTextW, hwnd), cls: text(GetClassNameW, hwnd), visible: IsWindowVisible(hwnd), width: r[2] - r[0], height: r[3] - r[1] };
}

export const vanish = (hwnd) => SetWindowPos(hwnd, 0, 0, 0, 0, 0, NOSIZE_NOMOVE_NOZORDER_NOACTIVATE | HIDEWINDOW_NOSENDCHANGING);
export const show = (hwnd) => ShowWindowAsync(hwnd, SHOW);
export const maximize = (hwnd) => ShowWindowAsync(hwnd, MAXIMIZE);
export const close = (hwnd) => PostMessageW(hwnd, WM_CLOSE, 0, 0);
export const front = (hwnd) => SetForegroundWindow(hwnd);
export const lockForeground = (on) => LockSetForegroundWindow(on ? 1 : 2);
