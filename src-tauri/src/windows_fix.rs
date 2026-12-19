//! Correctif Windows pour WebView2 (`msedgewebview2` 159.x / Windows 11 26300).
//!
//! Sur certaines configurations (ex. Windows 11 build 26300 + pilotes GPU/Parsec),
//! la fenêtre enfant `Chrome_WidgetWin_1` créée par WebView2 reste marquée
//! `DWMWA_CLOAKED != 0` bien qu'elle soit visible (`WS_VISIBLE`). Résultat :
//! `WindowFromPoint` / `ChildWindowFromPointEx(CWP_SKIPINVISIBLE)` s'arrête sur
//! `Chrome_WidgetWin_0` (qui appartient à notre processus) et les clics souris
//! n'atteignent jamais le rendu web.
//!
//! Ce module sous-classe `Chrome_WidgetWin_0` sur le thread UI et, uniquement
//! lorsque `Chrome_WidgetWin_1` est effectivement masquée par DWM (`cloaked != 0`),
//! relaie les événements souris vers `Chrome_WidgetWin_1`. Sur les machines où
//! `Chrome_WidgetWin_1` n'est pas masquée, aucun message n'est détourné.

use std::ffi::c_void;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::OnceLock;
use std::time::Duration;
use tauri::Manager;

type Hwnd = isize;
type Wparam = usize;
type Lparam = isize;
type Lresult = isize;
type Bool = i32;
type SubclassProc =
    unsafe extern "system" fn(Hwnd, u32, Wparam, Lparam, usize, usize) -> Lresult;

#[repr(C)]
struct Point {
    x: i32,
    y: i32,
}

const SUBCLASS_ID: usize = 0x4D50_5732; // "MPW2"
const DWMWA_CLOAKED: u32 = 14;
const SMTO_ABORTIFHUNG: u32 = 0x0002;
const GW_CHILD: u32 = 5;
const GW_HWNDNEXT: u32 = 2;

const WM_NCDESTROY: u32 = 0x0082;
const WM_SETCURSOR: u32 = 0x0020;
const WM_MOUSEMOVE: u32 = 0x0200;
const WM_LBUTTONDOWN: u32 = 0x0201;
const WM_LBUTTONUP: u32 = 0x0202;
const WM_LBUTTONDBLCLK: u32 = 0x0203;
const WM_RBUTTONDOWN: u32 = 0x0204;
const WM_RBUTTONUP: u32 = 0x0205;
const WM_RBUTTONDBLCLK: u32 = 0x0206;
const WM_MBUTTONDOWN: u32 = 0x0207;
const WM_MBUTTONUP: u32 = 0x0208;
const WM_MBUTTONDBLCLK: u32 = 0x0209;
const WM_MOUSEWHEEL: u32 = 0x020A;
const WM_XBUTTONDOWN: u32 = 0x020B;
const WM_XBUTTONUP: u32 = 0x020C;
const WM_XBUTTONDBLCLK: u32 = 0x020D;
const WM_MOUSEHWHEEL: u32 = 0x020E;
const WM_MOUSELEAVE: u32 = 0x02A3;

#[link(name = "user32")]
extern "system" {
    fn GetWindow(hwnd: Hwnd, cmd: u32) -> Hwnd;
    fn GetClassNameW(hwnd: Hwnd, buf: *mut u16, max: i32) -> i32;
    fn PostMessageW(hwnd: Hwnd, msg: u32, wp: Wparam, lp: Lparam) -> Bool;
    fn SendMessageTimeoutW(
        hwnd: Hwnd,
        msg: u32,
        wp: Wparam,
        lp: Lparam,
        flags: u32,
        timeout: u32,
        result: *mut usize,
    ) -> Lresult;
    fn MapWindowPoints(from: Hwnd, to: Hwnd, pts: *mut Point, count: u32) -> i32;
    fn ScreenToClient(hwnd: Hwnd, pt: *mut Point) -> Bool;
    fn IsWindow(hwnd: Hwnd) -> Bool;
}

#[link(name = "comctl32")]
extern "system" {
    fn SetWindowSubclass(hwnd: Hwnd, proc: SubclassProc, id: usize, ref_data: usize) -> Bool;
    fn RemoveWindowSubclass(hwnd: Hwnd, proc: SubclassProc, id: usize) -> Bool;
    fn DefSubclassProc(hwnd: Hwnd, msg: u32, wp: Wparam, lp: Lparam) -> Lresult;
}

#[link(name = "dwmapi")]
extern "system" {
    fn DwmGetWindowAttribute(hwnd: Hwnd, attr: u32, out: *mut c_void, size: u32) -> i32;
}

static INSTALLED: AtomicBool = AtomicBool::new(false);
static APP_HANDLE: OnceLock<tauri::AppHandle> = OnceLock::new();

fn class_name(hwnd: Hwnd) -> String {
    let mut buf = [0_u16; 128];
    let len = unsafe { GetClassNameW(hwnd, buf.as_mut_ptr(), buf.len() as i32) };
    if len <= 0 {
        return String::new();
    }
    String::from_utf16_lossy(&buf[..len as usize])
}

fn find_child_by_class(parent: Hwnd, target: &str, max_depth: usize) -> Option<Hwnd> {
    if max_depth == 0 || parent == 0 {
        return None;
    }
    let mut child = unsafe { GetWindow(parent, GW_CHILD) };
    while child != 0 {
        if class_name(child) == target {
            return Some(child);
        }
        if let Some(found) = find_child_by_class(child, target, max_depth - 1) {
            return Some(found);
        }
        child = unsafe { GetWindow(child, GW_HWNDNEXT) };
    }
    None
}

fn is_cloaked(hwnd: Hwnd) -> bool {
    let mut cloaked: u32 = 0;
    let hr = unsafe {
        DwmGetWindowAttribute(
            hwnd,
            DWMWA_CLOAKED,
            (&mut cloaked as *mut u32).cast::<c_void>(),
            std::mem::size_of::<u32>() as u32,
        )
    };
    hr == 0 && cloaked != 0
}

fn map_client_lparam(from: Hwnd, to: Hwnd, lp: Lparam) -> Lparam {
    let x = (lp as usize & 0xFFFF) as u16 as i16 as i32;
    let y = ((lp as usize >> 16) & 0xFFFF) as u16 as i16 as i32;
    let mut pt = Point { x, y };
    unsafe {
        MapWindowPoints(from, to, &mut pt, 1);
    }
    ((pt.y as u16 as usize) << 16 | (pt.x as u16 as usize)) as Lparam
}

unsafe extern "system" fn subclass_proc(
    hwnd: Hwnd,
    msg: u32,
    wp: Wparam,
    lp: Lparam,
    id: usize,
    _ref_data: usize,
) -> Lresult {
    if msg == WM_NCDESTROY {
        RemoveWindowSubclass(hwnd, subclass_proc, id);
        INSTALLED.store(false, Ordering::SeqCst);
        return DefSubclassProc(hwnd, msg, wp, lp);
    }

    let is_client_mouse = matches!(
        msg,
        WM_MOUSEMOVE
            | WM_LBUTTONDOWN
            | WM_LBUTTONUP
            | WM_LBUTTONDBLCLK
            | WM_RBUTTONDOWN
            | WM_RBUTTONUP
            | WM_RBUTTONDBLCLK
            | WM_MBUTTONDOWN
            | WM_MBUTTONUP
            | WM_MBUTTONDBLCLK
            | WM_XBUTTONDOWN
            | WM_XBUTTONUP
            | WM_XBUTTONDBLCLK
    );
    let is_screen_mouse = matches!(msg, WM_MOUSEWHEEL | WM_MOUSEHWHEEL);

    if is_client_mouse || is_screen_mouse || msg == WM_MOUSELEAVE || msg == WM_SETCURSOR {
        if let Some(w1) = find_child_by_class(hwnd, "Chrome_WidgetWin_1", 2) {
            if IsWindow(w1) != 0 && is_cloaked(w1) {
                if msg == WM_SETCURSOR {
                    let mut result: usize = 0;
                    let ok = SendMessageTimeoutW(
                        w1,
                        WM_SETCURSOR,
                        w1 as Wparam,
                        lp,
                        SMTO_ABORTIFHUNG,
                        16,
                        &mut result,
                    );
                    if ok != 0 && result != 0 {
                        return 1;
                    }
                } else {
                    if is_screen_mouse {
                        let raw_delta = ((wp >> 16) & 0xFFFF) as u16 as i16 as f64;
                        let px = (raw_delta / 120.0) * 100.0;
                        let sx = (lp as usize & 0xFFFF) as u16 as i16 as i32;
                        let sy = ((lp as usize >> 16) & 0xFFFF) as u16 as i16 as i32;
                        let mut pt = Point { x: sx, y: sy };
                        ScreenToClient(hwnd, &mut pt);
                        let (dx, dy) = if msg == WM_MOUSEHWHEEL {
                            (px, 0.0)
                        } else {
                            (0.0, -px)
                        };
                        if let Some(window) = APP_HANDLE.get().and_then(|h| h.get_webview_window("main")) {
                            let script = format!(
                                "(()=>{{const d=window.devicePixelRatio||1;let el=document.elementFromPoint({x}/d,{y}/d);while(el){{const s=getComputedStyle(el);const sy={dy}!==0&&(s.overflowY==='auto'||s.overflowY==='scroll'||s.overflowY==='overlay')&&el.scrollHeight>el.clientHeight;const sx={dx}!==0&&(s.overflowX==='auto'||s.overflowX==='scroll'||s.overflowX==='overlay')&&el.scrollWidth>el.clientWidth;if(sy||sx){{el.scrollBy({dx},{dy});return;}}el=el.parentElement;}}window.scrollBy({dx},{dy});}})();",
                                x = pt.x,
                                y = pt.y,
                                dx = dx,
                                dy = dy
                            );
                            let _ = window.eval(&script);
                            return 0;
                        }
                    }
                    let mapped_lp = if is_client_mouse {
                        map_client_lparam(hwnd, w1, lp)
                    } else {
                        lp
                    };
                    PostMessageW(w1, msg, wp, mapped_lp);
                    return 0;
                }
            }
        }
    }

    DefSubclassProc(hwnd, msg, wp, lp)
}

pub fn install(app_handle: tauri::AppHandle) {
    let _ = APP_HANDLE.set(app_handle.clone());
    std::thread::spawn(move || {
        for _ in 0..80 {
            if INSTALLED.load(Ordering::SeqCst) {
                break;
            }
            let handle = app_handle.clone();
            let _ = app_handle.run_on_main_thread(move || {
                if INSTALLED.load(Ordering::SeqCst) {
                    return;
                }
                let Some(window) = handle.get_webview_window("main") else {
                    return;
                };
                let Ok(raw) = window.hwnd() else {
                    return;
                };
                let top = raw.0 as Hwnd;
                let Some(w0) = find_child_by_class(top, "Chrome_WidgetWin_0", 4) else {
                    return;
                };
                if find_child_by_class(w0, "Chrome_WidgetWin_1", 2).is_none() {
                    return;
                }
                let ok = unsafe { SetWindowSubclass(w0, subclass_proc, SUBCLASS_ID, 0) };
                if ok != 0 {
                    INSTALLED.store(true, Ordering::SeqCst);
                }
            });
            std::thread::sleep(Duration::from_millis(150));
        }
    });
}
