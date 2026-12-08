// Kero Office desktop shell: a native window around the Kero Office web app, plus
// the things a browser tab can't do — tray, global hotkey, close-to-tray, and
// kerooffice:// links (the KeroDeck Stream Deck keys open an animal with
// kerooffice://live?team=mail). The UI itself is the live web app, so it updates
// whenever Kero Office is deployed; this shell rarely needs a new version
// (install the new setup.exe from the GitHub release).
//
// Hub mode (hub.rs): full screen on a second monitor all day, optionally started with Windows.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod hub;

use std::sync::Mutex;

use tauri::{
    menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    webview::NewWindowResponse,
    window::Color,
    AppHandle, Manager, Url, WebviewUrl, WebviewWindowBuilder, WindowEvent,
};
use tauri::webview::PageLoadEvent;
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};
use tauri_plugin_deep_link::DeepLinkExt;
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};
use tauri_plugin_opener::OpenerExt;

const MAIN: &str = "main";
const TRAY: &str = "kero-office-tray";
/// Passed by the Windows autostart entry, so a start with Windows can stay in the tray.
const AUTOSTART_ARG: &str = "--autostart";

fn toggle_shortcut() -> Shortcut {
    Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::KeyH)
}

fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window(MAIN) {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
    if hub::get(app).hub {
        hub::apply(app);
    }
}

fn toggle_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window(MAIN) {
        let visible = w.is_visible().unwrap_or(false);
        let focused = w.is_focused().unwrap_or(false);
        if visible && focused {
            let _ = w.hide();
        } else {
            show_main(app);
        }
    }
}

/// URL of a page bundled in the app (the local start page in ../shell).
fn local_url(path: &str) -> Url {
    #[cfg(windows)]
    let base = "http://tauri.localhost/";
    #[cfg(not(windows))]
    let base = "tauri://localhost/";
    Url::parse(base).and_then(|b| b.join(path)).expect("valid app url")
}

/// Send the main window back to the start page so the server address can be changed.
fn open_server_setup(app: &AppHandle) {
    if let Some(w) = app.get_webview_window(MAIN) {
        let _ = w.navigate(local_url("index.html?setup=1"));
    }
    show_main(app);
}

/// The rooms a kerooffice:// link may open (lib/live/teams.ts).
const TEAMS: [&str; 10] = ["mail", "boss", "ops", "dev", "art", "biz", "lock", "school", "home", "money"];

/// kerooffice://live?team=mail → "/live?team=mail". Anything else → None (ignored).
fn deep_link_path(url: &Url) -> Option<String> {
    if url.scheme() != "kerooffice" {
        return None;
    }
    // kerooffice://live?… puts "live" in the host; kerooffice:/live?… in the path
    let page = url.host_str().unwrap_or("").to_string() + url.path();
    if page.trim_matches('/') != "live" {
        return None;
    }
    let team = url.query_pairs().find(|(k, _)| k == "team").map(|(_, v)| v.to_string());
    Some(match team {
        Some(t) if TEAMS.contains(&t.as_str()) => format!("/live?team={t}"),
        _ => "/live".to_string(),
    })
}

/// Opens a kerooffice:// link in the main window: straight on the Kero Office site when it is
/// already loaded, otherwise through the start page (which first finds the server).
fn open_deep_link(app: &AppHandle, url: &Url) {
    let Some(path) = deep_link_path(url) else { return };
    if let Some(w) = app.get_webview_window(MAIN) {
        let remote = w
            .url()
            .ok()
            .filter(|u| matches!(u.scheme(), "http" | "https") && u.host_str() != Some("tauri.localhost"));
        let target = match remote.and_then(|u| u.join(&path).ok()) {
            Some(u) => u,
            None => {
                let mut start = local_url("index.html");
                start.query_pairs_mut().append_pair("next", &path);
                start
            }
        };
        let _ = w.navigate(target);
    }
    show_main(app);
}

/// Links that ask for a new window (an email's links, "open in new tab", PDFs)
/// open in the system browser instead of nowhere.
fn open_external(app: &AppHandle, url: &Url) {
    if matches!(url.scheme(), "http" | "https" | "mailto" | "tel") {
        if let Err(e) = app.opener().open_url(url.as_str(), None::<&str>) {
            eprintln!("could not open {url}: {e}");
        }
    }
}

fn build_main_window(app: &AppHandle) -> tauri::Result<()> {
    let handle = app.clone();
    WebviewWindowBuilder::new(app, MAIN, WebviewUrl::App("index.html".into()))
        .title("Kero Office")
        .inner_size(1400.0, 900.0)
        .min_inner_size(960.0, 640.0)
        .center()
        // shown in setup, once it is known where it goes (hub monitor / normal / tray only)
        .visible(false)
        .background_color(Color(11, 11, 12, 255))
        .on_new_window(move |url, _features| {
            open_external(&handle, &url);
            NewWindowResponse::Deny
        })
        .on_page_load(|webview, payload| {
            if payload.event() == PageLoadEvent::Finished {
                let hub_on = hub::get(webview.app_handle()).hub;
                hub::tell_page(&webview, hub_on);
            }
        })
        .build()?;
    Ok(())
}

fn build_menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let s = hub::get(app);
    let show = MenuItem::with_id(app, "show", "显示 Kero Office（Ctrl+Shift+H）", true, None::<&str>)?;
    let hub_item = CheckMenuItem::with_id(app, "hub", "副屏 Hub 模式（全屏常驻）", true, s.hub, None::<&str>)?;

    let current = hub::hub_monitor(app, &s).map(|m| hub::monitor_key(&m));
    let screens = Submenu::with_id(app, "monitors", "Hub 显示器", true)?;
    for (i, m) in hub::monitors(app).iter().enumerate() {
        let picked = current.as_deref() == Some(hub::monitor_key(m).as_str());
        let item = CheckMenuItem::with_id(app, format!("mon:{i}"), hub::monitor_label(app, m, i), true, picked, None::<&str>)?;
        screens.append(&item)?;
    }

    let autostart_on = app.autolaunch().is_enabled().unwrap_or(false);
    let autostart = CheckMenuItem::with_id(app, "autostart", "开机自动启动", true, autostart_on, None::<&str>)?;
    let server = MenuItem::with_id(app, "server", "更改服务器地址…", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "退出 Kero Office", true, None::<&str>)?;
    Menu::with_items(
        app,
        &[
            &show,
            &PredefinedMenuItem::separator(app)?,
            &hub_item,
            &screens,
            &autostart,
            &PredefinedMenuItem::separator(app)?,
            &server,
            &PredefinedMenuItem::separator(app)?,
            &quit,
        ],
    )
}

/// Rebuild the tray menu (check marks, newly plugged-in monitors).
fn refresh_menu(app: &AppHandle) {
    if let (Some(tray), Ok(menu)) = (app.tray_by_id(TRAY), build_menu(app)) {
        let _ = tray.set_menu(Some(menu));
    }
}

fn on_menu(app: &AppHandle, id: &str) {
    match id {
        "show" => show_main(app),
        "server" => open_server_setup(app),
        "quit" => app.exit(0),
        "hub" => {
            hub::update(app, |s| s.hub = !s.hub);
            hub::apply(app);
            if !hub::get(app).hub {
                show_main(app);
            }
        }
        "autostart" => {
            let auto = app.autolaunch();
            let result = if auto.is_enabled().unwrap_or(false) { auto.disable() } else { auto.enable() };
            if let Err(e) = result {
                eprintln!("could not change autostart: {e}");
            }
        }
        _ => {
            if let Some(i) = id.strip_prefix("mon:").and_then(|i| i.parse::<usize>().ok()) {
                if let Some(m) = hub::monitors(app).get(i) {
                    let key = hub::monitor_key(m);
                    // picking a screen means "be the hub there"
                    hub::update(app, |s| {
                        s.monitor = Some(key);
                        s.hub = true;
                    });
                    hub::apply(app);
                }
            }
        }
    }
    refresh_menu(app);
}

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let menu = build_menu(app)?;
    let mut tray = TrayIconBuilder::with_id(TRAY)
        .tooltip("Kero Office")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| on_menu(app, event.id.as_ref()))
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

fn main() {
    tauri::Builder::default()
        // Must be first: a second launch just focuses the running window. With the deep-link
        // feature it also hands a kerooffice:// link from that launch to on_open_url below.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show_main(app)))
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, Some(vec![AUTOSTART_ARG])))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    if event.state() == ShortcutState::Pressed && *shortcut == toggle_shortcut() {
                        toggle_main(app);
                    }
                })
                .build(),
        )
        .setup(|app| {
            let handle = app.handle().clone();
            app.manage(hub::HubState(Mutex::new(hub::load(&handle))));
            build_main_window(&handle)?;
            build_tray(&handle)?;
            hub::watch_display(&handle);

            // Hub: straight onto its monitor. Started with Windows (not the hub): wait in the tray.
            let autostarted = std::env::args().any(|a| a == AUTOSTART_ARG);
            if hub::get(&handle).hub {
                hub::apply(&handle);
            } else if !autostarted {
                show_main(&handle);
            }

            // kerooffice:// links. The installer registers the scheme; registering again at start
            // keeps it pointing at this exe (and makes it work in `tauri dev`).
            #[cfg(any(windows, target_os = "linux"))]
            if let Err(e) = handle.deep_link().register_all() {
                eprintln!("could not register kerooffice://: {e}");
            }
            let on_link = handle.clone();
            handle.deep_link().on_open_url(move |event| {
                for url in event.urls() {
                    open_deep_link(&on_link, &url);
                }
            });
            // Started by a link (the app was not running yet)
            if let Ok(Some(urls)) = handle.deep_link().get_current() {
                for url in urls {
                    open_deep_link(&handle, &url);
                }
            }

            // Another app may already own the hotkey — that shouldn't stop Kero Office from starting.
            if let Err(e) = handle.global_shortcut().register(toggle_shortcut()) {
                eprintln!("could not register Ctrl+Shift+H: {e}");
            }

            Ok(())
        })
        // Closing the window keeps Kero Office running in the tray; quit from the tray menu.
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == MAIN {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running Kero Office");
}
