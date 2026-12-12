use std::{
    fs, io,
    io::Write,
    path::{Component, Path, PathBuf},
    sync::Mutex,
};

use cap_std::{ambient_authority, fs::{Dir, OpenOptions}};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

static SETTINGS_WRITE: Mutex<()> = Mutex::new(());

fn settings_path(app: &AppHandle, filename: &str) -> Result<PathBuf, String> {
    app.path()
        .app_config_dir()
        .map(|directory| directory.join(filename))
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

fn write_setting(settings: &Path, value: &impl Serialize) -> Result<(), String> {
    let data = serde_json::to_vec(value).map_err(|error| error.to_string())?;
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
        return Err(format!("Could not save workspace settings: {error}"));
    }
    Ok(())
}

fn saved_vault_path(app: &AppHandle) -> Result<Option<PathBuf>, String> {
    let data = match fs::read(settings_path(app, "vault.json")?) {
        Ok(data) => data,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(format!("Could not read vault settings: {error}")),
    };
    serde_json::from_slice(&data)
        .map(Some)
        .map_err(|error| format!("Could not read the saved vault path: {error}"))
}

#[tauri::command]
pub async fn restore_vault(app: AppHandle) -> Result<Option<String>, String> {
    saved_vault_path(&app)?
        .as_deref()
        .map(validate_vault)
        .transpose()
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
    write_setting(&settings_path(app, "vault.json")?, &vault)?;
    Ok(Some(vault))
}

#[derive(Serialize)]
pub struct VaultEntry {
    name: String,
    directory: bool,
}

fn list_directory(vault: &Path, relative: &Path) -> io::Result<Vec<VaultEntry>> {
    if !vault.is_absolute()
        || relative
            .components()
            .any(|part| !matches!(part, Component::Normal(_)))
    {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Invalid vault path",
        ));
    }

    let root = Dir::open_ambient_dir(vault, ambient_authority())?;
    let children = if relative.as_os_str().is_empty() {
        root.entries()?
    } else {
        root.read_dir(relative)?
    };

    let mut entries = Vec::new();
    for entry in children {
        let entry = entry?;
        let kind = match entry.file_type() {
            Ok(kind) => kind,
            Err(error) if error.kind() == io::ErrorKind::NotFound => continue,
            Err(error) => return Err(error),
        };
        let Ok(name) = entry.file_name().into_string() else {
            continue;
        };
        let drawing = kind.is_file()
            && Path::new(&name)
                .extension()
                .is_some_and(|extension| extension.eq_ignore_ascii_case("excalidraw"));
        if kind.is_dir() || drawing {
            entries.push(VaultEntry {
                name,
                directory: kind.is_dir(),
            });
        }
    }
    entries.sort_by_cached_key(|entry| {
        (!entry.directory, entry.name.to_lowercase(), entry.name.clone())
    });
    Ok(entries)
}

#[tauri::command]
pub async fn list_vault_directory(
    app: AppHandle,
    vault: String,
    directory: PathBuf,
) -> Result<Vec<VaultEntry>, String> {
    let root = current_vault(&app, &vault)?;
    list_directory(&root, &directory)
        .map_err(|error| format!("Could not list the vault folder: {error}"))
}

fn current_vault(app: &AppHandle, vault: &str) -> Result<PathBuf, String> {
    let root = saved_vault_path(app)?.ok_or("Open a vault first.")?;
    if root != Path::new(&vault) {
        return Err("The selected vault changed. Refresh the vault sidebar.".into());
    }
    if !root.is_absolute() {
        return Err("The vault path must be absolute.".into());
    }
    Ok(root)
}

const EMPTY_DRAWING: &str = r#"{"type":"excalidraw","version":2,"source":"Local Canvas","elements":[],"appState":{},"files":{}}"#;

fn validate_drawing(path: &Path) -> Result<(), String> {
    if !path.components().all(|part| matches!(part, Component::Normal(_)))
        || !path.extension().is_some_and(|extension| extension.eq_ignore_ascii_case("excalidraw"))
    {
        return Err("Choose an .excalidraw file inside the vault.".into());
    }
    Ok(())
}

fn open_drawing_file(root: &Dir, path: &Path) -> Result<String, String> {
    validate_drawing(path)?;
    let metadata = root.symlink_metadata(path).map_err(|error| error.to_string())?;
    if !metadata.is_file() {
        return Err("The drawing must be a regular file.".into());
    }
    root.read_to_string(path).map_err(|error| error.to_string())
}

fn create_drawing_file(root: &Dir, name: &str) -> Result<String, String> {
    let name = name.trim();
    if name.is_empty() || matches!(name, "." | "..")
        || name.contains(['/', '\\', '\0'])
        || name.eq_ignore_ascii_case(".excalidraw")
    {
        return Err("Enter a drawing name without path separators.".into());
    }
    let path = if Path::new(name).extension().is_some_and(|extension| extension.eq_ignore_ascii_case("excalidraw")) {
        name.to_owned()
    } else {
        format!("{name}.excalidraw")
    };
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    let mut file = root.open_with(&path, &options).map_err(|error| {
        if error.kind() == io::ErrorKind::AlreadyExists {
            format!("A file named “{path}” already exists.")
        } else {
            format!("Could not create the drawing: {error}")
        }
    })?;
    file.write_all(EMPTY_DRAWING.as_bytes())
        .map_err(|error| format!("Could not write the new drawing: {error}"))?;
    Ok(path)
}

#[tauri::command]
pub async fn read_drawing(app: AppHandle, vault: String, path: PathBuf) -> Result<String, String> {
    let root = open_drawing_vault(&app, &vault)?;
    open_drawing_file(&root, &path)
        .map_err(|error| format!("Could not open “{}”: {error}", path.display()))
}

#[tauri::command]
pub async fn create_drawing(app: AppHandle, vault: String, name: String) -> Result<String, String> {
    create_drawing_file(&open_drawing_vault(&app, &vault)?, &name)
}

fn open_drawing_vault(app: &AppHandle, vault: &str) -> Result<Dir, String> {
    Dir::open_ambient_dir(current_vault(app, vault)?, ambient_authority())
        .map_err(|error| format!("Could not open the vault: {error}"))
}

#[derive(Deserialize, Serialize)]
struct LastDrawing {
    vault: String,
    path: String,
}

#[tauri::command]
pub async fn remember_drawing(app: AppHandle, vault: String, path: String) -> Result<(), String> {
    current_vault(&app, &vault)?;
    validate_drawing(Path::new(&path))?;
    write_setting(
        &settings_path(&app, "drawing.json")?,
        &LastDrawing { vault, path },
    )
}

#[tauri::command]
pub async fn restore_drawing(app: AppHandle, vault: String) -> Result<Option<String>, String> {
    current_vault(&app, &vault)?;
    let data = match fs::read(settings_path(&app, "drawing.json")?) {
        Ok(data) => data,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(format!("Could not read the last drawing: {error}")),
    };
    let drawing: LastDrawing = serde_json::from_slice(&data)
        .map_err(|error| format!("Could not read the last drawing: {error}"))?;
    Ok((drawing.vault == vault).then_some(drawing.path))
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::{
        os::unix::fs::symlink,
        time::{SystemTime, UNIX_EPOCH},
    };

    #[test]
    fn lists_drawings_and_folders_within_the_vault() -> io::Result<()> {
        struct Fixture(PathBuf);
        impl Drop for Fixture {
            fn drop(&mut self) {
                let _ = fs::remove_dir_all(&self.0);
            }
        }

        let unique = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let directory = std::env::temp_dir().join(format!("localcanvas-vault-{unique}"));
        fs::create_dir(&directory)?;
        let fixture = Fixture(directory);
        let vault = fixture.0.join("Vault");
        let outside = fixture.0.join("Outside");
        fs::create_dir_all(vault.join("Nested Folder"))?;
        fs::create_dir(&outside)?;
        fs::write(vault.join("Zebra.excalidraw"), "")?;
        fs::write(vault.join("alpha.EXCALIDRAW"), "")?;
        fs::write(vault.join("ignore.txt"), "")?;
        fs::write(vault.join("Nested Folder/Board.excalidraw"), "")?;
        fs::write(outside.join("External.excalidraw"), "")?;
        symlink("../Outside", vault.join("External Folder"))?;
        symlink(outside.join("External.excalidraw"), vault.join("Link.excalidraw"))?;

        let entries = list_directory(&vault, Path::new(""))?;
        assert_eq!(
            entries
                .iter()
                .map(|entry| (entry.name.as_str(), entry.directory))
                .collect::<Vec<_>>(),
            [("Nested Folder", true), ("alpha.EXCALIDRAW", false), ("Zebra.excalidraw", false)]
        );
        let children = list_directory(&vault, Path::new("Nested Folder"))?;
        assert_eq!(children.len(), 1);
        assert_eq!(children[0].name, "Board.excalidraw");
        assert!(list_directory(&vault, &outside).is_err());
        assert!(list_directory(&vault, Path::new("../Outside")).is_err());
        assert!(list_directory(&vault, Path::new("External Folder")).is_err());
        Ok(())
    }
}
