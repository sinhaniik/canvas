mod vault;

use tauri::{AppHandle, Emitter, Manager, RunEvent, WindowEvent};

const SAFE_QUIT_EVENT: &str = "request-safe-quit";

#[cfg(target_os = "macos")]
fn workspace_menu(app: &AppHandle) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    use tauri::menu::{Menu, MenuItem, MenuItemKind};

    let menu = Menu::default(app)?;
    if let Some(MenuItemKind::Submenu(application)) = menu.items()?.first() {
        if let Some(last) = application.items()?.last() {
            application.remove(last)?;
        }
        application.append(&MenuItem::with_id(
            app, "safe-quit", "Quit Local Canvas", true, Some("CmdOrCtrl+Q"),
        )?)?;
    }
    Ok(menu)
}

#[tauri::command]
fn finish_quit(app: AppHandle) {
    app.exit(0);
}

pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(target_os = "macos")]
    let builder = builder.menu(workspace_menu);

    builder
        .plugin(tauri_plugin_dialog::init())
        .on_menu_event(|app, event| {
            if event.id() == "safe-quit" {
                let _ = app.emit(SAFE_QUIT_EVENT, ());
            }
        })
        .invoke_handler(tauri::generate_handler![
            vault::restore_vault,
            vault::choose_vault,
            vault::list_vault_directory,
            vault::read_drawing,
            vault::create_drawing,
            vault::save_drawing,
            vault::organize,
            vault::remember_drawing,
            vault::restore_drawing,
            finish_quit
        ])
        .build(tauri::generate_context!())
        .expect("error while building Local Canvas")
        .run(|app, event| match event {
            RunEvent::WindowEvent { label, event: WindowEvent::CloseRequested { api, .. }, .. }
                if label == "main" =>
            {
                api.prevent_close();
                let _ = app.emit(SAFE_QUIT_EVENT, ());
            }
            RunEvent::ExitRequested { code: None, api, .. }
                if app.get_webview_window("main").is_some() =>
            {
                api.prevent_exit();
                let _ = app.emit(SAFE_QUIT_EVENT, ());
            }
            _ => {}
        });
}
