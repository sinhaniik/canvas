import { Excalidraw, MainMenu, WelcomeScreen } from "@excalidraw/excalidraw";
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
  return (
    <main className="workspace">
      <header className="workspace-header">
        <span className="app-name">Local Canvas</span>
        <span className="save-notice">
          Autosave is not available yet. Export your drawing before closing.
        </span>
      </header>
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
    </main>
  );
}
