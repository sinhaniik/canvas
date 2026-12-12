use std::{
    fs, io,
    path::{Path, PathBuf},
    sync::Mutex,
};

use tauri::{AppHandle, Manager, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

static SETTINGS_WRITE: Mutex<()> = Mutex::new(());

fn settings_path(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_config_dir()
        .map(|directory| directory.join("vault.json"))
        .map_err(|error| format!("Could not locate vault settings: {error}"))
}

fn validate_vault(path: &Path) -> Result<String, String> {
    if !path.is_absolute() {
        return Err("The vault path must be absolute.".into());
    }

    fs::read_dir(path).map_err(|error| {
        format!("Could not open vault folder “{}”: {error}", path.display())
    })?;

    path.to_str()
        .map(str::to_owned)
        .ok_or_else(|| "The vault path must be valid UTF-8.".into())
}

fn remember_vault(settings: &Path, path: &str) -> Result<(), String> {
    let data = serde_json::to_vec(path).map_err(|error| error.to_string())?;
    let _write = SETTINGS_WRITE
        .lock()
        .map_err(|_| "Could not lock vault settings.")?;
    let temporary = settings.with_extension(format!("{}.tmp", std::process::id()));
    let result = (|| -> io::Result<()> {
        if let Some(directory) = settings.parent() {
            fs::create_dir_all(directory)?;
        }
        fs::write(&temporary, data)?;
        fs::rename(&temporary, settings)
    })();
    if let Err(error) = result {
        let _ = fs::remove_file(&temporary);
        return Err(format!("Could not remember the vault folder: {error}"));
    }
    Ok(())
}

#[tauri::command]
pub async fn restore_vault(app: AppHandle) -> Result<Option<String>, String> {
    let data = match fs::read(settings_path(&app)?) {
        Ok(data) => data,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(format!("Could not read vault settings: {error}")),
    };
    let path: PathBuf = serde_json::from_slice(&data)
        .map_err(|error| format!("Could not read the saved vault path: {error}"))?;
    validate_vault(&path).map(Some)
}

#[tauri::command]
pub async fn choose_vault(window: WebviewWindow) -> Result<Option<String>, String> {
    let app = window.app_handle();
    let Some(selection) = app
        .dialog()
        .file()
        .set_parent(&window)
        .set_title("Open Vault")
        .blocking_pick_folder()
    else {
        return Ok(None);
    };

    let path = selection
        .into_path()
        .map_err(|error| format!("Could not open the selected folder: {error}"))?;
    let vault = validate_vault(&path)?;
    remember_vault(&settings_path(app)?, &vault)?;
    Ok(Some(vault))
}
