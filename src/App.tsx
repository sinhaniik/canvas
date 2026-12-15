import {
  Excalidraw, getNonDeletedElements, hashElementsVersion, loadFromBlob, MainMenu, WelcomeScreen,
} from "@excalidraw/excalidraw";
import type {
  ExcalidrawImperativeAPI, ExcalidrawInitialDataState, LibraryItems,
} from "@excalidraw/excalidraw/types";
import { CircleAlert, CircleCheck, FolderOpen, PanelLeft, Save } from "lucide-react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useRef, useState, type FormEvent } from "react";
import VaultSidebar from "./VaultSidebar";
import type { Organize } from "./OrganizeDialog";
import { useAutosave } from "./useAutosave";
import "@excalidraw/excalidraw/index.css";
import "./App.css";

const initialData = {
  appState: {
    theme: window.matchMedia("(prefers-color-scheme: dark)").matches
      ? ("dark" as const)
      : ("light" as const),
  },
};

type Drawing = {
  vault: string;
  path: string;
  revision: string;
  data: ExcalidrawInitialDataState;
};

async function readDrawing(vault: string, path: string): Promise<Drawing> {
  const { contents, revision } = await invoke<{ contents: string; revision: string }>(
    "read_drawing", { vault, path },
  );
  try {
    const data = await loadFromBlob(new Blob([contents], { type: "application/json" }), null, null);
    return {
      vault,
      path,
      revision,
      data: {
        ...data,
        appState: { ...data.appState, theme: initialData.appState.theme },
        scrollToContent: true,
      },
    };
  } catch {
    throw new Error(`“${path}” is not a readable Excalidraw drawing.`);
  }
}

export default function App() {
  const nativeApp = isTauri();
  const [vault, setVault] = useState<string | null>(null);
  const [vaultBusy, setVaultBusy] = useState(nativeApp);
  const [vaultError, setVaultError] = useState("");
  const [sidebarVisible, setSidebarVisible] = useState(true);
  const [drawing, setDrawing] = useState<Drawing | null>(null);
  const [editorKey, setEditorKey] = useState(0);
  const [drawingBusy, setDrawingBusy] = useState(false);
  const [drawingError, setDrawingError] = useState("");
  const [createError, setCreateError] = useState("");
  const [revision, setRevision] = useState(0);
  const [discardIntent, setDiscardIntent] = useState<"switch" | "quit" | "failed-quit">("switch");
  const editor = useRef<ExcalidrawImperativeAPI | null>(null);
  const baseline = useRef(hashElementsVersion([]));
  const library = useRef<LibraryItems>([]);
  const [drawingParent, setDrawingParent] = useState("");
  const newDrawingDialog = useRef<HTMLDialogElement>(null);
  const switchDrawingDialog = useRef<HTMLDialogElement>(null);
  const resolveSwitch = useRef<((allow: boolean) => void) | null>(null);
  const activeDrawing = drawing?.vault === vault ? drawing?.path ?? null : null;
  const [conflict, setConflict] = useState("");
  const autosave = useAutosave(editor, async (target) => {
    setDrawing((current) => current && { ...current, ...target });
    setRevision((previous) => previous + 1);
    setConflict(target.path);
    await rememberDrawing(target);
  });
  const quitInProgress = useRef(false);
  const requestQuit = useRef<() => void>(() => {});
  const saveNow = useRef<() => void>(() => {});
  const hasActiveDrawing = useRef(false);

  useEffect(() => {
    if (!nativeApp) return;

    let active = true;
    void invoke<string | null>("restore_vault")
      .then(async (path) => {
        if (!active || path === null) return;
        setVault(path);
        try {
          const last = await invoke<string | null>("restore_drawing", { vault: path });
          if (!active || last === null) return;
          const restored = await readDrawing(path, last);
          if (active) {
            baseline.current = hashElementsVersion(getNonDeletedElements(restored.data.elements ?? []));
            editor.current = null;
            autosave.activate(restored, restored.data);
            setDrawing(restored);
          }
        } catch (error) {
          if (active) setDrawingError(String(error));
        }
      })
      .catch((error: unknown) => { if (active) setVaultError(String(error)); })
      .finally(() => { if (active) setVaultBusy(false); });

    return () => { active = false; };
  }, [nativeApp]);

  async function openVault() {
    setVaultBusy(true);
    try {
      if (activeDrawing && !await autosave.flush()) return;
      const path = await invoke<string | null>("choose_vault");
      if (path !== null) {
        if (path !== vault && activeDrawing) {
          setConflict("");
          autosave.activate(null);
          baseline.current = hashElementsVersion([]);
          editor.current = null;
          setDrawing(null);
        }
        setVault(path);
        setVaultError("");
        setDrawingError("");
      }
    } catch (error) {
      setVaultError(String(error));
    } finally {
      setVaultBusy(false);
    }
  }

  async function confirmDiscard(intent: typeof discardIntent) {
    const dialog = switchDrawingDialog.current;
    if (!dialog || dialog.open) return false;
    setDiscardIntent(intent);
    dialog.showModal();
    return new Promise<boolean>((resolve) => { resolveSwitch.current = resolve; });
  }

  async function canSwitchDrawing() {
    if (activeDrawing) return autosave.flush();
    const api = editor.current;
    if (api?.getAppState().isLoading) return false;
    if (!api || hashElementsVersion(api.getSceneElements()) === baseline.current) return true;
    return confirmDiscard("switch");
  }

  function finishSwitch(allow: boolean) {
    switchDrawingDialog.current?.close();
    resolveSwitch.current?.(allow);
    resolveSwitch.current = null;
  }

  function showDrawing(next: Drawing) {
    const theme = editor.current?.getAppState().theme ?? initialData.appState.theme;
    baseline.current = hashElementsVersion(getNonDeletedElements(next.data.elements ?? []));
    editor.current = null;
    autosave.activate(next, next.data);
    setEditorKey((previous) => previous + 1);
    setDrawing({
      ...next,
      data: { ...next.data, appState: { ...next.data.appState, theme }, libraryItems: library.current },
    });
  }

  async function rememberDrawing(next: Pick<Drawing, "vault" | "path">) {
    try {
      await invoke("remember_drawing", { vault: next.vault, path: next.path });
    } catch (error) {
      setDrawingError(`Could not remember the last drawing. ${String(error)}`);
    }
  }

  async function openDrawing(path: string) {
    if (!vault || vaultBusy || drawingBusy || path === activeDrawing) return;
    setDrawingBusy(true);
    setDrawingError("");
    try {
      const next = await readDrawing(vault, path);
      if (!await canSwitchDrawing()) return;
      showDrawing(next);
      await rememberDrawing(next);
    } catch (error) {
      setDrawingError(String(error));
    } finally {
      setDrawingBusy(false);
    }
  }

  async function showNewDrawingDialog(parent: string) {
    if (!await canSwitchDrawing()) return;
    setCreateError("");
    setDrawingParent(parent);
    newDrawingDialog.current?.querySelector("form")?.reset();
    newDrawingDialog.current?.showModal();
  }

  async function createDrawing(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!vault || vaultBusy || drawingBusy) return;
    const name = new FormData(event.currentTarget).get("drawing-name");
    if (typeof name !== "string") return;
    setDrawingBusy(true);
    setCreateError("");
    try {
      const created = await invoke<{ path: string; revision: string }>("create_drawing", { vault, parent: drawingParent, name });
      const next = { vault, ...created, data: { elements: [], files: {} } };
      showDrawing(next);
      setDrawingError("");
      setRevision((previous) => previous + 1);
      newDrawingDialog.current?.close();
      await rememberDrawing(next);
    } catch (error) {
      setCreateError(String(error));
    } finally {
      setDrawingBusy(false);
    }
  }

  const organize: Organize = async (item, operation) => {
    if (!vault || drawingBusy || vaultBusy) throw new Error("The vault is busy.");
    setDrawingBusy(true);
    try {
      const affected = operation.kind !== "folder" && activeDrawing &&
        (activeDrawing === item.path || activeDrawing.startsWith(item.path + "/"));
      if (affected && !await autosave.flush()) throw new Error("Save the current drawing first.");
      if (affected && autosave.currentPath() !== activeDrawing) {
        throw new Error("Your edits moved to a conflict copy. Select the item again.");
      }
      const destination = await invoke<string | null>("organize", { vault, ...item, operation });
      setRevision((previous) => previous + 1);
      if (!affected || !activeDrawing || !drawing) return destination;
      const path = destination ? destination + activeDrawing.slice(item.path.length) : "";
      if (path) {
        autosave.retarget(path);
        setDrawing({ ...drawing, path });
      } else {
        autosave.activate(null);
        baseline.current = hashElementsVersion([]);
        editor.current = null;
        setDrawing(null);
      }
      await rememberDrawing({ ...drawing, path });
      return destination;
    } finally {
      setDrawingBusy(false);
    }
  };

  async function quit() {
    if (quitInProgress.current || drawingBusy || vaultBusy || newDrawingDialog.current?.open) return;
    quitInProgress.current = true;
    try {
      if (activeDrawing) {
        if (!await autosave.flush() && !await confirmDiscard("failed-quit")) return;
      } else if (editor.current && hashElementsVersion(editor.current.getSceneElements()) !== baseline.current) {
        if (!await confirmDiscard("quit")) return;
      }
      await invoke("finish_quit");
    } catch (error) {
      setDrawingError(String(error));
    } finally {
      quitInProgress.current = false;
    }
  }

  requestQuit.current = () => { void quit(); };
  hasActiveDrawing.current = Boolean(activeDrawing);
  saveNow.current = () => { if (activeDrawing && !drawingBusy && !vaultBusy) void autosave.flush(); };

  useEffect(() => {
    if (!nativeApp) return;
    const subscription = listen("request-safe-quit", () => requestQuit.current());
    const keydown = (event: KeyboardEvent) => {
      if (event.code !== "KeyS" || (!event.metaKey && !event.ctrlKey) || event.altKey || event.shiftKey) return;
      if (event.target instanceof HTMLElement && (event.target.isContentEditable || event.target.closest("input, textarea, select, dialog"))) return;
      if (!hasActiveDrawing.current) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      saveNow.current();
    };
    window.addEventListener("keydown", keydown, true);
    void subscription.catch((error: unknown) => { setDrawingError(String(error)); });
    return () => {
      window.removeEventListener("keydown", keydown, true);
      void subscription.then((stop) => stop(), () => {});
    };
  }, [nativeApp]);

  return (
    <main className="workspace">
      <header className="workspace-header">
        <span className="app-name"><img src="/local-canvas.png" alt="" width="28" height="28" />Local Canvas</span>
        {nativeApp && (
          <div className="vault-controls">
            {vault && (
              <button
                type="button"
                aria-label={sidebarVisible ? "Hide Files" : "Show Files"}
                title={sidebarVisible ? "Hide Files" : "Show Files"}
                aria-expanded={sidebarVisible}
                aria-controls="vault-sidebar"
                onClick={() => setSidebarVisible(!sidebarVisible)}
              >
                <PanelLeft aria-hidden="true" />
              </button>
            )}
            <button type="button" disabled={vaultBusy || drawingBusy} onClick={openVault}>
              <FolderOpen aria-hidden="true" />
              {vault ? "Change Vault…" : "Open Vault…"}
            </button>
            <span className="vault-path" title={vault ?? undefined} aria-live="polite">
              {vault ?? (vaultBusy ? "" : "No vault selected")}
            </span>
          </div>
        )}
        <span className="save-notice" role="status">
          {activeDrawing && autosave.status.label === "Saved" && <CircleCheck aria-hidden="true" />}
          {activeDrawing && autosave.status.error && <CircleAlert aria-hidden="true" />}
          {activeDrawing ? autosave.status.label : nativeApp
            ? "Open or create a vault drawing to autosave."
            : "Export your drawing before closing."}
        </span>
      </header>
      {vaultError && <p className="vault-error" role="alert">{vaultError}</p>}
      {drawingError && <p className="vault-error" role="alert">{drawingError}</p>}
      {conflict && (
        <div className="conflict-notice" role="status">
          <span>The original changed or moved. Your edits were saved to “{conflict}”.</span>
          <button type="button" onClick={() => setConflict("")}>Dismiss</button>
        </div>
      )}
      {autosave.status.error && (
        <p className="vault-error" role="alert">
          {autosave.status.error} <button type="button" onClick={saveNow.current}>Retry Save</button>
        </p>
      )}
      <div className="workspace-content">
        {vault && (
          <VaultSidebar
            key={vault}
            vault={vault}
            visible={sidebarVisible}
            activeDrawing={activeDrawing}
            busy={vaultBusy || drawingBusy}
            revision={revision}
            onOpenDrawing={openDrawing}
            onNewDrawing={showNewDrawingDialog}
            organize={organize}
          />
        )}
        <section className="editor" aria-label="Drawing canvas" inert={vaultBusy || drawingBusy}>
          <Excalidraw
            key={drawing ? editorKey : "untitled"}
            initialData={drawing?.data ?? initialData}
            excalidrawAPI={(api) => { editor.current = api; }}
            onChange={(elements, state, files) => autosave.observe(drawing, elements, state, files)}
            onLibraryChange={(items) => { library.current = items; }}
            aiEnabled={false}
            validateEmbeddable={false}
            showDeprecatedFonts
            UIOptions={{ canvasActions: { export: { saveFileToDisk: true } } }}
          >
            <MainMenu>
              <MainMenu.DefaultItems.LoadScene />
              {activeDrawing
                ? <MainMenu.Item icon={<Save size={16} aria-hidden="true" />} onSelect={saveNow.current} shortcut="⌘S">Save drawing</MainMenu.Item>
                : <MainMenu.DefaultItems.SaveToActiveFile />}
              <MainMenu.DefaultItems.Export />
              <MainMenu.DefaultItems.SaveAsImage />
              <MainMenu.Separator />
              <MainMenu.DefaultItems.SearchMenu />
              <MainMenu.DefaultItems.Help />
              <MainMenu.DefaultItems.ClearCanvas />
              <MainMenu.Separator />
              <MainMenu.DefaultItems.ToggleTheme />
              <MainMenu.DefaultItems.ChangeCanvasBackground />
            </MainMenu>
            <WelcomeScreen><></></WelcomeScreen>
          </Excalidraw>
        </section>
      </div>
      <dialog ref={newDrawingDialog} className="drawing-dialog" aria-labelledby="new-drawing-title"
        onCancel={(event) => { if (drawingBusy) event.preventDefault(); }}>
        <h2 id="new-drawing-title">New file</h2>
        <form onSubmit={createDrawing}>
          <label htmlFor="drawing-name">Drawing name (.excalidraw)</label>
          <input id="drawing-name" name="drawing-name" required autoFocus disabled={drawingBusy} />
          <p>Location · {drawingParent || "Vault root"}</p>
          {createError && <p className="vault-error" role="alert">{createError}</p>}
          <div className="drawing-dialog-actions">
            <button type="button" disabled={drawingBusy} onClick={() => newDrawingDialog.current?.close()}>
              Cancel
            </button>
            <button type="submit" disabled={drawingBusy}>Create</button>
          </div>
        </form>
      </dialog>
      <dialog
        ref={switchDrawingDialog}
        className="drawing-dialog"
        aria-labelledby="switch-drawing-title"
        onCancel={(event) => { event.preventDefault(); finishSwitch(false); }}
      >
        <h2 id="switch-drawing-title">{discardIntent === "switch" ? "Switch drawings?" : "Quit Local Canvas?"}</h2>
        <p>{discardIntent === "failed-quit" ? "The drawing could not be saved. Keep editing to retry or export your edits." : "Export your current edits first if you want to keep them."}</p>
        <div className="drawing-dialog-actions">
          <button type="button" autoFocus onClick={() => finishSwitch(false)}>Keep editing</button>
          <button type="button" onClick={() => finishSwitch(true)}>
            {discardIntent === "switch" ? "Switch drawing" : "Quit without saving"}
          </button>
        </div>
      </dialog>
    </main>
  );
}
