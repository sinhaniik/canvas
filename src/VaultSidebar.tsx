import { ChevronRight, Ellipsis, FilePlus2, Folder, FolderOpen, FolderPlus, Layers, PencilLine, RefreshCw } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { TauriEvent } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useState } from "react";
import OrganizeDialog, { type Item, type Organize } from "./OrganizeDialog";

type VaultEntry = {
  name: string;
  directory: boolean;
};

type DirectoryProps = {
  vault: string;
  directory: string;
  refresh: number;
  activeDrawing: string | null;
  busy: boolean;
  onOpenDrawing: (path: string) => void;
  onManage: (item: Item) => void;
};

function Actions({ item, tree }: { item: Item; tree: DirectoryProps }) {
  return (
    <button className="item-actions" disabled={tree.busy} title="File actions"
      aria-label={`Actions for ${item.path}`} onClick={() => tree.onManage(item)}><Ellipsis size={16} aria-hidden="true" /></button>
  );
}

function FolderRow({ name, ...contents }: DirectoryProps & { name: string }) {
  const [expanded, setExpanded] = useState(false);
  const { activeDrawing, directory } = contents;
  useEffect(() => {
    if (activeDrawing?.startsWith(`${directory}/`)) setExpanded(true);
  }, [activeDrawing, directory]);
  return (
    <li className="vault-item">
      <button
        type="button"
        className="vault-row vault-folder"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
        title={name}
      >
        <ChevronRight className="vault-chevron" aria-hidden="true" />
        {expanded ? <FolderOpen aria-hidden="true" /> : <Folder aria-hidden="true" />}
        <span className="vault-row-name">{name}</span>
      </button>
      <Actions item={{ path: directory, directory: true }} tree={contents} />
      {expanded && <DirectoryContents {...contents} />}
    </li>
  );
}

function DirectoryContents(props: DirectoryProps) {
  const { vault, directory, refresh, activeDrawing, busy, onOpenDrawing } = props;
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
        <FolderOpen aria-hidden="true" />
        <p>No folders or drawings yet</p>
        {!directory && <p>Create a drawing or add an .excalidraw file to this vault.</p>}
      </div>
    );
  }

  return (
    <ul className="vault-tree" role="list">
      {entries.map(({ name, directory: isDirectory }) => {
        const path = directory ? `${directory}/${name}` : name;
        return isDirectory ? (
          <FolderRow
            {...props}
            key={name}
            name={name}
            directory={path}
          />
        ) : (
          <li key={name} className="vault-item">
            <button
              type="button"
              className="vault-row vault-drawing"
              aria-current={path === activeDrawing ? "true" : undefined}
              title={name}
              disabled={busy}
              onClick={() => onOpenDrawing(path)}
            >
              <PencilLine aria-hidden="true" />
              <span className="vault-row-name">{name}</span>
            </button>
            <Actions item={{ path, directory: false }} tree={props} />
          </li>
        );
      })}
    </ul>
  );
}

type SidebarProps = Pick<DirectoryProps, "vault" | "activeDrawing" | "busy" | "onOpenDrawing"> & {
  visible: boolean;
  revision: number;
  onNewDrawing: () => void;
  organize: Organize;
};

export default function VaultSidebar({ visible, revision, onNewDrawing, organize, ...tree }: SidebarProps) {
  const { vault, busy } = tree;
  const [refresh, setRefresh] = useState(0);
  const [item, setItem] = useState<Item | null>(null);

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
          <Layers aria-hidden="true" />
          <span className="vault-row-name">{vault.split("/").filter(Boolean).pop() ?? "/"}</span>
        </h2>
        <button type="button" aria-label="New folder" title="New folder" disabled={busy}
          onClick={() => setItem({ path: "", directory: true })}>
          <FolderPlus aria-hidden="true" />
        </button>
        <button type="button" aria-label="New drawing" title="New drawing" disabled={busy} onClick={onNewDrawing}>
          <FilePlus2 aria-hidden="true" />
        </button>
        <button type="button" aria-label="Refresh vault files" title="Refresh vault files" onClick={() => setRefresh((previous) => previous + 1)}>
          <RefreshCw aria-hidden="true" />
        </button>
      </div>
      <div className="vault-tree-scroll">
        <DirectoryContents {...tree} onManage={setItem} directory="" refresh={refresh + revision} />
      </div>
      {item && <OrganizeDialog vault={vault} item={item} organize={organize} close={() => setItem(null)} />}
    </aside>
  );
}
