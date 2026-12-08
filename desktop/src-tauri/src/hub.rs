// Hub mode: Kero Office stays open all day, borderless full screen on a monitor of your choice
// (by default the first one that isn't the main screen), and can start with Windows.
//
// The page is told about it (localStorage kero_hub + a "kero-hub" event) so the 3D office can
// draw at a lower frame rate, and about the screens sleeping ("kero-display" event) so it can
// stop drawing until they wake. Settings live in <app config dir>/settings.json.

use std::{fs, path::PathBuf, sync::Mutex, thread, time::Duration};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, LogicalSize, Manager, Monitor, WebviewWindow};

use crate::MAIN;

#[derive(Default, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct Settings {
    /// Full screen on the hub monitor
    pub hub: bool,
    /// The chosen monitor's OS name (e.g. \\.\DISPLAY2); None = first non-main screen
    pub monitor: Option<String>,
}

pub struct HubState(pub Mutex<Settings>);

fn settings_path(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join("settings.json"))
}

pub fn load(app: &AppHandle) -> Settings {
    settings_path(app)
        .and_then(|p| fs::read_to_string(p).ok())
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn save(app: &AppHandle, s: &Settings) {
    let Some(p) = settings_path(app) else { return };
    if let Some(dir) = p.parent() {
        let _ = fs::create_dir_all(dir);
    }
    if let Ok(json) = serde_json::to_string_pretty(s) {
        if let Err(e) = fs::write(&p, json) {
            eprintln!("could not save {}: {e}", p.display());
        }
    }
}

pub fn get(app: &AppHandle) -> Settings {
    let state = app.state::<HubState>();
    let s = state.0.lock().unwrap_or_else(|e| e.into_inner());
    s.clone()
}

pub fn update(app: &AppHandle, change: impl FnOnce(&mut Settings)) {
    let state = app.state::<HubState>();
    let mut s = state.0.lock().unwrap_or_else(|e| e.into_inner());
    change(&mut s);
    save(app, &s);
}

pub fn monitors(app: &AppHandle) -> Vec<Monitor> {
    app.available_monitors().unwrap_or_default()
}

pub fn monitor_key(m: &Monitor) -> String {
    m.name().cloned().unwrap_or_else(|| {
        let p = m.position();
        format!("{},{}", p.x, p.y)
    })
}

fn primary_key(app: &AppHandle) -> Option<String> {
    app.primary_monitor().ok().flatten().map(|m| monitor_key(&m))
}

/// "显示器 2 · 2560×1440" (+ "（主屏）")
pub fn monitor_label(app: &AppHandle, m: &Monitor, index: usize) -> String {
    let size = m.size();
    let main = if primary_key(app).as_deref() == Some(monitor_key(m).as_str()) { "（主屏）" } else { "" };
    format!("显示器 {} · {}×{}{main}", index + 1, size.width, size.height)
}

/// The hub monitor: the saved one if it is connected, else the first that isn't the main screen.
pub fn hub_monitor(app: &AppHandle, s: &Settings) -> Option<Monitor> {
    let all = monitors(app);
    if let Some(key) = &s.monitor {
        if let Some(m) = all.iter().find(|m| &monitor_key(m) == key) {
            return Some(m.clone());
        }
    }
    let primary = primary_key(app);
    all.iter()
        .find(|m| Some(monitor_key(m)) != primary)
        .or_else(|| all.first())
        .cloned()
}

/// Put the main window where the settings say: full screen on the hub monitor, or a normal window.
pub fn apply(app: &AppHandle) {
    let Some(w) = app.get_webview_window(MAIN) else { return };
    let s = get(app);
    if s.hub {
        if let Some(m) = hub_monitor(app, &s) {
            // Full screen goes to the monitor the window is on, so move it there first.
            let _ = w.set_fullscreen(false);
            let _ = w.set_decorations(false);
            let _ = w.unminimize();
            let _ = w.set_position(*m.position());
            let _ = w.set_size(*m.size());
            let _ = w.show();
            let _ = w.set_fullscreen(true);
        }
    } else if w.is_fullscreen().unwrap_or(false) || !w.is_decorated().unwrap_or(true) {
        let _ = w.set_fullscreen(false);
        let _ = w.set_decorations(true);
        let _ = w.set_size(LogicalSize::new(1400.0, 900.0));
        let _ = w.center();
    }
    tell_page(&w, s.hub);
}

/// Let the Kero Office page know whether it is the hub (lib/live/hub.ts reads this).
pub fn tell_page(w: &WebviewWindow, hub: bool) {
    let on = if hub { "1" } else { "0" };
    let _ = w.eval(format!(
        "try{{localStorage.setItem('kero_hub','{on}');dispatchEvent(new Event('kero-hub'))}}catch(e){{}}"
    ));
}

/// The screens went off (0), on (1) or dimmed (2).
#[cfg_attr(not(windows), allow(dead_code))]
fn display_changed(app: &AppHandle, state: u32) {
    let detail = match state {
        0 => "off",
        2 => "dim",
        _ => "on",
    };
    if let Some(w) = app.get_webview_window(MAIN) {
        let _ = w.eval(format!("dispatchEvent(new CustomEvent('kero-display',{{detail:'{detail}'}}))"));
    }
    // A sleeping DisplayPort screen can drop off the desktop, and Windows moves its windows to the
    // main screen. Once the screens are back, put the hub back where it belongs.
    if state == 1 && get(app).hub {
        let app = app.clone();
        thread::spawn(move || {
            thread::sleep(Duration::from_secs(3));
            apply(&app);
        });
    }
}

/// Listen for the screens turning off / on (GUID_CONSOLE_DISPLAY_STATE) on the main window.
#[cfg(windows)]
pub fn watch_display(app: &AppHandle) {
    use std::sync::OnceLock;
    use windows::Win32::Foundation::{HANDLE, HWND, LPARAM, LRESULT, WPARAM};
    use windows::Win32::System::Power::{RegisterPowerSettingNotification, POWERBROADCAST_SETTING};
    use windows::Win32::System::SystemServices::GUID_CONSOLE_DISPLAY_STATE;
    use windows::Win32::UI::Shell::{DefSubclassProc, SetWindowSubclass};
    use windows::Win32::UI::WindowsAndMessaging::{DEVICE_NOTIFY_WINDOW_HANDLE, PBT_POWERSETTINGCHANGE, WM_POWERBROADCAST};

    static APP: OnceLock<AppHandle> = OnceLock::new();

    unsafe extern "system" fn on_message(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
        _id: usize,
        _data: usize,
    ) -> LRESULT {
        if msg == WM_POWERBROADCAST && wparam.0 as u32 == PBT_POWERSETTINGCHANGE && lparam.0 != 0 {
            // SAFETY: for PBT_POWERSETTINGCHANGE, lparam points to a POWERBROADCAST_SETTING
            let setting = unsafe { &*(lparam.0 as *const POWERBROADCAST_SETTING) };
            if setting.PowerSetting == GUID_CONSOLE_DISPLAY_STATE && setting.DataLength >= 4 {
                // SAFETY: DataLength says the DWORD is there (Data is declared as a 1-byte array)
                let state = unsafe { std::ptr::read_unaligned(setting.Data.as_ptr() as *const u32) };
                if let Some(app) = APP.get() {
                    display_changed(app, state);
                }
            }
        }
        unsafe { DefSubclassProc(hwnd, msg, wparam, lparam) }
    }

    let Some(w) = app.get_webview_window(MAIN) else { return };
    let Ok(raw) = w.hwnd() else { return };
    let _ = APP.set(app.clone());
    let hwnd = HWND(raw.0);
    // SAFETY: hwnd is our own live top-level window, and this runs on its UI thread (setup)
    unsafe {
        if !SetWindowSubclass(hwnd, Some(on_message), 1, 0).as_bool() {
            eprintln!("could not watch the display state");
            return;
        }
        if let Err(e) = RegisterPowerSettingNotification(HANDLE(hwnd.0), &GUID_CONSOLE_DISPLAY_STATE, DEVICE_NOTIFY_WINDOW_HANDLE) {
            eprintln!("could not watch the display state: {e}");
        }
    }
}

#[cfg(not(windows))]
pub fn watch_display(_app: &AppHandle) {}
