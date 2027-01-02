use arboard::Clipboard;
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{
    menu::{CheckMenuItem, Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, State,
};

const MAX_CLIPBOARD_ITEMS: usize = 15;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BatteryInfo {
    pub has_battery: bool,
    pub percentage: u8,
    pub is_charging: bool,
    pub ac_connected: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MediaInfo {
    pub has_media: bool,
    pub title: String,
    pub artist: String,
    pub is_playing: bool,
    pub position_secs: f64,
    pub duration_secs: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ClipboardItem {
    pub id: u64,
    pub text: String,
    pub timestamp: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GameModeStatus {
    pub auto_enabled: bool,
    pub manual_paused: bool,
    pub fullscreen_detected: bool,
    pub active: bool,
}

pub struct AppState {
    pub clipboard_history: Arc<Mutex<VecDeque<ClipboardItem>>>,
    pub auto_game_mode: Arc<Mutex<bool>>,
    pub manual_game_mode: Arc<Mutex<bool>>,
    pub fullscreen_detected: Arc<Mutex<bool>>,
    pub next_clip_id: Arc<Mutex<u64>>,
}

impl Default for AppState {
    fn default() -> Self {
        Self {
            clipboard_history: Arc::new(Mutex::new(VecDeque::with_capacity(MAX_CLIPBOARD_ITEMS))),
            auto_game_mode: Arc::new(Mutex::new(true)),
            manual_game_mode: Arc::new(Mutex::new(false)),
            fullscreen_detected: Arc::new(Mutex::new(false)),
            next_clip_id: Arc::new(Mutex::new(1)),
        }
    }
}

fn current_unix_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

#[cfg(target_os = "windows")]
fn read_windows_battery() -> BatteryInfo {
    use windows::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};

    let mut status = SYSTEM_POWER_STATUS::default();
    let ok = unsafe { GetSystemPowerStatus(&mut status) }.is_ok();
    if !ok {
        return BatteryInfo {
            has_battery: false,
            percentage: 100,
            is_charging: false,
            ac_connected: true,
        };
    }

    let has_battery = status.BatteryFlag != 128 && status.BatteryFlag != 255;
    let percentage = if status.BatteryLifePercent <= 100 {
        status.BatteryLifePercent
    } else {
        100
    };
    let ac_connected = status.ACLineStatus == 1;
    let is_charging = ac_connected && has_battery && percentage < 100;

    BatteryInfo {
        has_battery,
        percentage,
        is_charging,
        ac_connected,
    }
}

#[cfg(not(target_os = "windows"))]
fn read_windows_battery() -> BatteryInfo {
    BatteryInfo {
        has_battery: true,
        percentage: 86,
        is_charging: false,
        ac_connected: false,
    }
}

#[cfg(target_os = "windows")]
fn is_foreground_fullscreen() -> bool {
    use windows::Win32::Foundation::RECT;
    use windows::Win32::Graphics::Gdi::{
        GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTOPRIMARY,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        GetClassNameW, GetDesktopWindow, GetForegroundWindow, GetShellWindow, GetWindowRect,
    };

    unsafe {
        let hwnd = GetForegroundWindow();
        if hwnd.0.is_null() {
            return false;
        }
        if hwnd == GetDesktopWindow() || hwnd == GetShellWindow() {
            return false;
        }

        // Ignore taskbar and desktop shell classes
        let mut class_buf = [0u16; 64];
        let len = GetClassNameW(hwnd, &mut class_buf);
        if len > 0 {
            let class_name = String::from_utf16_lossy(&class_buf[..len as usize]);
            if class_name == "Progman"
                || class_name == "WorkerW"
                || class_name == "Shell_TrayWnd"
                || class_name == "Shell_SecondaryTrayWnd"
            {
                return false;
            }
        }

        let mut win_rect = RECT::default();
        if GetWindowRect(hwnd, &mut win_rect).is_err() {
            return false;
        }

        let monitor = MonitorFromWindow(hwnd, MONITOR_DEFAULTTOPRIMARY);
        let mut monitor_info = MONITORINFO {
            cbSize: std::mem::size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        if !GetMonitorInfoW(monitor, &mut monitor_info).as_bool() {
            return false;
        }

        let m = monitor_info.rcMonitor;
        win_rect.left <= m.left
            && win_rect.top <= m.top
            && win_rect.right >= m.right
            && win_rect.bottom >= m.bottom
    }
}

#[cfg(not(target_os = "windows"))]
fn is_foreground_fullscreen() -> bool {
    false
}

#[cfg(target_os = "windows")]
fn read_windows_media() -> MediaInfo {
    use windows::Media::Control::{
        GlobalSystemMediaTransportControlsSessionManager,
        GlobalSystemMediaTransportControlsSessionPlaybackStatus,
    };

    let result = (|| -> Option<MediaInfo> {
        let manager = GlobalSystemMediaTransportControlsSessionManager::RequestAsync()
            .ok()?
            .get()
            .ok()?;
        let session = manager.GetCurrentSession().ok()?;
        let info = session.GetPlaybackInfo().ok()?;
        let status = info.PlaybackStatus().ok()?;
        let is_playing =
            status == GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing;

        let props = session.TryGetMediaPropertiesAsync().ok()?.get().ok()?;
        let title = props.Title().map(|s| s.to_string()).unwrap_or_default();
        let artist = props.Artist().map(|s| s.to_string()).unwrap_or_default();

        if title.is_empty() && artist.is_empty() {
            return None;
        }

        let (position_secs, duration_secs) = session
            .GetTimelineProperties()
            .ok()
            .map(|tl| {
                let pos = tl
                    .Position()
                    .map(|t| (t.Duration as f64) / 10_000_000.0)
                    .unwrap_or(0.0);
                let end = tl
                    .EndTime()
                    .map(|t| (t.Duration as f64) / 10_000_000.0)
                    .unwrap_or(0.0);
                (pos.max(0.0), end.max(0.0))
            })
            .unwrap_or((0.0, 0.0));

        Some(MediaInfo {
            has_media: true,
            title,
            artist,
            is_playing,
            position_secs,
            duration_secs,
        })
    })();

    result.unwrap_or(MediaInfo {
        has_media: false,
        title: String::new(),
        artist: String::new(),
        is_playing: false,
        position_secs: 0.0,
        duration_secs: 0.0,
    })
}

#[cfg(not(target_os = "windows"))]
fn read_windows_media() -> MediaInfo {
    MediaInfo {
        has_media: false,
        title: String::new(),
        artist: String::new(),
        is_playing: false,
        position_secs: 0.0,
        duration_secs: 0.0,
    }
}

#[cfg(target_os = "windows")]
fn seek_windows_media(position_secs: f64) -> bool {
    use windows::Media::Control::GlobalSystemMediaTransportControlsSessionManager;

    let result = (|| -> Option<bool> {
        let manager = GlobalSystemMediaTransportControlsSessionManager::RequestAsync()
            .ok()?
            .get()
            .ok()?;
        let session = manager.GetCurrentSession().ok()?;
        let ticks = (position_secs.max(0.0) * 10_000_000.0) as i64;
        session
            .TryChangePlaybackPositionAsync(ticks)
            .ok()?
            .get()
            .ok()
    })();

    result.unwrap_or(false)
}

#[cfg(not(target_os = "windows"))]
fn seek_windows_media(_position_secs: f64) -> bool {
    false
}

#[cfg(target_os = "windows")]
fn send_media_key(action: &str) -> bool {
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        keybd_event, KEYEVENTF_KEYUP, VK_MEDIA_NEXT_TRACK, VK_MEDIA_PLAY_PAUSE,
        VK_MEDIA_PREV_TRACK,
    };

    let vk = match action {
        "play_pause" => VK_MEDIA_PLAY_PAUSE.0 as u8,
        "next" => VK_MEDIA_NEXT_TRACK.0 as u8,
        "prev" => VK_MEDIA_PREV_TRACK.0 as u8,
        _ => return false,
    };

    unsafe {
        keybd_event(vk, 0, Default::default(), 0);
        keybd_event(vk, 0, KEYEVENTF_KEYUP, 0);
    }
    true
}

#[cfg(not(target_os = "windows"))]
fn send_media_key(_action: &str) -> bool {
    false
}

fn position_window_top(app: &AppHandle, logical_width: f64, logical_height: f64) {
    let app_handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Some(window) = app_handle.get_webview_window("main") {
            let _ = window.set_size(LogicalSize::new(logical_width, logical_height));
            if let Ok(Some(monitor)) = window.primary_monitor() {
                let screen_size = monitor.size();
                let scale = monitor.scale_factor();
                let win_width_px = (logical_width * scale) as i32;
                let x = (screen_size.width as i32 - win_width_px) / 2;
                let y = 0;
                let _ = window.set_position(PhysicalPosition::new(x.max(0), y));
            }
        }
    });
}

fn center_window_top(app: &AppHandle) {
    position_window_top(app, 224.0, 44.0);
}

#[tauri::command]
fn set_island_expanded(expanded: bool, app: AppHandle) {
    if expanded {
        position_window_top(&app, 412.0, 236.0);
    } else {
        position_window_top(&app, 224.0, 44.0);
    }
}

#[tauri::command]
fn get_battery_info() -> BatteryInfo {
    read_windows_battery()
}

#[tauri::command]
async fn get_media_info() -> MediaInfo {
    tauri::async_runtime::spawn_blocking(read_windows_media)
        .await
        .unwrap_or(MediaInfo {
            has_media: false,
            title: String::new(),
            artist: String::new(),
            is_playing: false,
            position_secs: 0.0,
            duration_secs: 0.0,
        })
}

#[tauri::command]
fn media_control(action: String) -> bool {
    send_media_key(&action)
}

#[tauri::command]
async fn seek_media(position_secs: f64) -> bool {
    tauri::async_runtime::spawn_blocking(move || seek_windows_media(position_secs))
        .await
        .unwrap_or(false)
}

#[tauri::command]
fn get_clipboard_history(state: State<'_, AppState>) -> Vec<ClipboardItem> {
    state
        .clipboard_history
        .lock()
        .map(|list| list.iter().cloned().collect())
        .unwrap_or_default()
}

#[tauri::command]
fn copy_to_clipboard(text: String) -> Result<(), String> {
    let mut clipboard = Clipboard::new().map_err(|e| e.to_string())?;
    clipboard.set_text(text).map_err(|e| e.to_string())
}

#[tauri::command]
fn clear_clipboard_history(state: State<'_, AppState>) {
    if let Ok(mut list) = state.clipboard_history.lock() {
        list.clear();
    }
}

#[tauri::command]
fn get_game_mode_status(state: State<'_, AppState>) -> GameModeStatus {
    let auto_enabled = *state.auto_game_mode.lock().unwrap();
    let manual_paused = *state.manual_game_mode.lock().unwrap();
    let fullscreen_detected = *state.fullscreen_detected.lock().unwrap();
    let active = manual_paused || (auto_enabled && fullscreen_detected);
    GameModeStatus {
        auto_enabled,
        manual_paused,
        fullscreen_detected,
        active,
    }
}

#[tauri::command]
fn set_auto_game_mode(enabled: bool, state: State<'_, AppState>, app: AppHandle) -> GameModeStatus {
    *state.auto_game_mode.lock().unwrap() = enabled;
    let status = get_game_mode_status(state);
    apply_game_mode_visibility(&app, status.active);
    let _ = app.emit("game-mode-changed", &status);
    status
}

#[tauri::command]
fn set_manual_game_mode(
    paused: bool,
    state: State<'_, AppState>,
    app: AppHandle,
) -> GameModeStatus {
    *state.manual_game_mode.lock().unwrap() = paused;
    let status = get_game_mode_status(state);
    apply_game_mode_visibility(&app, status.active);
    let _ = app.emit("game-mode-changed", &status);
    status
}

fn apply_game_mode_visibility(app: &AppHandle, active: bool) {
    let app_handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Some(window) = app_handle.get_webview_window("main") {
            if active {
                let _ = window.hide();
            } else {
                let _ = window.show();
            }
        }
    });
}

fn start_background_watchers(app: AppHandle) {
    let state = app.state::<AppState>();
    let history = Arc::clone(&state.clipboard_history);
    let next_id = Arc::clone(&state.next_clip_id);
    let auto_gm = Arc::clone(&state.auto_game_mode);
    let manual_gm = Arc::clone(&state.manual_game_mode);
    let fs_detected = Arc::clone(&state.fullscreen_detected);

    // Fullscreen Game Mode & Sleep/Wake watcher (lightweight 2s poll)
    let app_fs = app.clone();
    thread::spawn(move || {
        let mut prev_active = false;
        let mut last_tick_secs = current_unix_secs();
        loop {
            thread::sleep(Duration::from_secs(2));
            let now_secs = current_unix_secs();
            let woke_from_sleep = now_secs.saturating_sub(last_tick_secs) > 10;
            last_tick_secs = now_secs;

            if woke_from_sleep {
                // Give Windows DWM/display drivers a moment to settle after resume
                thread::sleep(Duration::from_millis(1500));
                *fs_detected.lock().unwrap() = false;
                let auto_enabled = *auto_gm.lock().unwrap();
                let manual_paused = *manual_gm.lock().unwrap();
                center_window_top(&app_fs);
                apply_game_mode_visibility(&app_fs, manual_paused);
                prev_active = manual_paused;
                let _ = app_fs.emit("system-woke", ());
                let _ = app_fs.emit(
                    "game-mode-changed",
                    GameModeStatus {
                        auto_enabled,
                        manual_paused,
                        fullscreen_detected: false,
                        active: manual_paused,
                    },
                );
                continue;
            }

            let is_fs = is_foreground_fullscreen();
            *fs_detected.lock().unwrap() = is_fs;

            let auto_enabled = *auto_gm.lock().unwrap();
            let manual_paused = *manual_gm.lock().unwrap();
            let active = manual_paused || (auto_enabled && is_fs);

            if active != prev_active {
                prev_active = active;
                apply_game_mode_visibility(&app_fs, active);
                let _ = app_fs.emit(
                    "game-mode-changed",
                    GameModeStatus {
                        auto_enabled,
                        manual_paused,
                        fullscreen_detected: is_fs,
                        active,
                    },
                );
            }
        }
    });

    // Clipboard watcher (pauses completely when Game Mode is active)
    let app_clip = app.clone();
    let auto_gm_clip = Arc::clone(&app.state::<AppState>().auto_game_mode);
    let manual_gm_clip = Arc::clone(&app.state::<AppState>().manual_game_mode);
    let fs_clip = Arc::clone(&app.state::<AppState>().fullscreen_detected);

    thread::spawn(move || {
        let mut last_text = String::new();
        let mut clipboard = Clipboard::new().ok();

        loop {
            thread::sleep(Duration::from_millis(1200));

            let active_game_mode = *manual_gm_clip.lock().unwrap()
                || (*auto_gm_clip.lock().unwrap() && *fs_clip.lock().unwrap());
            if active_game_mode {
                continue;
            }

            if clipboard.is_none() {
                clipboard = Clipboard::new().ok();
            }

            if let Some(cb) = clipboard.as_mut() {
                match cb.get_text() {
                    Ok(text) => {
                        let trimmed = text.trim();
                        if !trimmed.is_empty() && text != last_text {
                            last_text = text.clone();
                            let display = if text.chars().count() > 280 {
                                let truncated: String = text.chars().take(280).collect();
                                format!("{}…", truncated)
                            } else {
                                text
                            };

                        let mut id_guard = next_id.lock().unwrap();
                        let item = ClipboardItem {
                            id: *id_guard,
                            text: display,
                            timestamp: current_unix_secs(),
                        };
                        *id_guard += 1;
                        drop(id_guard);

                        if let Ok(mut list) = history.lock() {
                            if list.front().map(|i| &i.text) != Some(&item.text) {
                                list.push_front(item.clone());
                                while list.len() > MAX_CLIPBOARD_ITEMS {
                                    list.pop_back();
                                }
                                let _ = app_clip.emit("clipboard-updated", &item);
                            }
                        }
                        }
                    }
                    Err(_) => {
                        clipboard = None;
                    }
                }
            }
        }
    });
}

fn setup_tray(app: &AppHandle) -> tauri::Result<()> {
    let toggle_show = MenuItem::with_id(app, "toggle_show", "顯示 / 隱藏靈動島", true, None::<&str>)?;
    let game_mode = CheckMenuItem::with_id(
        app,
        "game_mode",
        "遊戲模式（暫停動畫與偵測）",
        true,
        false,
        None::<&str>,
    )?;
    let quit = MenuItem::with_id(app, "quit", "結束", true, None::<&str>)?;

    let menu = Menu::with_items(app, &[&toggle_show, &game_mode, &quit])?;

    let _tray = TrayIconBuilder::new()
        .menu(&menu)
        .tooltip("Dynamic Island")
        .on_menu_event(|app, event| match event.id.as_ref() {
            "toggle_show" => {
                if let Some(window) = app.get_webview_window("main") {
                    if window.is_visible().unwrap_or(false) {
                        let _ = window.hide();
                    } else {
                        let _ = window.show();
                    }
                }
            }
            "game_mode" => {
                let state = app.state::<AppState>();
                let next_paused = !*state.manual_game_mode.lock().unwrap();
                *state.manual_game_mode.lock().unwrap() = next_paused;
                let auto_enabled = *state.auto_game_mode.lock().unwrap();
                let fullscreen_detected = *state.fullscreen_detected.lock().unwrap();
                let active = next_paused || (auto_enabled && fullscreen_detected);
                apply_game_mode_visibility(app, active);
                let _ = app.emit(
                    "game-mode-changed",
                    GameModeStatus {
                        auto_enabled,
                        manual_paused: next_paused,
                        fullscreen_detected,
                        active,
                    },
                );
            }
            "quit" => {
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                let app = tray.app_handle();
                if let Some(window) = app.get_webview_window("main") {
                    if window.is_visible().unwrap_or(false) {
                        let _ = window.hide();
                    } else {
                        let _ = window.show();
                    }
                }
            }
        })
        .build(app)?;

    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .manage(AppState::default())
        .setup(|app| {
            center_window_top(app.handle());
            let _ = setup_tray(app.handle());
            start_background_watchers(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_battery_info,
            get_media_info,
            media_control,
            seek_media,
            set_island_expanded,
            get_clipboard_history,
            copy_to_clipboard,
            clear_clipboard_history,
            get_game_mode_status,
            set_auto_game_mode,
            set_manual_game_mode,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
