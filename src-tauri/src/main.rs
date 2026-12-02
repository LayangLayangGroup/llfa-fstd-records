// LLFA FSTD Records System - desktop shell.
// Hosts the FRS window (WebView2) and passes every command to the records core.
// The app makes no network connections.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use frs_core::App;
use serde_json::Value;
use std::sync::{Arc, Mutex};
use tauri::Manager;

type Shared = Arc<Mutex<App>>;

#[tauri::command]
async fn frs_call(state: tauri::State<'_, Shared>, cmd: String, args: Value) -> Result<Value, String> {
    let shared = state.inner().clone();
    // Work runs off the window thread so long jobs (backup, audit pack) never freeze the window.
    tauri::async_runtime::spawn_blocking(move || {
        let mut app = match shared.lock() {
            Ok(g) => g,
            Err(poisoned) => poisoned.into_inner(),
        };
        app.call(&cmd, &args)
    })
    .await
    .map_err(|e| format!("Internal error: {e}. Nothing was changed; please try again."))?
}

fn main() {
    tauri::Builder::default()
        // Only one FRS window at a time, so two copies never write to the records together.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_autostart::init(tauri_plugin_autostart::MacosLauncher::LaunchAgent, None))
        .setup(|app| {
            let dir = app.path().app_config_dir()?;
            std::fs::create_dir_all(&dir)?;
            app.manage::<Shared>(Arc::new(Mutex::new(App::new(dir))));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![frs_call])
        // Write the database copy into the Google Drive folders before the window closes.
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { .. } = event {
                if let Some(state) = window.try_state::<Shared>() {
                    let mut app = match state.lock() {
                        Ok(g) => g,
                        Err(p) => p.into_inner(),
                    };
                    let _ = app.call("flush", &Value::Null);
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running LLFA FSTD Records System");
}
