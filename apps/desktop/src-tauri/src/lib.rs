use tauri::webview::{PermissionKind, PermissionResponse};
use tauri::WebviewWindowBuilder;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            // The window is made here (not from the config alone) to answer the webview's permission requests:
            // WebKitGTK refuses any request nobody answers, so "Use webcam" in Animate from video always failed on
            // Linux. The editor asks for the camera only when you click it; everything else keeps the default.
            let config = app
                .config()
                .app
                .windows
                .first()
                .cloned()
                .ok_or("no window in tauri.conf.json")?;
            WebviewWindowBuilder::from_config(app.handle(), &config)?
                .on_permission_request(|_, kind| match kind {
                    PermissionKind::Camera => PermissionResponse::Allow,
                    _ => PermissionResponse::Default,
                })
                .build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running OpenBone");
}
