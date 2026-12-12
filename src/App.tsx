import { Excalidraw, MainMenu, WelcomeScreen } from "@excalidraw/excalidraw";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import VaultSidebar from "./VaultSidebar";
import "@excalidraw/excalidraw/index.css";
import "./App.css";

const initialData = {
  appState: {
    theme: window.matchMedia("(prefers-color-scheme: dark)").matches
      ? ("dark" as const)
      : ("light" as const),
  },
};

export default function App() {
  const nativeApp = isTauri();
  const [vault, setVault] = useState<string | null>(null);
  const [vaultBusy, setVaultBusy] = useState(nativeApp);
  const [vaultError, setVaultError] = useState("");
  const [sidebarVisible, setSidebarVisible] = useState(true);

  useEffect(() => {
    if (!nativeApp) return;

    let active = true;
    void invoke<string | null>("restore_vault")
      .then((path) => { if (active) setVault(path); })
      .catch((error: unknown) => { if (active) setVaultError(String(error)); })
      .finally(() => { if (active) setVaultBusy(false); });

    return () => { active = false; };
  }, [nativeApp]);

  async function openVault() {
    setVaultBusy(true);
    try {
      const path = await invoke<string | null>("choose_vault");
      if (path !== null) {
        setVault(path);
        setVaultError("");
      }
    } catch (error) {
      setVaultError(String(error));
    } finally {
      setVaultBusy(false);
    }
  }

  return (
    <main className="workspace">
      <header className="workspace-header">
        <span className="app-name">Local Canvas</span>
        {nativeApp && (
          <div className="vault-controls">
            {vault && (
              <button
                type="button"
                aria-expanded={sidebarVisible}
                aria-controls="vault-sidebar"
                onClick={() => setSidebarVisible(!sidebarVisible)}
              >
                {sidebarVisible ? "Hide Files" : "Show Files"}
              </button>
            )}
            <button type="button" disabled={vaultBusy} onClick={openVault}>
              {vault ? "Change Vault…" : "Open Vault…"}
            </button>
            <span className="vault-path" title={vault ?? undefined} aria-live="polite">
              {vault ?? (vaultBusy ? "" : "No vault selected")}
            </span>
          </div>
        )}
        <span className="save-notice">
          Autosave is not available yet. Export your drawing before closing.
        </span>
      </header>
      {vaultError && <p className="vault-error" role="alert">{vaultError}</p>}
      <div className="workspace-content">
        {vault && <VaultSidebar key={vault} vault={vault} visible={sidebarVisible} />}
        <section className="editor" aria-label="Drawing canvas">
          <Excalidraw
            initialData={initialData}
            aiEnabled={false}
            validateEmbeddable={false}
            showDeprecatedFonts
            UIOptions={{ canvasActions: { export: { saveFileToDisk: true } } }}
          >
            <MainMenu>
              <MainMenu.DefaultItems.LoadScene />
              <MainMenu.DefaultItems.SaveToActiveFile />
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
    </main>
  );
}
