use tauri::{Manager, PhysicalPosition, PhysicalSize};

// The configured 1440×900 window overflows a 1080p laptop at 150% scaling (1280×720 logical, less
// the taskbar). When the window is bigger than the monitor's usable area, shrink it to fit and
// centre it there; a window that already fits keeps the OS's own placement.
fn fit_main_window(app: &tauri::App) {
  let Some(window) = app.get_webview_window("main") else {
    return;
  };
  let (Ok(Some(monitor)), Ok(size)) = (window.current_monitor(), window.outer_size()) else {
    return;
  };
  let area = monitor.work_area();
  let (max_w, max_h) = (area.size.width, area.size.height);
  if size.width <= max_w && size.height <= max_h {
    return;
  }
  let fitted = PhysicalSize::new(size.width.min(max_w), size.height.min(max_h));
  let x = area.position.x + ((max_w - fitted.width) / 2) as i32;
  let y = area.position.y + ((max_h - fitted.height) / 2) as i32;
  let _ = window.set_size(fitted);
  let _ = window.set_position(PhysicalPosition::new(x, y));
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  let context = tauri::generate_context!();
  // The in-app updater is dormant until tauri.conf.json carries `plugins.updater` (the public key
  // and the latest.json endpoint): the plugin refuses to start without it, which would stop the
  // app at launch. Until then Check for updates links to the releases page. See
  // docs/development.md → In-app updater.
  let updater_configured = context.config().plugins.0.contains_key("updater");
  let mut builder = tauri::Builder::default();
  // Two copies of the app would each save over the other's plan. macOS already brings the running
  // app forward; Windows starts a second one. Has to be the first plugin registered.
  #[cfg(windows)]
  {
    builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
      if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.set_focus();
      }
    }));
  }
  builder = builder
    .plugin(tauri_plugin_fs::init())
    .plugin(tauri_plugin_dialog::init())
    .plugin(tauri_plugin_opener::init());
  if updater_configured {
    builder = builder
      .plugin(tauri_plugin_updater::Builder::new().build())
      .plugin(tauri_plugin_process::init());
  }
  builder
    .setup(|app| {
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }
      fit_main_window(app);
      Ok(())
    })
    .run(context)
    .expect("error while running tauri application");
}
