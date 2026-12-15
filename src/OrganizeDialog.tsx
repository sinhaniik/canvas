import { ArrowUp, FilePlus2, Folder, FolderInput, FolderPlus, Pencil, Trash2 } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";

export type Item = { path: string; directory: boolean };
export type Operation =
  | { kind: "folder"; parent: string; name: string }
  | { kind: "rename"; name: string }
  | { kind: "move"; parent: string }
  | { kind: "trash" };

export type Organize = (item: Item, operation: Operation) => Promise<string | null>;

type Props = {
  vault: string;
  item: Item;
  organize: Organize;
  newFile: () => void;
  close: () => void;
};

function parentOf(path: string) {
  return path.substring(0, path.lastIndexOf("/"));
}

const labels = { folder: "New folder", rename: "Rename", move: "Move", trash: "Move to Trash" };

export default function OrganizeDialog({ vault, item, organize, newFile, close }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [kind, setKind] = useState<Operation["kind"] | null>(item.path ? null : "folder");
  const [parent, setParent] = useState("");
  const [folders, setFolders] = useState<string[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const name = item.path.split("/").pop() ?? "";

  useEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => {
    if (kind !== "move") return;
    let active = true;
    setFolders(null);
    setError("");
    void invoke<{ directory: boolean; name: string }[]>("list_vault_directory", { vault, directory: parent })
      .then((entries) => {
        if (active) setFolders(entries.filter((entry) => entry.directory).map((entry) => entry.name));
      })
      .catch((failure: unknown) => { if (active) setError(String(failure)); });
    return () => { active = false; };
  }, [kind, parent, vault]);

  async function submit(operation: Operation) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await organize(item, operation);
      close();
    } catch (failure) {
      setError(String(failure));
      setBusy(false);
    }
  }

  return (
    <dialog ref={dialog} className="drawing-dialog organize" aria-labelledby="organize-title"
      onCancel={(event) => { event.preventDefault(); if (!busy) close(); }}>
      <header>
        <h2 id="organize-title">
          {kind === "folder" && <FolderPlus aria-hidden="true" />}
          {kind ? labels[kind] : name}
        </h2>
        {kind && <p>{kind === "folder" ? item.path || "Vault root" : item.path}</p>}
      </header>
      {!kind && (
        <div className="organize-options">
          {item.directory && <button onClick={newFile}><FilePlus2 aria-hidden="true" />New file</button>}
          {item.directory && <button onClick={() => setKind("folder")}><FolderPlus aria-hidden="true" />New folder</button>}
          <button onClick={() => setKind("rename")}><Pencil aria-hidden="true" />Rename</button>
          <button onClick={() => setKind("move")}><FolderInput aria-hidden="true" />Move…</button>
          <button onClick={() => setKind("trash")}><Trash2 aria-hidden="true" />Move to Trash…</button>
        </div>
      )}
      {(kind === "folder" || kind === "rename") && (
        <form id="organize-name" onSubmit={(event) => {
          event.preventDefault();
          const value = String(new FormData(event.currentTarget).get("name"));
          void submit(kind === "folder"
            ? { kind, parent: item.path, name: value }
            : { kind, name: value });
        }}>
          <input name="name" aria-label={kind === "folder" ? "Folder name" : "Name"}
            placeholder={kind === "folder" ? "Folder name" : "Name"} autoFocus required disabled={busy}
            defaultValue={kind === "rename" ? name : ""} onFocus={(event) => event.target.select()} />
        </form>
      )}
      {kind === "move" && (
        <>
          <p>Destination · {parent || "Vault root"}</p>
          <div className="organize-options">
            {parent && <button disabled={busy} onClick={() => setParent(parentOf(parent))}><ArrowUp aria-hidden="true" />Parent folder</button>}
            {folders?.map((folder) => {
              const path = parent ? `${parent}/${folder}` : folder;
              return path !== item.path && (
                <button key={path} disabled={busy} onClick={() => setParent(path)}><Folder aria-hidden="true" />{folder}</button>
              );
            })}
          </div>
        </>
      )}
      {kind === "trash" && (
        <p>{item.directory ? "Move this folder and all its contents to macOS Trash?" : "Move this drawing to macOS Trash?"}</p>
      )}
      {error && <p role="alert" className="vault-error">{error}</p>}
      <div className="drawing-dialog-actions">
        <button type="button" disabled={busy} onClick={close}>Cancel</button>
        {(kind === "folder" || kind === "rename") && (
          <button type="submit" form="organize-name" disabled={busy}>{kind === "folder" ? "Create" : "Rename"}</button>
        )}
        {kind === "move" && (
          <button className="primary" disabled={busy || !folders || parent === parentOf(item.path)}
            onClick={() => void submit({ kind, parent })}>Move here</button>
        )}
        {kind === "trash" && (
          <button className="destructive" disabled={busy} onClick={() => void submit({ kind })}>Move to Trash</button>
        )}
      </div>
    </dialog>
  );
}
