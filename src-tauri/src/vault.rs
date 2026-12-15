use std::{
    fs, io,
    io::Write,
    path::{Component, Path, PathBuf},
    sync::{Mutex, atomic::{AtomicU64, Ordering}},
};

use cap_std::{ambient_authority, fs::{Dir, OpenOptions}};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

static SETTINGS_WRITE: Mutex<()> = Mutex::new(());
static DRAWING_WRITE: Mutex<()> = Mutex::new(());
static SAVE_SEQUENCE: AtomicU64 = AtomicU64::new(0);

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

fn content_revision(contents: &str) -> String {
    hex::encode(Sha256::digest(contents.as_bytes()))
}

#[derive(Serialize)]
pub struct DrawingFile {
    contents: String,
    revision: String,
}

#[tauri::command]
pub async fn read_drawing(app: AppHandle, vault: String, path: PathBuf) -> Result<DrawingFile, String> {
    let root = open_drawing_vault(&app, &vault)?;
    let contents = open_drawing_file(&root, &path)
        .map_err(|error| format!("Could not open “{}”: {error}", path.display()))?;
    validate_scene(&contents)?;
    Ok(DrawingFile { revision: content_revision(&contents), contents })
}

#[derive(Serialize)]
pub struct CreatedDrawing {
    path: String,
    revision: String,
}

#[tauri::command]
pub async fn create_drawing(
    app: AppHandle, vault: String, parent: PathBuf, name: String,
) -> Result<CreatedDrawing, String> {
    let _write = DRAWING_WRITE.lock().map_err(|_| "Could not lock vault operations.")?;
    let root = open_drawing_vault(&app, &vault)?;
    create_in_folder(&root, &parent, &name)
}

fn create_in_folder(root: &Dir, parent: &Path, name: &str) -> Result<CreatedDrawing, String> {
    let directory = folder(root, parent)?;
    let filename = create_drawing_file(&directory, name)?;
    let path = parent.join(filename).to_string_lossy().into_owned();
    Ok(CreatedDrawing { path, revision: content_revision(EMPTY_DRAWING) })
}

fn validate_scene(contents: &str) -> Result<(), String> {
    let data: serde_json::Value = serde_json::from_str(contents)
        .map_err(|error| format!("Invalid drawing JSON: {error}"))?;
    if data["type"] != "excalidraw" || !data["elements"].is_array() {
        return Err("The file does not contain an Excalidraw drawing.".into());
    }
    Ok(())
}

#[derive(Serialize)]
pub struct SaveResult {
    revision: String,
    conflict: Option<PathBuf>,
}

fn publish_conflict(directory: &Dir, path: &Path, temporary: &str) -> io::Result<PathBuf> {
    let stem = path.file_stem().and_then(|name| name.to_str()).unwrap_or("Drawing");
    let stem = &stem[..stem.floor_char_boundary(210)];
    for number in 1.. {
        let name = format!("{stem} (conflict {number}).excalidraw");
        match rustix::fs::renameat_with(
            directory, temporary, directory, &name, rustix::fs::RenameFlags::NOREPLACE,
        ) {
            Ok(()) => return Ok(path.with_file_name(name)),
            Err(rustix::io::Errno::EXIST) => continue,
            Err(error) => return Err(error.into()),
        }
    }
    unreachable!()
}

fn save_drawing_file(
    root: &Dir,
    path: &Path,
    expected_revision: &str,
    contents: &str,
) -> Result<SaveResult, String> {
    validate_drawing(path)?;
    validate_scene(contents)?;
    let name = path.file_name().ok_or("The drawing has no filename.")?;
    let directory = folder(root, path.parent().ok_or("Missing drawing folder.")?)?;
    let disk_revision = || -> Result<Option<String>, String> {
        match directory.symlink_metadata(name) {
            Ok(metadata) if metadata.is_file() => {}
            Ok(_) => return Err("The drawing is no longer a regular file.".into()),
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(error) => return Err(format!("Could not check the drawing: {error}")),
        }
        directory.read(name)
            .map(|bytes| Some(hex::encode(Sha256::digest(bytes))))
            .map_err(|error| format!("Could not verify the drawing: {error}"))
    };
    let revision = content_revision(contents);
    let disk = disk_revision()?;
    if disk.as_ref() == Some(&revision) {
        return Ok(SaveResult { revision, conflict: None });
    }
    let changed = disk.as_deref() != Some(expected_revision);
    let permissions = if changed {
        None
    } else {
        let permissions = directory.symlink_metadata(name)
            .map_err(|error| format!("Could not read drawing permissions: {error}"))?
            .permissions();
        if permissions.readonly() {
            return Err("The drawing is read-only. Export your edits or retry after restoring access.".into());
        }
        Some(permissions)
    };

    let sequence = SAVE_SEQUENCE.fetch_add(1, Ordering::Relaxed);
    let temporary = format!(".local-canvas-save-{}-{sequence}.tmp", std::process::id());
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    let mut file = directory.open_with(&temporary, &options)
        .map_err(|error| format!("Could not start an atomic save: {error}"))?;
    let recovery = |error: &dyn std::fmt::Display| {
        format!("{error} A temporary file was retained as “{temporary}”.")
    };
    if let Some(permissions) = permissions {
        file.set_permissions(permissions).map_err(|error| recovery(&error))?;
    }
    file.write_all(contents.as_bytes())
        .and_then(|_| file.sync_all())
        .map_err(|error| recovery(&error))?;
    drop(file);
    let conflict = if changed || disk_revision().map_err(|e| recovery(&e))? != disk {
        Some(publish_conflict(&directory, path, &temporary).map_err(|e| recovery(&e))?)
    } else {
        directory.rename(&temporary, &directory, name).map_err(|error| recovery(&error))?;
        None
    };
    Ok(SaveResult { revision, conflict })
}

#[tauri::command]
pub async fn save_drawing(
    app: AppHandle,
    vault: String,
    path: PathBuf,
    expected_revision: String,
    contents: String,
) -> Result<SaveResult, String> {
    let _write = DRAWING_WRITE.lock().map_err(|_| "Could not lock drawing saves.")?;
    let root = open_drawing_vault(&app, &vault)?;
    save_drawing_file(&root, &path, &expected_revision, &contents)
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
    if !path.is_empty() {
        validate_drawing(Path::new(&path))?;
    }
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
    Ok((drawing.vault == vault && !drawing.path.is_empty()).then_some(drawing.path))
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Operation {
    Folder { parent: PathBuf, name: String },
    Rename { name: String },
    Move { parent: PathBuf },
    Trash,
}

fn folder(root: &Dir, path: &Path) -> Result<Dir, String> {
    let mut current = root.try_clone().map_err(|e| e.to_string())?;
    for part in path.components() {
        let Component::Normal(name) = part else {
            return Err("Choose a folder within this vault.".into());
        };
        if !current.symlink_metadata(name).map_err(|e| e.to_string())?.is_dir() {
            return Err("Choose a regular folder inside the vault.".into());
        }
        current = current.open_dir(name).map_err(|e| e.to_string())?;
    }
    Ok(current)
}

fn item_name(name: &str) -> Result<&str, String> {
    let name = name.trim();
    if matches!(name, "" | "." | "..") || name.contains(['/', '\\', '\0']) {
        return Err("Enter a name without path separators.".into());
    }
    Ok(name)
}

fn operation_error(error: io::Error) -> String {
    if error.kind() == io::ErrorKind::AlreadyExists {
        "An item with that name already exists.".into()
    } else {
        error.to_string()
    }
}

#[tauri::command]
pub async fn organize(
    app: AppHandle,
    vault: String,
    path: PathBuf,
    directory: bool,
    operation: Operation,
) -> Result<Option<PathBuf>, String> {
    let _write = DRAWING_WRITE.lock().map_err(|_| "Could not lock vault operations.")?;
    let root = open_drawing_vault(&app, &vault)?;
    organize_item(&root, &vault, path, directory, operation)
}

fn organize_item(
    root: &Dir, vault: &str, path: PathBuf, directory: bool, operation: Operation,
) -> Result<Option<PathBuf>, String> {
    if let Operation::Folder { parent, name } = &operation {
        let name = item_name(name)?;
        folder(&root, parent)?.create_dir(name).map_err(operation_error)?;
        return Ok(Some(parent.join(name)));
    }
    let parent = path.parent().ok_or("Select a vault item.")?;
    let name = path.file_name().ok_or("Select a vault item.")?;
    let source = folder(&root, parent)?;
    let metadata = source.symlink_metadata(name).map_err(|e| e.to_string())?;
    if !directory {
        validate_drawing(&path)?;
    }
    if (directory && !metadata.is_dir()) || (!directory && !metadata.is_file()) {
        return Err("This item changed. Refresh the sidebar and try again.".into());
    }
    let target = match operation {
        Operation::Rename { name } => {
            let mut renamed = item_name(&name)?.to_owned();
            if !directory && !renamed.to_ascii_lowercase().ends_with(".excalidraw") {
                renamed.push_str(".excalidraw");
            }
            let destination = parent.join(renamed);
            if !directory {
                validate_drawing(&destination)?;
            }
            destination
        }
        Operation::Move { parent } => {
            if directory && parent.starts_with(&path) {
                return Err("A folder cannot move inside itself.".into());
            }
            parent.join(name)
        }
        Operation::Trash => {
            use objc2_foundation::{NSFileManager, NSURL};
            let base = Path::new(&vault).canonicalize().map_err(|e| e.to_string())?;
            let target = base.join(&path).canonicalize().map_err(|e| e.to_string())?;
            if target == base || !target.starts_with(&base) {
                return Err("The item is outside the vault.".into());
            }
            let url = NSURL::from_file_path(target).ok_or("Invalid Trash path.")?;
            NSFileManager::defaultManager()
                .trashItemAtURL_resultingItemURL_error(&url, None)
                .map_err(|error| error.to_string())?;
            return Ok(None);
        }
        Operation::Folder { .. } => unreachable!(),
    };
    if path == target {
        return Ok(Some(target));
    }
    let destination = folder(&root, target.parent().ok_or("Invalid destination.")?)?;
    rustix::fs::renameat_with(
        &source, name, &destination, target.file_name().ok_or("Invalid name.")?,
        rustix::fs::RenameFlags::NOREPLACE,
    ).map_err(|error| operation_error(error.into()))?;
    Ok(Some(target))
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::{
        os::unix::fs::symlink,
        time::{SystemTime, UNIX_EPOCH},
    };

    struct Fixture(PathBuf);
    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn fixture() -> io::Result<Fixture> {
        static NEXT_FIXTURE: AtomicU64 = AtomicU64::new(0);
        let id = NEXT_FIXTURE.fetch_add(1, Ordering::Relaxed);
        let unique = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let directory = std::env::temp_dir().join(format!(
            "localcanvas-vault-{}-{unique}-{id}", std::process::id()
        ));
        fs::create_dir(&directory)?;
        Ok(Fixture(directory))
    }

    #[test]
    fn nested_items_can_be_created_edited_renamed_and_moved() -> io::Result<()> {
        let fixture = fixture()?;
        let root = Dir::open_ambient_dir(&fixture.0, ambient_authority())?;
        let apply = |path: &str, directory, operation| {
            organize_item(&root, fixture.0.to_str().unwrap(), path.into(), directory, operation)
        };
        for (parent, name) in [("", "Design"), ("Design", "Ideas")] {
            apply(parent, true, Operation::Folder { parent: parent.into(), name: name.into() }).unwrap();
        }
        let parent = Path::new("Design/Ideas");
        let board = create_in_folder(&root, parent, "Draft").unwrap();
        assert_eq!(board.path, "Design/Ideas/Draft.excalidraw");
        assert!(create_in_folder(&root, parent, "Draft").is_err());
        assert!(create_in_folder(&root, Path::new("../"), "Outside").is_err());
        let edited = format!("{EMPTY_DRAWING}\n");
        save_drawing_file(&root, Path::new(&board.path), &board.revision, &edited).unwrap();
        apply(&board.path, false, Operation::Rename { name: "Board".into() }).unwrap();
        apply("Design/Ideas", true, Operation::Rename { name: "Work".into() }).unwrap();
        assert!(apply("Design", true, Operation::Move { parent: "Design/Work".into() }).is_err());
        apply("Design/Work", true, Operation::Move { parent: "".into() }).unwrap();
        apply("Work/Board.excalidraw", false, Operation::Move { parent: "Design".into() }).unwrap();
        assert_eq!(root.read_to_string("Design/Board.excalidraw")?, edited);
        Ok(())
    }

    #[test]
    fn creates_and_reopens_drawings_without_overwriting_existing_files() -> io::Result<()> {
        let fixture = fixture()?;
        let root = Dir::open_ambient_dir(&fixture.0, ambient_authority())?;
        for invalid in ["", "  ", ".", "..", ".excalidraw", "../Board", "Nested/Board"] {
            assert!(create_drawing_file(&root, invalid).is_err());
        }
        let name = create_drawing_file(&root, "  My Board  ").unwrap();
        assert_eq!(name, "My Board.excalidraw");
        let path = Path::new(&name);
        let original = open_drawing_file(&root, path).unwrap();
        validate_scene(&original).unwrap();
        let edits = r#"{"type":"excalidraw","elements":[],"appState":{"gridSize":40}}"#;
        let saved = save_drawing_file(&root, path, &content_revision(&original), edits).unwrap();
        assert!(saved.conflict.is_none());
        assert_eq!(saved.revision, content_revision(edits));
        assert!(create_drawing_file(&root, "My Board").is_err());
        assert!(create_drawing_file(&root, &name).is_err());
        assert_eq!(open_drawing_file(&root, path).unwrap(), edits);
        assert_eq!(root.entries()?.count(), 1);
        Ok(())
    }

    #[test]
    fn failed_saves_leave_the_original_available_for_retry() -> io::Result<()> {
        let fixture = fixture()?;
        let root = Dir::open_ambient_dir(&fixture.0, ambient_authority())?;
        let path = Path::new("Board.excalidraw");
        root.write(path, EMPTY_DRAWING)?;
        let revision = content_revision(EMPTY_DRAWING);
        for invalid in ["broken", "{}", r#"{"type":"excalidraw","elements":null}"#] {
            assert!(save_drawing_file(&root, path, &revision, invalid).is_err());
        }
        let original = root.metadata(path)?.permissions();
        let mut locked = original.clone();
        locked.set_readonly(true);
        root.set_permissions(path, locked)?;
        let edits = format!("{EMPTY_DRAWING}\n");
        let error = save_drawing_file(&root, path, &revision, &edits).err().unwrap();
        assert!(error.contains("read-only"));
        assert_eq!(root.read_to_string(path)?, EMPTY_DRAWING);
        assert_eq!(root.entries()?.count(), 1);
        root.set_permissions(path, original)?;
        let retry = save_drawing_file(&root, path, &revision, &edits).unwrap();
        assert!(retry.conflict.is_none());
        assert_eq!(root.read_to_string(path)?, edits);
        Ok(())
    }

    #[test]
    fn preserves_external_edits_and_recovers_missing_drawings() -> io::Result<()> {
        let fixture = fixture()?;
        let root = Dir::open_ambient_dir(&fixture.0, ambient_authority())?;
        root.create_dir("Nested")?;
        let path = Path::new("Nested/Board.excalidraw");
        let first = Path::new("Nested/Board (conflict 1).excalidraw");
        root.write(path, "external data")?;
        root.write(first, "previous conflict")?;
        let revision = content_revision(EMPTY_DRAWING);
        let edits = EMPTY_DRAWING.replace("Local Canvas", "local edits");
        assert!(save_drawing_file(&root, path, &revision, "invalid").is_err());
        let saved = save_drawing_file(&root, path, &revision, &edits).unwrap();
        let copy = saved.conflict.unwrap();
        assert_eq!(copy, Path::new("Nested/Board (conflict 2).excalidraw"));
        assert_eq!(root.read_to_string(&copy)?, edits);
        assert_eq!(root.read_to_string(path)?, "external data");
        assert_eq!(root.read_to_string(first)?, "previous conflict");
        let next = save_drawing_file(&root, &copy, &saved.revision, EMPTY_DRAWING).unwrap();
        assert!(next.conflict.is_none());
        assert_eq!(root.read_to_string(&copy)?, EMPTY_DRAWING);
        let missing = Path::new("Nested/Missing.excalidraw");
        let recovered = save_drawing_file(&root, missing, &revision, &edits).unwrap();
        assert_eq!(root.read_to_string(recovered.conflict.unwrap())?, edits);
        assert!(!root.exists(missing));
        Ok(())
    }

    #[test]
    fn lists_drawings_and_folders_within_the_vault() -> io::Result<()> {
        let fixture = fixture()?;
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
