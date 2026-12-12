import { useEffect, useRef, useState, type RefObject } from "react";
import { getNonDeletedElements, hashElementsVersion, serializeAsJSON } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { AppState, BinaryFiles, ExcalidrawImperativeAPI, ExcalidrawInitialDataState } from "@excalidraw/excalidraw/types";
import { invoke } from "@tauri-apps/api/core";

type SaveTarget = { vault: string; path: string; revision: string };
type SaveStatus = { label: string; error?: string };
type SaveSession = SaveTarget & {
  saved: string;
  observed: string;
  pending: number | undefined;
  writing: Promise<boolean> | null;
};

function signature(elements: readonly ExcalidrawElement[], state: Partial<AppState>, files: BinaryFiles) {
  const visible = getNonDeletedElements(elements);
  const images = visible.flatMap((element) => {
    if (element.type !== "image" || !element.fileId) return [];
    const file = files[element.fileId];
    return file ? [[element.fileId, file.created]] : [];
  });
  return JSON.stringify([
    visible.length, hashElementsVersion(visible), images,
    state.viewBackgroundColor ?? "#ffffff",
    state.gridModeEnabled ?? false, state.gridSize ?? 20, state.gridStep ?? 5,
  ]);
}

type SaveResult = { revision: string; conflict: string | null };

export function useAutosave(
  editor: RefObject<ExcalidrawImperativeAPI | null>,
  onConflict: (target: SaveTarget) => Promise<void>,
) {
  const active = useRef<SaveSession | null>(null);
  const [status, setStatus] = useState<SaveStatus>({ label: "" });

  function clearTimer(session: SaveSession) {
    window.clearTimeout(session.pending);
    session.pending = undefined;
  }

  function activate(target: SaveTarget | null, data?: ExcalidrawInitialDataState) {
    if (active.current) clearTimer(active.current);
    const saved = signature(data?.elements ?? [], data?.appState ?? {}, data?.files ?? {});
    active.current = target ? { ...target, saved, observed: saved, pending: undefined, writing: null } : null;
    setStatus({ label: target ? "Saved" : "" });
  }

  function snapshot() {
    const api = editor.current;
    if (!api) return null;
    const state = api.getAppState();
    if (state.isLoading) return null;
    const elements = api.getSceneElements();
    const files = api.getFiles();
    return { elements, state, files, signature: signature(elements, state, files) };
  }

  async function write(session: SaveSession): Promise<boolean> {
    if (session.writing) return session.writing;
    const scene = snapshot();
    if (!scene || scene.signature === session.saved) {
      setStatus({ label: "Saved" });
      return true;
    }
    setStatus({ label: "Saving…" });
    const operation = Promise.resolve().then(async () => {
      try {
        const contents = serializeAsJSON(scene.elements, scene.state, scene.files, "local");
        const result = await invoke<SaveResult>("save_drawing", {
          vault: session.vault, path: session.path, expectedRevision: session.revision, contents,
        });
        session.revision = result.revision;
        session.saved = scene.signature;
        if (active.current === session) {
          if (result.conflict) {
            session.path = result.conflict;
            await onConflict({ vault: session.vault, path: session.path, revision: session.revision });
          }
          setStatus({ label: snapshot()?.signature === session.saved ? "Saved" : "Unsaved changes" });
        }
        return true;
      } catch (error) {
        if (active.current === session) setStatus({ label: "Save failed", error: String(error) });
        return false;
      }
    }).finally(() => { session.writing = null; });
    session.writing = operation;
    return operation;
  }

  async function flush() {
    const session = active.current;
    if (!session) return true;
    while (active.current === session) {
      clearTimer(session);
      if (!await write(session)) return false;
      const scene = snapshot();
      if (!scene || scene.signature === session.saved) return true;
    }
    return true;
  }

  function observe(
    target: SaveTarget | null,
    elements: readonly ExcalidrawElement[],
    state: AppState,
    files: BinaryFiles,
  ) {
    const session = active.current;
    if (!target || !session || state.isLoading || target.path !== session.path || target.vault !== session.vault) return;
    const next = signature(elements, state, files);
    if (next === session.observed) return;
    session.observed = next;
    clearTimer(session);
    if (next === session.saved && !session.writing) {
      setStatus({ label: "Saved" });
      return;
    }
    setStatus({ label: "Unsaved changes" });
    session.pending = window.setTimeout(() => { void flush(); }, 500);
  }

  useEffect(() => () => { if (active.current) clearTimer(active.current); }, []);

  function retarget(path: string) {
    if (active.current) active.current.path = path;
  }

  return { status, activate, observe, flush, retarget, currentPath: () => active.current?.path };
}
