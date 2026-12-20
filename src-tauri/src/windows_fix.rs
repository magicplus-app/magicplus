//! Correctif Windows pour WebView2 (`msedgewebview2` 159.x / Windows 11 26300).
//!
//! Sur certaines configurations (ex. Windows 11 build 26300 + pilotes GPU/Parsec),
//! la fenêtre enfant `Chrome_WidgetWin_1` créée par WebView2 reste marquée
//! `DWMWA_CLOAKED != 0` bien qu'elle soit visible (`WS_VISIBLE`). Conséquences :
//! 1. `WindowFromPoint` s'arrête sur `Chrome_WidgetWin_0` : les clics et la
//!    molette n'atteignent plus le rendu web.
//! 2. Chromium voit sa fenêtre enfant comme masquée par DWM et émet un
//!    `pointerleave` immédiat après chaque `pointerenter`, ce qui annule en
//!    permanence les états CSS `:hover` et `:active`.
//!
//! Ce module sous-classe `Chrome_WidgetWin_0` et, uniquement lorsque
//! `Chrome_WidgetWin_1` est masquée par DWM (`cloaked != 0`) :
//! - relaie les clics, mouvements et curseurs vers `Chrome_WidgetWin_1` ;
//! - relaie la molette (`WM_MOUSEWHEEL` / `WM_MOUSEHWHEEL`) vers le conteneur
//!   scrollable sous le curseur ;
//! - synchronise les attributs `data-mp-hover` / `data-mp-active` (et duplique
//!   les sélecteurs CSS `:hover` / `:active` en mémoire) pour restaurer un
//!   survol et un clic visuels fidèles à 60 Hz dans toute l'interface.

use std::ffi::c_void;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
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

#[repr(C)]
struct TrackMouseEventStruct {
    cb_size: u32,
    dw_flags: u32,
    hwnd_track: Hwnd,
    dw_hover_time: u32,
}

const SUBCLASS_ID: usize = 0x4D50_5732; // "MPW2"
const DWMWA_CLOAKED: u32 = 14;
const SMTO_ABORTIFHUNG: u32 = 0x0002;
const GW_CHILD: u32 = 5;
const GW_HWNDNEXT: u32 = 2;
const TME_LEAVE: u32 = 0x0000_0002;

const MK_SHIFT: usize = 0x0004;
const MK_CONTROL: usize = 0x0008;
const VK_MENU: i32 = 0x12;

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

/// Script JS injecté uniquement lorsque `Chrome_WidgetWin_1` est `DWMWA_CLOAKED`.
/// Duplique en mémoire les sélecteurs `:hover` / `:active` vers `[data-mp-hover]` /
/// `[data-mp-active]` pour conserver exactement la même cascade CSS, puis met à
/// jour ces attributs sur la chaîne d'ancêtres sous le curseur.
const HOVER_SHIM_JS: &str = r#"(()=>{
  if(window.__mpHoverInit)return;
  window.__mpHoverInit=true;
  let sheetCount=-1;
  const splitSel=(s)=>{
    const out=[];let cur='';let d=0;
    for(let i=0;i<s.length;i++){
      const c=s[i];
      if(c==='('||c==='[')d++;
      else if(c===')'||c===']')d=Math.max(0,d-1);
      if(c===','&&d===0){out.push(cur.trim());cur='';}
      else cur+=c;
    }
    if(cur.trim())out.push(cur.trim());
    return out;
  };
  const patchList=(rules)=>{
    for(let i=0;i<rules.length;i++){
      const r=rules[i];
      if(r.cssRules){try{patchList(r.cssRules);}catch{}}
      const st=r.selectorText;
      if(!st||(!st.includes(':hover')&&!st.includes(':active')))continue;
      if(st.includes('data-mp-hover')||st.includes('data-mp-active'))continue;
      const parts=splitSel(st);
      const next=[];
      let changed=false;
      for(const p of parts){
        next.push(p);
        if(p.includes(':hover')&&!p.includes(':not(:hover)')){
          next.push(p.replace(/:hover/g,'[data-mp-hover]'));
          changed=true;
        }
        if(p.includes(':active')&&!p.includes(':not(:active)')){
          next.push(p.replace(/:active/g,'[data-mp-active]'));
          changed=true;
        }
        if(p.includes(':hover')&&p.includes(':active')){
          next.push(p.replace(/:hover/g,'[data-mp-hover]').replace(/:active/g,'[data-mp-active]'));
          changed=true;
        }
      }
      if(changed){try{r.selectorText=next.join(', ');}catch{}}
    }
  };
  const ensurePatched=()=>{
    const n=document.styleSheets.length;
    if(n===sheetCount)return;
    sheetCount=n;
    for(let i=0;i<n;i++){
      try{patchList(document.styleSheets[i].cssRules);}catch{}
    }
  };
  let prevHover=[];
  let prevActive=[];
  let lastX=-1,lastY=-1;
  const applyChain=(attr,prev,target)=>{
    const next=[];
    let cur=target;
    while(cur&&cur.nodeType===1){next.push(cur);cur=cur.parentElement;}
    const nextSet=new Set(next);
    for(const el of prev){if(!nextSet.has(el))el.removeAttribute(attr);}
    for(const el of next){if(!el.hasAttribute(attr))el.setAttribute(attr,'');}
    return next;
  };
  window.__mpSetHover=(px,py)=>{
    ensurePatched();
    lastX=px;lastY=py;
    if(px<0||py<0){
      for(const el of prevHover)el.removeAttribute('data-mp-hover');
      prevHover=[];
      for(const el of prevActive)el.removeAttribute('data-mp-active');
      prevActive=[];
      return;
    }
    const d=window.devicePixelRatio||1;
    const el=document.elementFromPoint(px/d,py/d);
    prevHover=applyChain('data-mp-hover',prevHover,el);
  };
  window.__mpSetActive=(down,px,py)=>{
    ensurePatched();
    if(!down){
      for(const el of prevActive)el.removeAttribute('data-mp-active');
      prevActive=[];
      return;
    }
    const x=px>=0?px:lastX;
    const y=py>=0?py:lastY;
    if(x<0||y<0)return;
    const d=window.devicePixelRatio||1;
    const el=document.elementFromPoint(x/d,y/d);
    prevActive=applyChain('data-mp-active',prevActive,el);
  };
  ensurePatched();
})();"#;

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
    fn TrackMouseEvent(tme: *mut TrackMouseEventStruct) -> Bool;
    fn GetKeyState(n_virt_key: i32) -> i16;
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
static SHIM_SENT: AtomicBool = AtomicBool::new(false);
static TRACKING_LEAVE: AtomicBool = AtomicBool::new(false);
static APP_HANDLE: OnceLock<tauri::AppHandle> = OnceLock::new();
static LAST_HOVER_EVAL: OnceLock<Mutex<Option<Instant>>> = OnceLock::new();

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

fn unpack_client_xy(lp: Lparam) -> (i32, i32) {
    let x = (lp as usize & 0xFFFF) as u16 as i16 as i32;
    let y = ((lp as usize >> 16) & 0xFFFF) as u16 as i16 as i32;
    (x, y)
}

fn ensure_shim(window: &tauri::WebviewWindow) {
    if !SHIM_SENT.swap(true, Ordering::SeqCst) {
        let _ = window.eval(HOVER_SHIM_JS);
    }
}

fn eval_hover_at(x: i32, y: i32, force: bool) {
    if !force {
        let cell = LAST_HOVER_EVAL.get_or_init(|| Mutex::new(None));
        if let Ok(mut guard) = cell.lock() {
            let now = Instant::now();
            if let Some(prev) = *guard {
                if now.duration_since(prev) < Duration::from_millis(16) {
                    return;
                }
            }
            *guard = Some(now);
        }
    }
    if let Some(window) = APP_HANDLE.get().and_then(|h| h.get_webview_window("main")) {
        ensure_shim(&window);
        let script = format!("window.__mpSetHover&&window.__mpSetHover({x},{y});");
        let _ = window.eval(&script);
    }
}

fn eval_active(down: bool, x: i32, y: i32) {
    if let Some(window) = APP_HANDLE.get().and_then(|h| h.get_webview_window("main")) {
        ensure_shim(&window);
        let script = format!(
            "window.__mpSetActive&&window.__mpSetActive({},{x},{y});",
            if down { "true" } else { "false" }
        );
        let _ = window.eval(&script);
    }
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
        TRACKING_LEAVE.store(false, Ordering::SeqCst);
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
                        let fw_keys = wp & 0xFFFF;
                        let ctrl = (fw_keys & MK_CONTROL) != 0;
                        let shift = (fw_keys & MK_SHIFT) != 0;
                        let alt = GetKeyState(VK_MENU) < 0;
                        let px = (raw_delta / 120.0) * 100.0;
                        let (sx, sy) = unpack_client_xy(lp);
                        let mut pt = Point { x: sx, y: sy };
                        ScreenToClient(hwnd, &mut pt);
                        let (dx, dy) = if msg == WM_MOUSEHWHEEL {
                            (px, 0.0)
                        } else {
                            (0.0, -px)
                        };
                        if let Some(window) =
                            APP_HANDLE.get().and_then(|h| h.get_webview_window("main"))
                        {
                            let script = format!(
                                "(()=>{{const d=window.devicePixelRatio||1;const cx={x}/d,cy={y}/d;const target=document.elementFromPoint(cx,cy)||document.documentElement;const ev=new WheelEvent('wheel',{{bubbles:true,cancelable:true,composed:true,clientX:cx,clientY:cy,deltaX:{dx},deltaY:{dy},deltaMode:0,ctrlKey:{ctrl},shiftKey:{shift},altKey:{alt},metaKey:false}});const allowed=target.dispatchEvent(ev);if(!allowed||{ctrl})return;const sdx=({shift}&&{dx}===0)?{dy}:{dx};const sdy=({shift}&&{dx}===0)?0:{dy};let el=target;while(el){{if(el.nodeType===1){{const s=getComputedStyle(el);const sy=sdy!==0&&(s.overflowY==='auto'||s.overflowY==='scroll'||s.overflowY==='overlay')&&el.scrollHeight>el.clientHeight;const sx=sdx!==0&&(s.overflowX==='auto'||s.overflowX==='scroll'||s.overflowX==='overlay')&&el.scrollWidth>el.clientWidth;if(sy||sx){{el.scrollBy(sdx,sdy);return;}}}}el=el.parentElement;}}window.scrollBy(sdx,sdy);}})();",
                                x = pt.x,
                                y = pt.y,
                                dx = dx,
                                dy = dy,
                                ctrl = ctrl,
                                shift = shift,
                                alt = alt,
                            );
                            let _ = window.eval(&script);
                            return 0;
                        }
                    }

                    if msg == WM_MOUSEMOVE {
                        if !TRACKING_LEAVE.swap(true, Ordering::Relaxed) {
                            let mut tme = TrackMouseEventStruct {
                                cb_size: std::mem::size_of::<TrackMouseEventStruct>() as u32,
                                dw_flags: TME_LEAVE,
                                hwnd_track: hwnd,
                                dw_hover_time: 0,
                            };
                            let _ = TrackMouseEvent(&mut tme);
                        }
                        let (x, y) = unpack_client_xy(lp);
                        eval_hover_at(x, y, false);
                    } else if msg == WM_MOUSELEAVE {
                        TRACKING_LEAVE.store(false, Ordering::Relaxed);
                        eval_hover_at(-1, -1, true);
                    } else if msg == WM_LBUTTONDOWN {
                        let (x, y) = unpack_client_xy(lp);
                        eval_hover_at(x, y, true);
                        eval_active(true, x, y);
                    } else if msg == WM_LBUTTONUP {
                        let (x, y) = unpack_client_xy(lp);
                        eval_active(false, x, y);
                        eval_hover_at(x, y, true);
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
