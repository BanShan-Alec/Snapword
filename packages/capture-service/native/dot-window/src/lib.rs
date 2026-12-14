use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};
use uia_probe::{PointData, RectData, SelectionData};

#[derive(Debug, Clone)]
pub enum DotEvent {
    Shown { seq: u32 },
    Clicked(SelectionData),
    Hidden { seq: u32, reason: String },
    ForegroundChanged {
        process_name: String,
        process_id: i32,
        window_title: String,
        is_fullscreen: bool,
    },
}

pub type DotEventCallback = Box<dyn Fn(DotEvent) + Send + Sync + 'static>;

pub struct DotWindowManager {
    is_running: Arc<AtomicBool>,
    dot_visible: Arc<AtomicBool>,
    last_click_time: Arc<Mutex<Instant>>,
    current_selection: Arc<Mutex<Option<SelectionData>>>,
    event_callback: Arc<Mutex<Option<DotEventCallback>>>,
    hwnd_holder: Arc<AtomicU64>,
    is_dark: Arc<AtomicBool>,
    show_logo: Arc<AtomicBool>,
    inverted: Arc<AtomicBool>,
}

static DOT_MGR: Mutex<Option<Arc<DotWindowManager>>> = Mutex::new(None);

pub fn get_dot_manager() -> Arc<DotWindowManager> {
    let mut guard = DOT_MGR.lock().unwrap();
    if let Some(ref mgr) = *guard {
        return mgr.clone();
    }
    let mgr = Arc::new(DotWindowManager::new());
    *guard = Some(mgr.clone());
    mgr
}

impl DotWindowManager {
    pub fn new() -> Self {
        Self {
            is_running: Arc::new(AtomicBool::new(false)),
            dot_visible: Arc::new(AtomicBool::new(false)),
            last_click_time: Arc::new(Mutex::new(Instant::now() - Duration::from_secs(10))),
            current_selection: Arc::new(Mutex::new(None)),
            event_callback: Arc::new(Mutex::new(None)),
            hwnd_holder: Arc::new(AtomicU64::new(0)),
            is_dark: Arc::new(AtomicBool::new(false)),
            show_logo: Arc::new(AtomicBool::new(false)),
            inverted: Arc::new(AtomicBool::new(false)),
        }
    }

    pub fn set_theme(&self, is_dark: bool) {
        self.is_dark.store(is_dark, Ordering::SeqCst);
        #[cfg(windows)]
        {
            let hwnd_raw = self.hwnd_holder.load(Ordering::SeqCst);
            if hwnd_raw > 0 {
                unsafe {
                    let _ = windows::Win32::UI::WindowsAndMessaging::PostMessageW(
                        Some(windows::Win32::Foundation::HWND(hwnd_raw as *mut _)),
                        imp::WM_DOT_THEME_CHANGED,
                        windows::Win32::Foundation::WPARAM(if is_dark { 1 } else { 0 }),
                        windows::Win32::Foundation::LPARAM(0),
                    );
                }
            }
        }
    }

    pub fn set_appearance(&self, show_logo: bool, inverted: bool) {
        self.show_logo.store(show_logo, Ordering::SeqCst);
        self.inverted.store(inverted, Ordering::SeqCst);
        #[cfg(windows)]
        {
            let hwnd_raw = self.hwnd_holder.load(Ordering::SeqCst);
            if hwnd_raw > 0 {
                unsafe {
                    let _ = windows::Win32::UI::WindowsAndMessaging::PostMessageW(
                        Some(windows::Win32::Foundation::HWND(hwnd_raw as *mut _)),
                        imp::WM_DOT_APPEARANCE_CHANGED,
                        windows::Win32::Foundation::WPARAM(0),
                        windows::Win32::Foundation::LPARAM(0),
                    );
                }
            }
        }
    }

    pub fn set_callback(&self, cb: DotEventCallback) {
        let mut guard = self.event_callback.lock().unwrap();
        *guard = Some(cb);
    }

    pub fn is_visible(&self) -> bool {
        self.dot_visible.load(Ordering::Relaxed)
    }

    pub fn start(&self) -> Result<(), String> {
        if self.is_running.swap(true, Ordering::SeqCst) {
            return Ok(()); // Already running
        }

        #[cfg(windows)]
        {
            let is_running = self.is_running.clone();
            let dot_visible = self.dot_visible.clone();
            let last_click = self.last_click_time.clone();
            let current_sel = self.current_selection.clone();
            let cb_holder = self.event_callback.clone();
            let hwnd_holder = self.hwnd_holder.clone();
            let is_dark = self.is_dark.clone();
            let show_logo = self.show_logo.clone();
            let inverted = self.inverted.clone();

            thread::Builder::new()
                .name("host-dot-win32".to_string())
                .spawn(move || {
                    imp::run_dot_window_loop(
                        is_running,
                        dot_visible,
                        last_click,
                        current_sel,
                        cb_holder,
                        hwnd_holder,
                        is_dark,
                        show_logo,
                        inverted,
                    );
                })
                .map_err(|e| format!("Failed to spawn dot thread: {:?}", e))?;
        }

        Ok(())
    }

    pub fn stop(&self) {
        self.is_running.store(false, Ordering::SeqCst);
        self.hide("shutdown");
        #[cfg(windows)]
        {
            let hwnd_raw = self.hwnd_holder.load(Ordering::SeqCst);
            if hwnd_raw > 0 {
                unsafe {
                    let _ = windows::Win32::UI::WindowsAndMessaging::PostMessageW(
                        Some(windows::Win32::Foundation::HWND(hwnd_raw as *mut _)),
                        windows::Win32::UI::WindowsAndMessaging::WM_CLOSE,
                        windows::Win32::Foundation::WPARAM(0),
                        windows::Win32::Foundation::LPARAM(0),
                    );
                }
            }
        }
    }

    pub fn hide(&self, reason: &str) {
        if self.dot_visible.swap(false, Ordering::SeqCst) {
            #[cfg(windows)]
            {
                let hwnd_raw = self.hwnd_holder.load(Ordering::SeqCst);
                if hwnd_raw > 0 {
                    unsafe {
                        let _ = windows::Win32::UI::WindowsAndMessaging::ShowWindow(
                            windows::Win32::Foundation::HWND(hwnd_raw as *mut _),
                            windows::Win32::UI::WindowsAndMessaging::SW_HIDE,
                        );
                    }
                }
            }

            let seq = self
                .current_selection
                .lock()
                .unwrap()
                .as_ref()
                .map(|s| s.seq)
                .unwrap_or(0);

            let guard = self.event_callback.lock().unwrap();
            if let Some(ref cb) = *guard {
                cb(DotEvent::Hidden {
                    seq,
                    reason: reason.to_string(),
                });
            }
        }
    }
}

pub fn calculate_dot_position(
    selection_rect: &RectData,
    pointer: &PointData,
    screen_width: f64,
    screen_height: f64,
) -> (f64, f64) {
    let dot_w = 48.0;
    let dot_h = 48.0;
    let offset = 8.0;

    // RD-01 Flip Order:
    // 1. Selection bottom-right
    let x1 = selection_rect.x + selection_rect.width + offset;
    let y1 = selection_rect.y + selection_rect.height + offset;
    if x1 + dot_w <= screen_width && y1 + dot_h <= screen_height && x1 >= 0.0 && y1 >= 0.0 {
        return (x1, y1);
    }

    // 2. Selection top-left
    let x2 = selection_rect.x - dot_w - offset;
    let y2 = selection_rect.y - dot_h - offset;
    if x2 >= 0.0 && y2 >= 0.0 && x2 + dot_w <= screen_width && y2 + dot_h <= screen_height {
        return (x2, y2);
    }

    // 3. Selection right-center
    let x3 = selection_rect.x + selection_rect.width + offset;
    let y3 = selection_rect.y + (selection_rect.height - dot_h) / 2.0;
    if x3 + dot_w <= screen_width && y3 >= 0.0 && y3 + dot_h <= screen_height {
        return (x3, y3);
    }

    // 4. Mouse pointer bottom-right
    let x4 = pointer.x + offset;
    let y4 = pointer.y + offset;
    if x4 + dot_w <= screen_width && y4 + dot_h <= screen_height && x4 >= 0.0 && y4 >= 0.0 {
        return (x4, y4);
    }

    // 5. Screen center fallback
    (
        (screen_width - dot_w) / 2.0,
        (screen_height - dot_h) / 2.0,
    )
}

pub const DOT_CANVAS_SIZE: usize = 48;
const DOT_FILL_RADIUS: f64 = 9.0;
const DOT_RING_RADIUS: f64 = 10.0;

/// 划词圆点无障碍可读名称（供屏幕阅读器与 UIA 读取；圆点永不进入键盘 Tab 序列）
pub const DOT_ACCESSIBLE_NAME: &str = "翻译选中文本";

/// 燕子编辑部 · 纸感版 v3 圆点三态色板（与 DESIGN.md §3.4 / design-tokens.ts 同源）
pub const DOT_INVERTED_FILL_RGB: (u32, u32, u32) = (0x1F, 0x1E, 0x1C); // 暖炭黑 #1F1E1C
pub const DOT_SOLID_FILL_RGB: (u32, u32, u32) = (0x7D, 0x55, 0x3B); // 品牌栗棕 #7D553B
pub const DOT_STANDARD_FILL_RGB: (u32, u32, u32) = (0xF3, 0xE0, 0xBE); // 标准暖米 #F3E0BE

const DOT_INVERTED_RING_RGB: (u32, u32, u32) = (109, 109, 107); // rgba(255,255,255,0.35) over #1F1E1C
const DOT_INVERTED_LOGO_RGB: (u32, u32, u32) = (0xFC, 0xFC, 0xFA); // #FCFCFA
const DOT_STANDARD_RING_RGB: (u32, u32, u32) = (210, 185, 153); // rgba(125,85,59,0.28) over #F3E0BE
const DOT_SOLID_RING_RGB: (u32, u32, u32) = (0xFF, 0xFF, 0xFF); // #FFFFFF

/// 圆点绘制纯函数：返回 48×48 画布的 32bit 像素（0xAARRGGBB，直通 alpha，与 DIB 约定一致）。
/// - _is_dark: 兼容旧签名的保留参数（v3 为浅色单主题，统一使用纸感版暖色板）
/// - show_logo: 居中叠放极简燕子微标
/// - inverted: 反色模式（暖炭黑 #1F1E1C 填充 + 高对比浅色描边与微标）
/// 纯函数无 Windows 依赖，供跨平台单元测试断言尺寸、居中与样式开关对输出的影响。
pub fn render_dot_pixels(
    _is_dark: bool,
    show_logo: bool,
    inverted: bool,
    scale: f64,
    alpha_mul: f64,
) -> Vec<u32> {
    let size = DOT_CANVAS_SIZE;
    let center = size as f64 / 2.0;
    const SAMPLES: i32 = 4;
    let fill_radius = (DOT_FILL_RADIUS * scale).max(0.0);
    let ring_radius = (DOT_RING_RADIUS * scale).max(0.0);

    // 三态对齐 DESIGN.md §3.4：
    // 1. 反色态（inverted=true）：暖炭黑 #1F1E1C + rgba(255,255,255,0.35) 描边 + #FCFCFA 微标
    // 2. 标准暖米态（inverted=false, show_logo=true）：暖米 #F3E0BE + rgba(125,85,59,0.28) 描边 + 栗棕 #7D553B 微标
    // 3. 纯色态（inverted=false, show_logo=false）：品牌栗棕 #7D553B + 白色描边
    let (fill_r, fill_g, fill_b) = if inverted {
        DOT_INVERTED_FILL_RGB
    } else if show_logo {
        DOT_STANDARD_FILL_RGB
    } else {
        DOT_SOLID_FILL_RGB
    };
    let (ring_r, ring_g, ring_b) = if inverted {
        DOT_INVERTED_RING_RGB
    } else if show_logo {
        DOT_STANDARD_RING_RGB
    } else {
        DOT_SOLID_RING_RGB
    };
    let (logo_r, logo_g, logo_b) = if inverted {
        DOT_INVERTED_LOGO_RGB
    } else if show_logo {
        DOT_SOLID_FILL_RGB
    } else {
        DOT_SOLID_RING_RGB
    };

    let mut pixels = vec![0u32; size * size];
    for y in 0..size {
        for x in 0..size {
            let mut alpha_sum = 0u32;
            let mut r_sum = 0u32;
            let mut g_sum = 0u32;
            let mut b_sum = 0u32;
            for sy in 0..SAMPLES {
                for sx in 0..SAMPLES {
                    let px = x as f64 + (sx as f64 + 0.5) / SAMPLES as f64;
                    let py = y as f64 + (sy as f64 + 0.5) / SAMPLES as f64;
                    let distance = ((px - center).powi(2) + (py - center).powi(2)).sqrt();
                    if distance <= fill_radius {
                        if show_logo && point_in_logo(px, py, center) {
                            alpha_sum += 255;
                            r_sum += logo_r;
                            g_sum += logo_g;
                            b_sum += logo_b;
                        } else {
                            alpha_sum += 255;
                            r_sum += fill_r;
                            g_sum += fill_g;
                            b_sum += fill_b;
                        }
                    } else if distance <= ring_radius {
                        alpha_sum += 255;
                        r_sum += ring_r;
                        g_sum += ring_g;
                        b_sum += ring_b;
                    }
                }
            }
            let samples = (SAMPLES * SAMPLES) as u32;
            let coverage = alpha_sum / samples;
            let alpha = (((coverage as f64) * alpha_mul.clamp(0.0, 1.0)).round() as u32).min(255);
            let r = r_sum / samples;
            let g = g_sum / samples;
            let b = b_sum / samples;
            pixels[y * size + x] = (alpha << 24) | (r << 16) | (g << 8) | b;
        }
    }
    pixels
}

/// 极简燕子微标：居中下行三角，半径约 3.4px
fn point_in_logo(px: f64, py: f64, center: f64) -> bool {
    let ax = center;
    let ay = center - 3.4;
    let bx = center - 3.2;
    let by = center + 2.6;
    let cx = center + 3.2;
    let cy = center + 2.6;
    let d1 = (px - bx) * (ay - by) - (ax - bx) * (py - by);
    let d2 = (px - cx) * (by - cy) - (bx - cx) * (py - cy);
    let d3 = (px - ax) * (cy - ay) - (cx - ax) * (py - ay);
    let has_neg = d1 < 0.0 || d2 < 0.0 || d3 < 0.0;
    let has_pos = d1 > 0.0 || d2 > 0.0 || d3 > 0.0;
    !(has_neg && has_pos)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dot_canvas_size_stable() {
        assert_eq!(
            render_dot_pixels(false, false, false, 1.0, 1.0).len(),
            DOT_CANVAS_SIZE * DOT_CANVAS_SIZE
        );
    }

    #[test]
    fn default_dot_centered_and_opaque() {
        let px = render_dot_pixels(false, false, false, 1.0, 1.0);
        let mid = DOT_CANVAS_SIZE / 2;
        let center = px[mid * DOT_CANVAS_SIZE + mid];
        assert_eq!((center >> 24) & 0xff, 255, "center pixel must be opaque");
        let corner = px[0];
        assert_eq!((corner >> 24) & 0xff, 0, "corner must be transparent");
    }

    #[test]
    fn inverted_style_changes_pixels() {
        assert_ne!(
            render_dot_pixels(false, false, false, 1.0, 1.0),
            render_dot_pixels(false, false, true, 1.0, 1.0),
            "inverted must change output"
        );
    }

    #[test]
    fn logo_style_changes_pixels() {
        assert_ne!(
            render_dot_pixels(false, false, false, 1.0, 1.0),
            render_dot_pixels(false, true, false, 1.0, 1.0),
            "show_logo must change output"
        );
    }

    fn rgb_of(pixel: u32) -> (u32, u32, u32) {
        ((pixel >> 16) & 0xff, (pixel >> 8) & 0xff, pixel & 0xff)
    }

    fn relative_luminance((r, g, b): (u32, u32, u32)) -> f64 {
        fn linearize(c: u32) -> f64 {
            let s = (c as f64) / 255.0;
            if s <= 0.03928 {
                s / 12.92
            } else {
                ((s + 0.055) / 1.055).powf(2.4)
            }
        }
        0.2126 * linearize(r) + 0.7152 * linearize(g) + 0.0722 * linearize(b)
    }

    fn contrast_ratio(a: (u32, u32, u32), b: (u32, u32, u32)) -> f64 {
        let la = relative_luminance(a);
        let lb = relative_luminance(b);
        let (hi, lo) = if la >= lb { (la, lb) } else { (lb, la) };
        (hi + 0.05) / (lo + 0.05)
    }

    #[test]
    fn inverted_dot_uses_warm_charcoal_fill() {
        let px_light = render_dot_pixels(false, false, true, 1.0, 1.0);
        let px_dark = render_dot_pixels(true, false, true, 1.0, 1.0);
        let mid = DOT_CANVAS_SIZE / 2;
        let center_light = px_light[mid * DOT_CANVAS_SIZE + mid];
        let center_dark = px_dark[mid * DOT_CANVAS_SIZE + mid];
        assert_eq!((center_light >> 24) & 0xff, 255);
        assert_eq!(rgb_of(center_light), DOT_INVERTED_FILL_RGB);
        assert_eq!(rgb_of(center_dark), DOT_INVERTED_FILL_RGB);
        assert_eq!(DOT_INVERTED_FILL_RGB, (0x1F, 0x1E, 0x1C));
    }

    #[test]
    fn solid_and_standard_dot_use_v3_palette() {
        let mid = DOT_CANVAS_SIZE / 2;
        let solid = render_dot_pixels(false, false, false, 1.0, 1.0);
        assert_eq!(rgb_of(solid[mid * DOT_CANVAS_SIZE + mid]), DOT_SOLID_FILL_RGB);

        // 带微标的标准暖米态：取远离中心微标但仍在填充圆内的像素（center - 6px）
        let standard = render_dot_pixels(false, true, false, 1.0, 1.0);
        let fill_sample = standard[(mid - 6) * DOT_CANVAS_SIZE + mid];
        assert_eq!(rgb_of(fill_sample), DOT_STANDARD_FILL_RGB);
        assert_eq!(rgb_of(standard[mid * DOT_CANVAS_SIZE + mid]), DOT_SOLID_FILL_RGB);
    }

    #[test]
    fn dot_contrast_meets_wcag_aa() {
        let canvas_bg = (0xFC, 0xFC, 0xFA);
        let pure_white = (0xFF, 0xFF, 0xFF);
        assert!(
            contrast_ratio(DOT_INVERTED_FILL_RGB, canvas_bg) >= 4.5,
            "warm charcoal inverted dot must have >= 4.5:1 contrast against canvas"
        );
        assert!(
            contrast_ratio(DOT_INVERTED_FILL_RGB, DOT_INVERTED_LOGO_RGB) >= 4.5,
            "inverted dot logo must have >= 4.5:1 contrast against warm charcoal fill"
        );
        assert!(
            contrast_ratio(DOT_SOLID_FILL_RGB, pure_white) >= 4.5,
            "solid brand dot must have >= 4.5:1 contrast against white"
        );
        assert!(
            contrast_ratio(DOT_SOLID_FILL_RGB, DOT_STANDARD_FILL_RGB) >= 4.5,
            "standard dot logo must have >= 4.5:1 contrast against warm cream fill"
        );
    }

    #[test]
    fn dot_has_accessible_name_and_never_enters_tab_order() {
        assert!(!DOT_ACCESSIBLE_NAME.trim().is_empty());
        assert_eq!(DOT_ACCESSIBLE_NAME, "翻译选中文本");
        #[cfg(windows)]
        {
            use windows::Win32::UI::WindowsAndMessaging::{
                WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_TABSTOP,
            };
            assert_eq!(
                imp::DOT_WINDOW_STYLE.0 & WS_TABSTOP.0,
                0,
                "dot window must never carry WS_TABSTOP"
            );
            assert_ne!(
                imp::DOT_WINDOW_EX_STYLE.0 & WS_EX_NOACTIVATE.0,
                0,
                "dot window must carry WS_EX_NOACTIVATE"
            );
            assert_ne!(
                imp::DOT_WINDOW_EX_STYLE.0 & WS_EX_TOOLWINDOW.0,
                0,
                "dot window must carry WS_EX_TOOLWINDOW"
            );
        }
    }
}

#[cfg(windows)]
mod imp {
    use super::*;
    use windows::core::*;
    use windows::Win32::Foundation::*;
    use windows::Win32::Graphics::Gdi::*;
    use windows::Win32::System::LibraryLoader::{
        GetModuleHandleExW, GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS,
        GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT,
    };
    use windows::Win32::UI::WindowsAndMessaging::*;

    pub const WM_DOT_THEME_CHANGED: u32 = WM_USER + 104;
    pub const WM_DOT_APPEARANCE_CHANGED: u32 = WM_USER + 105;
    pub const DOT_WINDOW_SIZE: i32 = 48;
    /// 无焦点工具浮窗样式：禁止进入 Alt+Tab 与键盘 Tab 序列（永不含 WS_TABSTOP）
    pub const DOT_WINDOW_EX_STYLE: WINDOW_EX_STYLE = WINDOW_EX_STYLE(
        WS_EX_LAYERED.0 | WS_EX_TOOLWINDOW.0 | WS_EX_TOPMOST.0 | WS_EX_NOACTIVATE.0,
    );
    pub const DOT_WINDOW_STYLE: WINDOW_STYLE = WS_POPUP;
    const TIMER_ID: usize = 1;
    const TIMER_ANIM_ID: usize = 2;
    const ANIM_FRAME_MS: u32 = 16;

    #[allow(dead_code)]
    struct GlobalDotContext {
        is_running: Arc<AtomicBool>,
        dot_visible: Arc<AtomicBool>,
        last_click: Arc<Mutex<Instant>>,
        current_sel: Arc<Mutex<Option<SelectionData>>>,
        cb_holder: Arc<Mutex<Option<DotEventCallback>>>,
        is_dark: Arc<AtomicBool>,
        show_logo: Arc<AtomicBool>,
        inverted: Arc<AtomicBool>,
    }

    static mut CTX: Option<GlobalDotContext> = None;
    static mut DOT_HWND: HWND = HWND(std::ptr::null_mut());
    static mut HOOK_HANDLE: HHOOK = HHOOK(std::ptr::null_mut());
    static mut DOT_RECT: RECT = RECT {
        left: 0,
        top: 0,
        right: 0,
        bottom: 0,
    };
    static mut TARGET_HWND: HWND = HWND(std::ptr::null_mut());
    static mut SUPPRESS_MOUSE_UP: bool = false;

    // 逐帧动画状态（Win32 分层窗口重绘）
    static mut ANIM_SCALE: f64 = 1.0;
    static mut ANIM_ALPHA: f64 = 1.0;
    static mut ANIM_FROM_SCALE: f64 = 1.0;
    static mut ANIM_TO_SCALE: f64 = 1.0;
    static mut ANIM_FROM_ALPHA: f64 = 1.0;
    static mut ANIM_TO_ALPHA: f64 = 1.0;
    static mut ANIM_START: Option<Instant> = None;
    static mut ANIM_DUR_MS: f64 = 0.0;
    static mut ANIM_HIDE_ON_DONE: Option<String> = None;

    fn empty_selection(source: &str, reason: &str) -> SelectionData {
        SelectionData {
            source: source.to_string(),
            seq: 0,
            text: String::new(),
            text_truncated: false,
            rects: Vec::new(),
            anchor: PointData { x: 0.0, y: 0.0 },
            pointer: PointData { x: 0.0, y: 0.0 },
            process_name: "unknown.exe".to_string(),
            process_id: 0,
            window_title: String::new(),
            paragraph: String::new(),
            paragraph_error: None,
            paragraph_truncated: false,
            captured_at: "2026-11-14T00:00:00.000Z".to_string(),
            elapsed_ms: 0.0,
            dpi_scale: 1.0,
            coordinate_space: "dip".to_string(),
            selection_ranges: 0,
            is_english: false,
            warnings: vec![reason.to_string()],
        }
    }

    unsafe fn is_fullscreen(hwnd: HWND) -> bool {
        let mut rect = RECT::default();
        if GetWindowRect(hwnd, &mut rect).is_err() {
            return false;
        }
        let monitor = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
        let mut info = MONITORINFO {
            cbSize: core::mem::size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        if !GetMonitorInfoW(monitor, &mut info).as_bool() {
            return false;
        }
        let mon = info.rcMonitor;
        rect.left <= mon.left && rect.top <= mon.top && rect.right >= mon.right && rect.bottom >= mon.bottom
    }

    fn is_dot_hit(pt: POINT, dot_rect: RECT, hwnd: HWND) -> bool {
        if pt.x >= dot_rect.left
            && pt.x <= dot_rect.right
            && pt.y >= dot_rect.top
            && pt.y <= dot_rect.bottom
        {
            return true;
        }

        if !hwnd.0.is_null() {
            let mut wr = RECT::default();
            if unsafe { GetWindowRect(hwnd, &mut wr) }.is_ok() {
                if pt.x >= wr.left
                    && pt.x <= wr.right
                    && pt.y >= wr.top
                    && pt.y <= wr.bottom
                {
                    return true;
                }
            }
            let from_pt = unsafe { WindowFromPoint(pt) };
            if from_pt == hwnd {
                return true;
            }
        }
        false
    }

    fn ease_out_cubic(t: f64) -> f64 {
        let t = t.clamp(0.0, 1.0);
        1.0 - (1.0 - t).powi(3)
    }

    unsafe fn start_anim(to_scale: f64, to_alpha: f64, dur_ms: f64, hide_on_done: Option<String>) {
        ANIM_FROM_SCALE = ANIM_SCALE;
        ANIM_FROM_ALPHA = ANIM_ALPHA;
        ANIM_TO_SCALE = to_scale;
        ANIM_TO_ALPHA = to_alpha;
        ANIM_START = Some(Instant::now());
        ANIM_DUR_MS = dur_ms;
        ANIM_HIDE_ON_DONE = hide_on_done;
        if !DOT_HWND.0.is_null() {
            let _ = SetTimer(Some(DOT_HWND), TIMER_ANIM_ID, ANIM_FRAME_MS, None);
        }
    }

    unsafe fn render_current() {
        if DOT_HWND.0.is_null() {
            return;
        }
        let (is_dark, show_logo, inverted) = if let Some(ref ctx) = CTX {
            (
                ctx.is_dark.load(Ordering::Relaxed),
                ctx.show_logo.load(Ordering::Relaxed),
                ctx.inverted.load(Ordering::Relaxed),
            )
        } else {
            (false, false, false)
        };
        let _ = update_dot_surface(DOT_HWND, is_dark, show_logo, inverted, ANIM_SCALE, ANIM_ALPHA);
    }

    unsafe fn step_anim() {
        let Some(start) = ANIM_START else {
            if !DOT_HWND.0.is_null() {
                let _ = KillTimer(Some(DOT_HWND), TIMER_ANIM_ID);
            }
            return;
        };
        let t = if ANIM_DUR_MS <= 0.0 {
            1.0
        } else {
            (start.elapsed().as_secs_f64() * 1000.0) / ANIM_DUR_MS
        };
        let e = ease_out_cubic(t);
        ANIM_SCALE = ANIM_FROM_SCALE + (ANIM_TO_SCALE - ANIM_FROM_SCALE) * e;
        ANIM_ALPHA = ANIM_FROM_ALPHA + (ANIM_TO_ALPHA - ANIM_FROM_ALPHA) * e;
        render_current();
        if t >= 1.0 {
            ANIM_START = None;
            if !DOT_HWND.0.is_null() {
                let _ = KillTimer(Some(DOT_HWND), TIMER_ANIM_ID);
            }
            if let Some(reason) = ANIM_HIDE_ON_DONE.take() {
                if let Some(ref ctx) = CTX {
                    if ctx.dot_visible.swap(false, Ordering::SeqCst) {
                        if !DOT_HWND.0.is_null() {
                            let _ = ShowWindow(DOT_HWND, SW_HIDE);
                        }
                        let seq = ctx
                            .current_sel
                            .lock()
                            .unwrap()
                            .as_ref()
                            .map(|s| s.seq)
                            .unwrap_or(0);
                        let guard = ctx.cb_holder.lock().unwrap();
                        if let Some(ref cb) = *guard {
                            cb(DotEvent::Hidden { seq, reason });
                        }
                    }
                }
                ANIM_SCALE = 1.0;
                ANIM_ALPHA = 1.0;
            }
        }
    }

    unsafe fn begin_dismiss(reason: &str) {
        let visible = if let Some(ref ctx) = CTX {
            ctx.dot_visible.load(Ordering::SeqCst)
        } else {
            false
        };
        if !visible || ANIM_HIDE_ON_DONE.is_some() {
            return;
        }
        start_anim(0.78, 0.0, 70.0, Some(reason.to_string()));
    }

    unsafe fn hide_dot_internal(reason: &str) {
        begin_dismiss(reason);
    }

    unsafe fn handle_dot_click() {
        if let Some(ref ctx) = CTX {
            let now = Instant::now();
            let mut last = ctx.last_click.lock().unwrap();
            if now.duration_since(*last) < Duration::from_millis(300) {
                return;
            }
            *last = now;
        }

        let (target, sel) = if let Some(ref ctx) = CTX {
            let mut guard = ctx.current_sel.lock().unwrap();
            let s = guard.take();
            (TARGET_HWND, s)
        } else {
            (HWND::default(), None)
        };

        // Hide dot window without emitting premature hidden event
        if let Some(ref ctx) = CTX {
            ctx.dot_visible.store(false, Ordering::SeqCst);
        }
        if !DOT_HWND.0.is_null() {
            let _ = ShowWindow(DOT_HWND, SW_HIDE);
        }

        let final_sel = if let Some(s) = sel {
            s
        } else if !target.0.is_null() {
            let probe_mgr = uia_probe::get_probe_manager();
            // TODO(#35): 白名单已解除（allow-all）
            let whitelist: Vec<String> = Vec::new();
            match probe_mgr.probe_selection(300, whitelist) {
                Ok(s) => s,
                Err(_) => empty_selection("dot_click", "Selection lost on dot click"),
            }
        } else {
            empty_selection("dot_click", "No target window for dot click")
        };

        if let Some(ref ctx) = CTX {
            let guard = ctx.cb_holder.lock().unwrap();
            if let Some(ref cb) = *guard {
                cb(DotEvent::Clicked(final_sel));
            }
        }
    }

    unsafe fn handle_mouse_up() {
        let target = GetForegroundWindow();
        if target.0.is_null() || is_fullscreen(target) {
            return;
        }

        let is_visible = if let Some(ref ctx) = CTX {
            ctx.dot_visible.load(Ordering::Relaxed)
        } else {
            false
        };
        if is_visible {
            return;
        }

        let probe_mgr = uia_probe::get_probe_manager();
        // TODO(#35): 白名单已解除（allow-all）
        let whitelist: Vec<String> = Vec::new();
        if let Ok(selection) = probe_mgr.probe_selection(300, whitelist) {
            let proc_lower = selection.process_name.to_lowercase();
            if proc_lower == "electron.exe" || proc_lower.contains("snapword") {
                return;
            }
            if selection.text.is_empty() || !selection.is_english {
                return;
            }

            let Some(rect) = selection
                .rects
                .iter()
                .rev()
                .find(|r| r.width > 1.0)
                .or_else(|| selection.rects.last())
            else {
                return;
            };

            let mut x = (rect.x + rect.width) as i32 + 8;
            let mut y = (rect.y + rect.height) as i32 + 8;

            let monitor = MonitorFromPoint(
                POINT {
                    x: rect.x as i32,
                    y: rect.y as i32,
                },
                MONITOR_DEFAULTTONEAREST,
            );
            let mut info = MONITORINFO {
                cbSize: core::mem::size_of::<MONITORINFO>() as u32,
                ..Default::default()
            };
            if GetMonitorInfoW(monitor, &mut info).as_bool() {
                let work = info.rcWork;
                if x + DOT_WINDOW_SIZE > work.right {
                    x = (rect.x as i32) - 8 - DOT_WINDOW_SIZE;
                }
                if y + DOT_WINDOW_SIZE > work.bottom {
                    y = (rect.y as i32) - 8 - DOT_WINDOW_SIZE;
                }
                x = x.max(work.left).min(work.right - DOT_WINDOW_SIZE);
                y = y.max(work.top).min(work.bottom - DOT_WINDOW_SIZE);
            }

            DOT_RECT = RECT {
                left: x,
                top: y,
                right: x + DOT_WINDOW_SIZE,
                bottom: y + DOT_WINDOW_SIZE,
            };
            TARGET_HWND = target;

            let shown_seq = selection.seq;
            if let Some(ref ctx) = CTX {
                *ctx.current_sel.lock().unwrap() = Some(selection);
                ctx.dot_visible.store(true, Ordering::SeqCst);
            }

            let _ = SetWindowPos(
                DOT_HWND,
                Some(HWND_TOPMOST),
                x,
                y,
                DOT_WINDOW_SIZE,
                DOT_WINDOW_SIZE,
                SWP_NOACTIVATE | SWP_SHOWWINDOW,
            );
            let _ = ShowWindow(DOT_HWND, SW_SHOWNOACTIVATE);

            // 出现动效：0.72 -> 1.0，90ms ease-out
            ANIM_SCALE = 0.72;
            ANIM_ALPHA = 1.0;
            ANIM_HIDE_ON_DONE = None;
            render_current();
            start_anim(1.0, 1.0, 90.0, None);

            // 圆点完成显示后再异步通知主进程，供端侧引擎后台投机预热（绝不阻塞圆点渲染）
            if let Some(ref ctx) = CTX {
                let guard = ctx.cb_holder.lock().unwrap();
                if let Some(ref cb) = *guard {
                    cb(DotEvent::Shown { seq: shown_seq });
                }
            }
        }
    }

    unsafe fn check_visibility() {
        let is_visible = if let Some(ref ctx) = CTX {
            ctx.dot_visible.load(Ordering::Relaxed)
        } else {
            false
        };
        if !is_visible {
            return;
        }

        let foreground = GetForegroundWindow();
        if foreground.0.is_null() {
            hide_dot_internal("focus_lost");
            return;
        }

        if is_fullscreen(foreground) {
            hide_dot_internal("fullscreen_suppression");
            return;
        }

        // If foreground window changed away from target application and not our dot
        if foreground != TARGET_HWND && foreground != DOT_HWND {
            let mut pid = 0u32;
            GetWindowThreadProcessId(foreground, Some(&mut pid));
            if pid != std::process::id() {
                hide_dot_internal("focus_lost");
            }
        }

        // 悬停离开：光标移出热区则中性回落 1.08 -> 1.0
        let mut pt = POINT::default();
        if GetCursorPos(&mut pt).is_ok() {
            let inside = pt.x >= DOT_RECT.left
                && pt.x <= DOT_RECT.right
                && pt.y >= DOT_RECT.top
                && pt.y <= DOT_RECT.bottom;
            if !inside
                && ANIM_HIDE_ON_DONE.is_none()
                && (ANIM_TO_SCALE - 1.0).abs() > f64::EPSILON
            {
                start_anim(1.0, 1.0, 100.0, None);
            }
        }
    }

    unsafe extern "system" fn low_level_mouse_proc(
        ncode: i32,
        wparam: WPARAM,
        lparam: LPARAM,
    ) -> LRESULT {
        if ncode >= 0 && !DOT_HWND.0.is_null() {
            let msg = wparam.0 as u32;
            let ms = *(lparam.0 as *const MSLLHOOKSTRUCT);

            match msg {
                WM_LBUTTONDOWN => {
                    let is_vis = if let Some(ref ctx) = CTX {
                        ctx.dot_visible.load(Ordering::Relaxed)
                    } else {
                        false
                    };
                    let in_rect = is_dot_hit(ms.pt, DOT_RECT, DOT_HWND);
                    if is_vis && in_rect {
                        SUPPRESS_MOUSE_UP = true;
                        handle_dot_click();
                        return LRESULT(1); // Swallow mouse down on dot!
                    } else if is_vis {
                        hide_dot_internal("outside_click");
                    }
                }
                WM_LBUTTONUP => {
                    if SUPPRESS_MOUSE_UP {
                        SUPPRESS_MOUSE_UP = false;
                        return LRESULT(1); // Swallow mouse up on dot!
                    } else {
                        handle_mouse_up();
                    }
                }
                WM_MOUSEWHEEL | WM_MBUTTONDOWN | WM_RBUTTONDOWN => {
                    let is_vis = if let Some(ref ctx) = CTX {
                        ctx.dot_visible.load(Ordering::Relaxed)
                    } else {
                        false
                    };
                    if is_vis {
                        hide_dot_internal("outside_click");
                    }
                }
                _ => {}
            }
        }
        CallNextHookEx(None, ncode, wparam, lparam)
    }

    unsafe extern "system" fn dot_wnd_proc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
    ) -> LRESULT {
        match msg {
            WM_MOUSEACTIVATE => LRESULT(MA_NOACTIVATE as isize),
            WM_SETCURSOR | WM_MOUSEMOVE => {
                let cursor = LoadCursorW(None, IDC_HAND).unwrap_or_default();
                let _ = SetCursor(Some(cursor));
                if msg == WM_MOUSEMOVE {
                    // 悬停中性抬升：1.0 -> 1.08，100ms（无主题色光晕）
                    let visible = if let Some(ref ctx) = CTX {
                        ctx.dot_visible.load(Ordering::Relaxed)
                    } else {
                        false
                    };
                    if visible
                        && ANIM_HIDE_ON_DONE.is_none()
                        && (ANIM_TO_SCALE - 1.08).abs() > f64::EPSILON
                    {
                        start_anim(1.08, 1.0, 100.0, None);
                    }
                }
                LRESULT(1)
            }
            WM_LBUTTONDOWN => {
                handle_dot_click();
                LRESULT(0)
            }
            WM_TIMER => {
                if wparam.0 == TIMER_ANIM_ID {
                    step_anim();
                } else {
                    check_visibility();
                }
                LRESULT(0)
            }
            WM_DOT_THEME_CHANGED => {
                let (is_dark, show_logo, inverted) = if let Some(ref ctx) = CTX {
                    (
                        wparam.0 == 1,
                        ctx.show_logo.load(Ordering::Relaxed),
                        ctx.inverted.load(Ordering::Relaxed),
                    )
                } else {
                    (false, false, false)
                };
                let _ = update_dot_surface(hwnd, is_dark, show_logo, inverted, ANIM_SCALE, ANIM_ALPHA);
                LRESULT(0)
            }
            WM_DOT_APPEARANCE_CHANGED => {
                let (is_dark, show_logo, inverted) = if let Some(ref ctx) = CTX {
                    (
                        ctx.is_dark.load(Ordering::Relaxed),
                        ctx.show_logo.load(Ordering::Relaxed),
                        ctx.inverted.load(Ordering::Relaxed),
                    )
                } else {
                    (false, false, false)
                };
                let _ = update_dot_surface(hwnd, is_dark, show_logo, inverted, ANIM_SCALE, ANIM_ALPHA);
                LRESULT(0)
            }
            WM_CLOSE => {
                let _ = DestroyWindow(hwnd);
                LRESULT(0)
            }
            WM_DESTROY => {
                PostQuitMessage(0);
                LRESULT(0)
            }
            _ => DefWindowProcW(hwnd, msg, wparam, lparam),
        }
    }

    /// Draw antialiased dot on 32-bit premultiplied DIB section
    unsafe fn update_dot_surface(
        hwnd: HWND,
        is_dark: bool,
        show_logo: bool,
        inverted: bool,
        scale: f64,
        alpha: f64,
    ) -> windows::core::Result<()> {
        let screen_dc: HDC = GetDC(None);
        let memory_dc = CreateCompatibleDC(Some(screen_dc));
        let mut bits: *mut core::ffi::c_void = core::ptr::null_mut();
        let bitmap_info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: core::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: DOT_WINDOW_SIZE,
                biHeight: -DOT_WINDOW_SIZE, // top-down
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let bitmap = CreateDIBSection(
            Some(memory_dc),
            &bitmap_info,
            DIB_RGB_COLORS,
            &mut bits,
            None,
            0,
        )?;
        let previous = SelectObject(memory_dc, bitmap.into());
        let pixels = std::slice::from_raw_parts_mut(
            bits.cast::<u32>(),
            (DOT_WINDOW_SIZE * DOT_WINDOW_SIZE) as usize,
        );
        pixels.copy_from_slice(&super::render_dot_pixels(is_dark, show_logo, inverted, scale, alpha));

        let size = SIZE {
            cx: DOT_WINDOW_SIZE,
            cy: DOT_WINDOW_SIZE,
        };
        let source = POINT { x: 0, y: 0 };
        let blend = BLENDFUNCTION {
            BlendOp: AC_SRC_OVER as u8,
            BlendFlags: 0,
            SourceConstantAlpha: 255,
            AlphaFormat: AC_SRC_ALPHA as u8,
        };
        let _ = UpdateLayeredWindow(
            hwnd,
            Some(screen_dc),
            None,
            Some(&size),
            Some(memory_dc),
            Some(&source),
            COLORREF(0),
            Some(&blend),
            ULW_ALPHA,
        );

        let _ = SelectObject(memory_dc, previous);
        let _ = DeleteObject(bitmap.into());
        let _ = DeleteDC(memory_dc);
        ReleaseDC(None, screen_dc);
        Ok(())
    }

    pub fn run_dot_window_loop(
        is_running: Arc<AtomicBool>,
        dot_visible: Arc<AtomicBool>,
        last_click: Arc<Mutex<Instant>>,
        current_sel: Arc<Mutex<Option<SelectionData>>>,
        cb_holder: Arc<Mutex<Option<DotEventCallback>>>,
        hwnd_holder: Arc<AtomicU64>,
        is_dark: Arc<AtomicBool>,
        show_logo: Arc<AtomicBool>,
        inverted: Arc<AtomicBool>,
    ) {
        unsafe {
            let _ = windows::Win32::UI::HiDpi::SetThreadDpiAwarenessContext(
                windows::Win32::UI::HiDpi::DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2,
            );

            let mut module = windows::Win32::Foundation::HMODULE::default();
            let _ = GetModuleHandleExW(
                GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS
                    | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT,
                PCWSTR(low_level_mouse_proc as *const u16),
                &mut module,
            );
            let instance = HINSTANCE(module.0);

            let class_name = wide_null("SnapwordNativeDotClass");
            let cursor = LoadCursorW(None, IDC_HAND).unwrap_or_default();

            let wc = WNDCLASSW {
                style: CS_HREDRAW | CS_VREDRAW,
                lpfnWndProc: Some(dot_wnd_proc),
                hInstance: instance,
                hCursor: cursor,
                hbrBackground: HBRUSH(std::ptr::null_mut()),
                lpszClassName: PCWSTR(class_name.as_ptr()),
                ..Default::default()
            };
            RegisterClassW(&wc);

            let hwnd_res = CreateWindowExW(
                DOT_WINDOW_EX_STYLE,
                PCWSTR(class_name.as_ptr()),
                PCWSTR(wide_null(DOT_ACCESSIBLE_NAME).as_ptr()),
                DOT_WINDOW_STYLE,
                0,
                0,
                DOT_WINDOW_SIZE,
                DOT_WINDOW_SIZE,
                None,
                None,
                Some(instance),
                None,
            );

            let hwnd = match hwnd_res {
                Ok(h) => h,
                Err(_) => {
                    is_running.store(false, Ordering::SeqCst);
                    return;
                }
            };

            DOT_HWND = hwnd;
            hwnd_holder.store(hwnd.0 as u64, Ordering::SeqCst);

            CTX = Some(GlobalDotContext {
                is_running: is_running.clone(),
                dot_visible: dot_visible.clone(),
                last_click,
                current_sel,
                cb_holder,
                is_dark: is_dark.clone(),
                show_logo: show_logo.clone(),
                inverted: inverted.clone(),
            });

            // Initial surface rendering using UpdateLayeredWindow
            let init_dark = is_dark.load(Ordering::Relaxed);
            let init_show_logo = show_logo.load(Ordering::Relaxed);
            let init_inverted = inverted.load(Ordering::Relaxed);
            let _ = update_dot_surface(hwnd, init_dark, init_show_logo, init_inverted, 1.0, 1.0);

            // Install low-level mouse hook using module HINSTANCE
            HOOK_HANDLE = SetWindowsHookExW(
                WH_MOUSE_LL,
                Some(low_level_mouse_proc),
                Some(instance),
                0,
            )
            .unwrap_or(HHOOK(std::ptr::null_mut()));

            SetTimer(Some(hwnd), TIMER_ID, 200, None);

            let mut msg = MSG::default();
            while is_running.load(Ordering::Relaxed) && GetMessageW(&mut msg, None, 0, 0).as_bool() {
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }

            let _ = KillTimer(Some(hwnd), TIMER_ID);

            if !HOOK_HANDLE.0.is_null() {
                let _ = UnhookWindowsHookEx(HOOK_HANDLE);
                HOOK_HANDLE = HHOOK(std::ptr::null_mut());
            }
            if !DOT_HWND.0.is_null() {
                let _ = DestroyWindow(DOT_HWND);
                DOT_HWND = HWND(std::ptr::null_mut());
            }
            CTX = None;
            hwnd_holder.store(0, Ordering::SeqCst);
            is_running.store(false, Ordering::SeqCst);
        }
    }

    fn wide_null(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }
}

#[cfg(test)]
mod disc_tests {
    use super::{render_dot_pixels, DOT_CANVAS_SIZE};

    fn opaque_count(v: &[u32]) -> usize {
        v.iter().filter(|p| ((*p >> 24) & 0xff) > 0).count()
    }

    #[test]
    fn default_disc_diameter_about_20px() {
        let px = render_dot_pixels(false, false, false, 1.0, 1.0);
        let row = DOT_CANVAS_SIZE / 2;
        let mut span = 0;
        for x in 0..DOT_CANVAS_SIZE {
            if ((px[row * DOT_CANVAS_SIZE + x] >> 24) & 0xff) > 128 {
                span += 1;
            }
        }
        assert!(span >= 16 && span <= 24, "disc center-row opaque span = {span}");
    }

    #[test]
    fn scale_reduces_opaque_area() {
        let full = opaque_count(&render_dot_pixels(false, false, false, 1.0, 1.0));
        let half = opaque_count(&render_dot_pixels(false, false, false, 0.5, 1.0));
        assert!(half < full, "half={half} full={full}");
    }

    #[test]
    fn alpha_scales_opacity() {
        let a1 = render_dot_pixels(false, false, false, 1.0, 1.0);
        let a05 = render_dot_pixels(false, false, false, 1.0, 0.5);
        let c = (DOT_CANVAS_SIZE / 2) * DOT_CANVAS_SIZE + DOT_CANVAS_SIZE / 2;
        let a1v = (a1[c] >> 24) & 0xff;
        let a05v = (a05[c] >> 24) & 0xff;
        assert!(a05v > 0 && a05v < a1v, "alpha05={a05v} alpha1={a1v}");
    }
}
