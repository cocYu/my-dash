// Windows 界面自动识别助手：常驻 PowerShell 子进程（oleacc/MSAA），行协议一问一答。
// 区域截图遮罩页用它做 PixPin 式自动选区——返回光标下「窗口 / 界面元素」的矩形链（由内向外），
// 滚轮上下即沿链取上层/下层元素；另提供光标微移（WASD）与模拟滚轮（长截图自动滚动）。
// 遮罩窗自身挡在光标上，所以不走 FromPoint：按 Z 序枚举顶层窗口并排除本应用的窗口
// （遮罩与贴图窗都设了内容保护、不会进截屏，高亮范围才和冻屏画面一致），
// 再在目标窗口内做 MSAA 深度命中（Chromium 一步直达最深层，实测 2–70ms/次）。
// 坐标：助手进程设为 Per-Monitor V2，进出均为物理像素；与 DIP 的换算在调用方（capture.ts）完成。
// 非 Windows、启动失败或被 MYDASH_UI_DETECT=0 关闭时功能静默不可用，遮罩页退回手动框选。
import { app } from 'electron'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'

export interface DetectRect {
  x: number
  y: number
  w: number
  h: number
}

export interface DetectResult {
  /** 由内向外：最深层元素在前，顶层窗口在后 */
  chain: DetectRect[]
  window: DetectRect
}

const READY_TIMEOUT_MS = 8000
const COMMAND_TIMEOUT_MS = 2500
const RETRY_BACKOFF_MS = 30_000
const IDLE_EXIT_MS = 5 * 60 * 1000

// C# 5（PowerShell 5.1 自带编译器）语法；命令行协议：q x y pid / m dx dy / w delta horizontal
const SCRIPT = String.raw`$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName Accessibility
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
using Accessibility;

public static class Hit {
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [StructLayout(LayoutKind.Sequential)] struct RECT { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential)] struct POINT { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int X, Y, Data, Flags, Time; public IntPtr Extra; }
  [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint Type; public MOUSEINPUT Mi; }
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")] static extern IntPtr GetWindowLongPtr(IntPtr h, int i);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out RECT r, int s);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out int v, int s);
  [DllImport("oleacc.dll")] static extern int AccessibleObjectFromWindow(IntPtr hwnd, uint id, ref Guid iid, [MarshalAs(UnmanagedType.IUnknown)] out object ppv);
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr v);
  [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint n, INPUT[] inputs, int size);

  static int[] ToRect(RECT r) { return new int[] { r.L, r.T, r.R - r.L, r.B - r.T }; }
  static bool Same(int[] a, int[] b) { return a[0] == b[0] && a[1] == b[1] && a[2] == b[2] && a[3] == b[3]; }

  static int[] AccRect(IAccessible a, object child) {
    try { int l, t, w, h; a.accLocation(out l, out t, out w, out h, child); return new int[] { l, t, w, h }; }
    catch { return null; }
  }

  // Z 序最上、盖住该点的顶层窗口：跳过不可见、最小化、被 DWM 隐藏（cloaked）、点击穿透的窗口和 excludePid 的窗口
  public static IntPtr WindowAt(int x, int y, uint excludePid) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h) || IsIconic(h)) return true;
      uint pid; GetWindowThreadProcessId(h, out pid); if (excludePid != 0 && pid == excludePid) return true;
      int cloaked; if (DwmGetWindowAttribute(h, 14, out cloaked, 4) == 0 && cloaked != 0) return true;
      long ex = (long)GetWindowLongPtr(h, -20);
      if ((ex & 0x20) != 0 && (ex & 0x80000) != 0) return true;
      RECT r; if (!GetWindowRect(h, out r)) return true;
      if (r.R - r.L <= 0 || r.B - r.T <= 0 || x < r.L || y < r.T || x >= r.R || y >= r.B) return true;
      found = h; return false;
    }, IntPtr.Zero);
    return found;
  }

  // 可见外框：不含最大化窗口四周那几像素的不可见调整边
  static int[] VisibleRect(IntPtr h) {
    RECT r;
    if (DwmGetWindowAttribute(h, 9, out r, Marshal.SizeOf(typeof(RECT))) != 0 && !GetWindowRect(h, out r)) return null;
    return ToRect(r);
  }

  static string Enc(int[] r) { return "[" + r[0] + "," + r[1] + "," + r[2] + "," + r[3] + "]"; }

  public static string Query(int x, int y, uint excludePid) {
    IntPtr hwnd = WindowAt(x, y, excludePid);
    if (hwnd == IntPtr.Zero) return "{\"ok\":false,\"reason\":\"nowindow\"}";
    int[] win = VisibleRect(hwnd);
    List<int[]> chain = new List<int[]>();
    try {
      Guid iid = new Guid("618736e0-3c3d-11cf-810c-00aa00389b71"); object o;
      if (AccessibleObjectFromWindow(hwnd, 0xFFFFFFFC, ref iid, out o) == 0 && o != null) {
        IAccessible cur = (IAccessible)o; object child = null; int flat = 0;
        // 深度命中：多数服务器返回直接子级，逐级下探；同矩形的子级最多再走 4 层（防自环）
        for (int i = 0; i < 80; i++) {
          child = cur.accHitTest(x, y);
          IAccessible next = child as IAccessible;
          if (next == null) break;
          int[] nr = AccRect(next, 0), cr = AccRect(cur, 0);
          cur = next;
          if (nr == null) break;
          if (cr != null && Same(nr, cr)) { if (++flat > 4) break; } else flat = 0;
        }
        if (child is int && (int)child != 0) { int[] r = AccRect(cur, child); if (r != null) chain.Add(r); }
        int[] last = chain.Count > 0 ? chain[chain.Count - 1] : null;
        // 自下而上收集祖先；顶层窗口（角色 9）自身带不可见调整边，改用末尾的可见外框；桌面（角色 10）不算
        for (IAccessible a = cur; a != null && chain.Count < 48; ) {
          object role = null; try { role = a.get_accRole(0); } catch { }
          bool top = role is int && (int)role == 9;
          int[] r = top ? null : AccRect(a, 0);
          if (r != null && r[2] > 0 && r[3] > 0 && (last == null || !Same(r, last))) { chain.Add(r); last = r; }
          if (top || (role is int && (int)role == 10)) break;
          IAccessible parent = null; try { parent = a.accParent as IAccessible; } catch { }
          if (parent == null) break;
          a = parent;
        }
      }
    } catch { }
    if (win == null) return "{\"ok\":false,\"reason\":\"norect\"}";
    if (chain.Count == 0 || !Same(win, chain[chain.Count - 1])) chain.Add(win);
    StringBuilder sb = new StringBuilder("{\"ok\":true,\"chain\":[");
    for (int i = 0; i < chain.Count; i++) { if (i > 0) sb.Append(','); sb.Append(Enc(chain[i])); }
    return sb.Append("],\"window\":").Append(Enc(chain[chain.Count - 1])).Append('}').ToString();
  }

  public static string Move(int dx, int dy) {
    POINT p; if (!GetCursorPos(out p)) return "{\"ok\":false}";
    SetCursorPos(p.X + dx, p.Y + dy);
    POINT q; GetCursorPos(out q);
    return "{\"ok\":true,\"x\":" + q.X + ",\"y\":" + q.Y + "}";
  }

  public static string Wheel(int delta, int horizontal) {
    INPUT[] inp = new INPUT[1];
    inp[0].Type = 0; inp[0].Mi.Flags = horizontal != 0 ? 0x1000 : 0x800; inp[0].Mi.Data = delta * 120;
    return "{\"ok\":" + (SendInput(1, inp, Marshal.SizeOf(typeof(INPUT))) == 1 ? "true" : "false") + "}";
  }
}
'@ -ReferencedAssemblies Accessibility
[void][Hit]::SetProcessDpiAwarenessContext([IntPtr](-4))
[Console]::WriteLine('{"ready":true}')
while ($null -ne ($line = [Console]::ReadLine())) {
  $out = '{"ok":false,"reason":"badcommand"}'
  try {
    $p = $line.Trim() -split ' '
    switch ($p[0]) {
      'q' { $out = [Hit]::Query([int]$p[1], [int]$p[2], [uint32]$p[3]) }
      'm' { $out = [Hit]::Move([int]$p[1], [int]$p[2]) }
      'w' { $out = [Hit]::Wheel([int]$p[1], [int]$p[2]) }
    }
  } catch { $out = '{"ok":false,"reason":"exception"}' }
  [Console]::WriteLine($out)
}
`

type Pending = { resolve: (line: string) => void; reject: (err: Error) => void; timer: NodeJS.Timeout }

class UiDetectHelper {
  private child: ChildProcessWithoutNullStreams | null = null
  private ready: Promise<void> | null = null
  private readySeen = false
  private onReady: (() => void) | null = null
  private pending: Pending[] = []
  private buffer = ''
  private failedUntil = 0
  private idleTimer: NodeJS.Timeout | null = null

  get supported(): boolean {
    return process.platform === 'win32' && process.env['MYDASH_UI_DETECT'] !== '0'
  }

  /** 预热：启动助手并等到就绪（重复调用幂等）。失败抛错，随后 30s 内不再重试 */
  warmup(): Promise<void> {
    if (!this.supported) return Promise.reject(new Error('ui-detect unsupported'))
    if (this.ready) return this.ready
    if (Date.now() < this.failedUntil) return Promise.reject(new Error('ui-detect backing off'))
    this.ready = this.launch().catch((err: Error) => {
      this.ready = null
      this.failedUntil = Date.now() + RETRY_BACKOFF_MS
      throw err
    })
    return this.ready
  }

  private launch(): Promise<void> {
    return new Promise((resolve, reject) => {
      const scriptPath = writeScript()
      const child = spawn(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath],
        { windowsHide: true, stdio: 'pipe' }
      )
      this.child = child
      this.readySeen = false
      let settled = false
      const timer = setTimeout(() => {
        reject(new Error('ui-detect helper not ready'))
        this.kill()
      }, READY_TIMEOUT_MS)
      this.onReady = () => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve()
      }
      child.on('error', (err) => {
        if (!settled) { settled = true; clearTimeout(timer); reject(err) }
      })
      child.on('exit', () => {
        if (this.child !== child) return
        this.child = null
        this.ready = null
        this.readySeen = false
        if (!settled) { settled = true; clearTimeout(timer); reject(new Error('ui-detect helper exited')) }
        for (const p of this.pending.splice(0)) {
          clearTimeout(p.timer)
          p.reject(new Error('ui-detect helper exited'))
        }
      })
      child.stdout.on('data', (chunk: Buffer) => this.onData(chunk))
      child.stderr.on('data', (chunk: Buffer) => console.error('[ui-detect]', String(chunk).trim()))
    })
  }

  private onData(chunk: Buffer): void {
    this.buffer += chunk.toString('utf8')
    let nl: number
    while ((nl = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, nl).trim()
      this.buffer = this.buffer.slice(nl + 1)
      if (!line) continue
      if (!this.readySeen) {
        if (line.includes('"ready"')) { this.readySeen = true; this.onReady?.() }
        continue
      }
      const head = this.pending.shift()
      if (!head) continue
      clearTimeout(head.timer)
      head.resolve(line)
    }
  }

  private send(cmd: string): Promise<string> {
    const child = this.child
    if (!child || !this.readySeen) return Promise.reject(new Error('ui-detect helper unavailable'))
    return new Promise((resolve, reject) => {
      // 应答超时：助手多半已卡死，结束进程让下次预热重建
      const timer = setTimeout(() => {
        reject(new Error('ui-detect helper timeout'))
        this.kill()
      }, COMMAND_TIMEOUT_MS)
      this.pending.push({ resolve, reject, timer })
      child.stdin.write(`${cmd}\n`)
      if (this.idleTimer) clearTimeout(this.idleTimer)
      this.idleTimer = setTimeout(() => this.kill(), IDLE_EXIT_MS)
      this.idleTimer.unref()
    })
  }

  kill(): void {
    if (this.idleTimer) { clearTimeout(this.idleTimer); this.idleTimer = null }
    this.child?.kill()
  }

  /** 光标下的窗口/界面元素矩形链（物理像素）；不可用返回 null */
  async query(x: number, y: number, excludePid: number): Promise<DetectResult | null> {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null
    try { await this.warmup() } catch { return null }
    try {
      const res = JSON.parse(await this.send(`q ${Math.round(x)} ${Math.round(y)} ${Math.round(excludePid)}`)) as DetectResult & { ok?: boolean }
      const rect = (r: unknown): r is DetectRect =>
        !!r && typeof r === 'object' && ['x', 'y', 'w', 'h'].every((k) => Number.isFinite((r as Record<string, unknown>)[k]))
      if (!res?.ok || !rect(res.window) || !Array.isArray(res.chain) || !res.chain.every(rect)) return null
      return res
    } catch {
      return null
    }
  }

  /** 光标相对微移（物理像素） */
  async moveCursor(dx: number, dy: number): Promise<boolean> {
    try { await this.warmup() } catch { return false }
    try {
      return JSON.parse(await this.send(`m ${Math.round(dx)} ${Math.round(dy)}`))?.ok === true
    } catch {
      return false
    }
  }

  /** 向光标下的窗口发送滚轮事件（delta 为格数，负数向下/向左） */
  async wheel(delta: number, horizontal = false): Promise<boolean> {
    try { await this.warmup() } catch { return false }
    try {
      return JSON.parse(await this.send(`w ${Math.round(delta)} ${horizontal ? 1 : 0}`))?.ok === true
    } catch {
      return false
    }
  }
}

/** 脚本落盘到 userData/tools（内容变更即重写），-File 方式启动避免命令行长度与转义问题。
 *  必须带 UTF-8 BOM：PowerShell 5.1 把无 BOM 的脚本按 ANSI 读，中文注释会破坏内嵌的 C# 源码 */
function writeScript(): string {
  const file = path.join(app.getPath('userData'), 'tools', 'ui-detect.ps1')
  try {
    const current = fs.readFileSync(file, 'utf8')
    if (current.replace(/^\ufeff/, '') !== SCRIPT) fs.writeFileSync(file, `\ufeff${SCRIPT}`, 'utf8')
  } catch {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, `\ufeff${SCRIPT}`, 'utf8')
  }
  return file
}

export const uiDetect = new UiDetectHelper()
