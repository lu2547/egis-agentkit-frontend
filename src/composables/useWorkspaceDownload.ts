import { computed, onUnmounted, ref, type Ref } from "vue";
import { errorText } from "../api/http";
import { workspaceArchive } from "../api/workspace";
import type { WorkspaceFile } from "../types/api";

export function useWorkspaceDownload(
  projectId: () => string | undefined,
  files: Ref<WorkspaceFile[]>,
) {
  const selecting = ref(false);
  const paths = ref(new Set<string>());
  const downloadError = ref("");
  const downloading = ref(false);
  const current = ref("");
  let controller: AbortController | undefined;
  const selectable = computed(() => files.value.filter((file) => file.path));
  const all = computed(
    () =>
      !!selectable.value.length && paths.value.size === selectable.value.length,
  );
  function toggleAll() {
    paths.value = new Set(
      all.value ? [] : selectable.value.map((file) => file.path),
    );
  }
  function clearSelection() {
    controller?.abort();
    selecting.value = false;
    downloading.value = false;
    paths.value.clear();
    downloadError.value = "";
    current.value = "";
  }
  onUnmounted(clearSelection);
  async function download() {
    const project = projectId();
    const selection = selectable.value.filter((file) =>
      paths.value.has(file.path),
    );
    if (!project || !selection.length || downloading.value) return;
    controller = new AbortController();
    const { signal } = controller;
    downloading.value = true;
    downloadError.value = "";
    try {
      const blob = await workspaceArchive(
        project,
        selection,
        signal,
        (name) => {
          current.value = name;
        },
      );
      if (signal.aborted) return;
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "工作空间.zip";
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
      clearSelection();
    } catch (cause) {
      if (!signal.aborted) downloadError.value = errorText(cause);
    } finally {
      if (!signal.aborted) downloading.value = false;
    }
  }
  return {
    selecting,
    paths,
    downloadError,
    downloading,
    current,
    all,
    toggleAll,
    clearSelection,
    download,
  };
}
