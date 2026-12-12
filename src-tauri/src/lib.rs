mod vault;

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            vault::restore_vault,
            vault::choose_vault,
            vault::list_vault_directory,
            vault::read_drawing,
            vault::create_drawing,
            vault::remember_drawing,
            vault::restore_drawing
        ])
        .run(tauri::generate_context!())
        .expect("error while running Local Canvas");
}
