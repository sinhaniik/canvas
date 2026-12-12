import { invoke } from "@tauri-apps/api/core";
import { TauriEvent } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useState } from "react";

type VaultEntry = {
  name: string;
  directory: boolean;
};

type DirectoryProps = {
  vault: string;
  directory: string;
  refresh: number;
};

function FolderRow({ name, vault, directory, refresh }: DirectoryProps & { name: string }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <li>
      <button
        type="button"
        className="vault-row vault-folder"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
        title={name}
      >
        <span className="vault-chevron" aria-hidden="true" />
        <span className="vault-icon folder-icon" aria-hidden="true" />
        <span className="vault-row-name">{name}</span>
      </button>
      {expanded && <DirectoryContents vault={vault} directory={directory} refresh={refresh} />}
    </li>
  );
}

function DirectoryContents({ vault, directory, refresh }: DirectoryProps) {
  const [entries, setEntries] = useState<VaultEntry[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    void invoke<VaultEntry[]>("list_vault_directory", { vault, directory }).then(
      (result) => {
        if (!active) return;
        setEntries(result);
        setError("");
      },
      (failure: unknown) => {
        if (!active) return;
        setEntries(null);
        setError(String(failure));
      },
    );
    return () => { active = false; };
  }, [vault, directory, refresh]);

  if (error) return <p className="vault-tree-status" role="alert">{error}</p>;
  if (!entries) return <p className="vault-tree-status" role="status">Loading folder…</p>;
  if (entries.length === 0) {
    return (
      <div className="vault-empty">
        <span className="vault-icon folder-icon" aria-hidden="true" />
        <p>No folders or drawings yet</p>
        {!directory && <p>Add an .excalidraw file to this vault to see it here.</p>}
      </div>
    );
  }

  return (
    <ul className="vault-tree" role="list">
      {entries.map(({ name, directory: isDirectory }) => (
        isDirectory ? (
          <FolderRow
            key={name}
            name={name}
            vault={vault}
            directory={directory ? `${directory}/${name}` : name}
            refresh={refresh}
          />
        ) : (
          <li key={name} className="vault-row vault-drawing" title={name}>
            <span className="vault-icon drawing-icon" aria-hidden="true" />
            <span className="vault-row-name">{name}</span>
          </li>
        )
      ))}
    </ul>
  );
}

export default function VaultSidebar({ vault, visible }: { vault: string; visible: boolean }) {
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    const unlisten = getCurrentWindow().listen(TauriEvent.WINDOW_FOCUS, () => {
      setRefresh((previous) => previous + 1);
    });
    void unlisten.catch((error: unknown) => {
      console.error("Could not listen for vault refresh on window focus", error);
    });
    return () => { void unlisten.then((stop) => stop(), () => {}); };
  }, []);

  return (
    <aside id="vault-sidebar" className="vault-sidebar" aria-label="Vault files" hidden={!visible}>
      <div className="vault-sidebar-header">
        <h2 title={vault}>
          <span className="vault-icon folder-icon" aria-hidden="true" />
          <span className="vault-row-name">{vault.split("/").filter(Boolean).pop() ?? "/"}</span>
        </h2>
        <button type="button" aria-label="Refresh vault files" title="Refresh vault files" onClick={() => setRefresh((previous) => previous + 1)}>
          <span aria-hidden="true">↻</span>
        </button>
      </div>
      <div className="vault-tree-scroll">
        <DirectoryContents vault={vault} directory="" refresh={refresh} />
      </div>
    </aside>
  );
}
