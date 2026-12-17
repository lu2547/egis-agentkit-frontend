<script setup lang="ts">
import { computed, ref, watch, onUnmounted, nextTick } from "vue";
import type { Msg } from "@agentscope-ai/agentscope/message";
import { manager } from "../../api/manager";
import { useWorkspaceDownload } from "../../composables/useWorkspaceDownload";
import CollaboratorPanel from "../conversation/CollaboratorPanel.vue";
import {
  PanelRightClose,
  RotateCw,
  Plus,
  Maximize2,
  Minimize2,
  FolderOpen,
  FolderPlus,
  Bot,
  Package,
  ListChecks,
  LayoutTemplate,
  BookOpen,
} from "lucide-vue-next";
import {
  useWorkspaceTabs,
  workspaceFileKey,
  workspaceTabTitle,
  type WorkspacePage,
} from "../../composables/useWorkspaceTabs";
import { errorText } from "../../api/http";
import { workspacePlan } from "../../domain/workspacePlan";
import {
  workspaceAreaLabel,
  workspaceDisplayPath,
  workspaceLinkLocation,
  workspaceRootFiles,
  workspaceScopeId,
  type WorkspaceArea,
  type WorkspaceLocation,
} from "../../domain/workspaceView";
import { useIdentity } from "../../composables/useIdentity";
import {
  UploadCancelled,
  uploadProjectFile,
} from "../../composables/uploadProjectFile";
import type { CollaboratorProgress, WorkspaceFile } from "../../types/api";
import AppIcon from "../common/AppIcon.vue";
import FileTypeIcon from "../common/FileTypeIcon.vue";
import AsyncState from "../common/AsyncState.vue";
import type {
  ChatReference,
  PreviewAnchor,
  PreviewReference,
  PreviewAcceptance,
} from "../../domain/previewReferences";
import { isProjectFileReference } from "../../domain/previewReferences";
import FilePreview from "./FilePreview.vue";
import WorkspaceDeleteDialog from "./WorkspaceDeleteDialog.vue";
import WorkspaceFolderDialog from "./WorkspaceFolderDialog.vue";
import KnowledgeSourcesView from "../conversation/KnowledgeSourcesView.vue";
import { replyKnowledgeReferences } from "../../domain/turnPresentation";

const props = withDefaults(
  defineProps<{
    projectId?: string;
    sessionId?: string;
    revision: string;
    visible: boolean;
    messages?: Msg[];
    workers?: CollaboratorProgress[];
    plan?: { id: string; subject: string; state: string }[];
  }>(),
  { messages: () => [], plan: () => [] },
);
const emit = defineEmits<{
  close: [];
  uploaded: [];
  workerBack: [id: string];
  reference: [value: PreviewReference, accept: PreviewAcceptance];
}>();
const previews = new Map<string, InstanceType<typeof FilePreview>>();
function canLeavePreview() {
  return [...previews.values()].every((preview) => preview.canLeave());
}
function openReference(value: ChatReference) {
  if (value.projectId !== props.projectId) return;
  if (isProjectFileReference(value)) {
    const prefix = "artifacts/";
    const isArtifact = value.path.startsWith(prefix);
    select({
      path: isArtifact ? value.path.slice(prefix.length) : value.path,
      area: isArtifact ? "artifacts" : "uploads",
      scopeId: scopeId.value,
    });
    return;
  }
  if (!openFile(value.path, value.area)) return;
  if (selected.value) {
    selected.value.anchor = value;
    const preview = previews.get(previewKey(selected.value));
    // 历史引用重新核对已保存文件；有编辑草稿时保留实例，避免覆盖未保存内容。
    if (preview && !preview.hasPendingChanges()) preview.refresh();
  }
}
type Area = WorkspaceArea;
type Selection = {
  path: string;
  area: Area;
  scopeId: string;
  anchor?: PreviewAnchor;
  loaded?: boolean;
};
const scopeId = computed(() =>
  workspaceScopeId(props.projectId, props.sessionId),
);
const directory = ref<WorkspaceLocation | null>(null);
const artifactDirectory = ref("");
const displayedLocation = ref<WorkspaceLocation | null>(null);
const fileCursor = ref<string | null>(null);
const loadingMore = ref(false);
let displayedTab: "workspace" | "artifacts" | undefined;
const fileTree = ref<HTMLElement | null>(null);
const expanded = ref(false);
const files = ref<WorkspaceFile[]>([]),
  loading = ref(false),
  error = ref(""),
  uploadError = ref(""),
  width = ref(500),
  resizing = ref(false),
  uploadProgress = ref("");
const uploading = computed(() => !!uploadProgress.value);
const { user } = useIdentity();
const {
  selecting,
  paths,
  downloadError,
  downloading,
  current: downloadName,
  all,
  toggleAll,
  clearSelection,
  download,
} = useWorkspaceDownload(() => props.projectId, files);
const updated = new Intl.DateTimeFormat("sv-SE", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});
function modifiedTime(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : updated.format(date);
}
const taskStateLabels: Record<string, string> = {
  pending: "待开始",
  in_progress: "进行中",
  completed: "已完成",
};
let controller: AbortController | null = null;
let uploadController: AbortController | null = null;
const selectionKey = computed(() =>
  user.value && scopeId.value
    ? `egis_workspace_tabs:${user.value.user_id}:${scopeId.value}`
    : "",
);
const panelTabs = useWorkspaceTabs(
  scopeId,
  selectionKey,
  (item) => item.kind !== "file" || (previews.get(item.id)?.canLeave() ?? true),
);
const previewTabs = panelTabs.files;
const selected = panelTabs.selected;
const tab = panelTabs.page;
const sourceReferences = computed(() => {
  const selected = panelTabs.active.value;
  if (selected?.kind !== "sources") return [];
  const message = props.messages.find(
    (message) => message.id === selected.replyId,
  );
  return message ? replyKnowledgeReferences(message) : [];
});
const activePreview = computed(() => selected.value?.id || "");
const previewKey = workspaceFileKey;
const tabId = (id: string) => `workspace-tab-${encodeURIComponent(id)}`;
const panelId = (id: string) => `workspace-page-${encodeURIComponent(id)}`;
const pageIcons = {
  start: LayoutTemplate,
  workspace: FolderOpen,
  worker: Bot,
  artifacts: Package,
  plan: ListChecks,
  sources: BookOpen,
};
const startEntries = [
  { kind: "workspace", label: "查看工作空间", icon: FolderOpen },
  { kind: "artifacts", label: "查看产物", icon: Package },
] as const;
const artifacts = ref<WorkspaceFile[]>([]);
const artifactsLoading = ref(false),
  artifactsError = ref("");
let artifactController: AbortController | null = null;
// 与面板切换导致的取消分开，超时需要显示重试入口。
async function fetchListing(
  projectId: string,
  signal: AbortSignal,
  area: Area,
  path: string,
  recursive = false,
  cursor?: string,
) {
  const timeout = new AbortController();
  const timer = window.setTimeout(() => timeout.abort(), 15_000);
  try {
    return await manager.files(
      projectId,
      area,
      path,
      AbortSignal.any([signal, timeout.signal]),
      recursive,
      recursive ? undefined : { limit: 50, cursor },
    );
  } catch (cause) {
    if (timeout.signal.aborted) throw new Error("目录加载超时，请重试。");
    throw cause;
  } finally {
    window.clearTimeout(timer);
  }
}
async function loadArtifacts() {
  artifactController?.abort();
  if (!props.visible || tab.value !== "start" || !props.projectId) return;
  artifactController = new AbortController();
  const signal = artifactController.signal,
    targetScope = scopeId.value;
  artifactsLoading.value = true;
  artifactsError.value = "";
  try {
    const result = await fetchListing(
      props.projectId,
      signal,
      "artifacts",
      "",
      true,
    );
    if (!signal.aborted && targetScope === scopeId.value)
      artifacts.value = result.items
        .filter((file) => !file.is_directory)
        .map((file) => ({ ...file, area: "artifacts" }));
  } catch (error) {
    if (!signal.aborted) artifactsError.value = errorText(error);
  } finally {
    if (!signal.aborted) artifactsLoading.value = false;
  }
}
/** 文件更新时同步已打开的预览；各预览自己保护未保存编辑和未变化内容。 */
function refreshPreviews() {
  previews.forEach((preview) => preview.refresh());
}
watch(() => props.revision, refreshPreviews);
watch(
  () => props.visible,
  (visible) => {
    if (visible) refreshPreviews();
  },
);
function refresh() {
  refreshPreviews();
  // A manual refresh in a preview also invalidates the cached folder listing.
  if (tab.value === "preview" || tab.value === "worker")
    displayedRevision = undefined;
  if (tab.value === "start") void loadArtifacts();
  else void load();
}
function registerPreview(node: unknown, key: string) {
  if (node) previews.set(key, node as InstanceType<typeof FilePreview>);
  else previews.delete(key);
}
async function tabKeydown(event: KeyboardEvent, index: number) {
  if (event.key === "Delete") {
    event.preventDefault();
    panelTabs.close(panelTabs.tabs.value[index]!);
    return;
  }
  if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
  event.preventDefault();
  const total = panelTabs.tabs.value.length;
  const target =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? total - 1
        : (index + (event.key === "ArrowRight" ? 1 : -1) + total) % total;
  const next = panelTabs.tabs.value[target]!;
  panelTabs.activate(next);
  await nextTick();
  document.getElementById(tabId(next.id))?.focus();
}
/** 普通滚轮和触控板都在标签栏内横向滚动，保留浏览器的缩放手势。 */
function scrollPreviewTabs(event: WheelEvent) {
  if (event.ctrlKey) return;
  const strip = event.currentTarget as HTMLElement;
  if (strip.scrollWidth <= strip.clientWidth) return;
  const delta =
    Math.abs(event.deltaX) > Math.abs(event.deltaY)
      ? event.deltaX
      : event.deltaY;
  const unit =
    event.deltaMode === WheelEvent.DOM_DELTA_LINE
      ? strip.clientHeight
      : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
        ? strip.clientWidth
        : 1;
  if (!delta) return;
  event.preventDefault();
  strip.scrollLeft += delta * unit;
}
watch(
  () => [panelTabs.activeId.value, props.visible, width.value, expanded.value],
  async () => {
    if (!props.visible) return;
    await nextTick();
    document
      .getElementById(tabId(panelTabs.activeId.value))
      ?.closest(".workspace-tab")
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  },
);
const newFolder = ref<WorkspaceLocation | null>(null);
const deleteTarget = ref<{
  items: WorkspaceFile[];
  location: WorkspaceLocation;
  batch: boolean;
} | null>(null);
const deleting = ref(false),
  deleteError = ref("");
function displayedFolder(): WorkspaceLocation {
  return displayedLocation.value ?? { area: "uploads", path: "" };
}
function folderCreated() {
  newFolder.value = null;
  emit("uploaded");
  void load();
}
function requestDelete(file?: WorkspaceFile) {
  if (loading.value || error.value || deleting.value || downloading.value)
    return;
  const items = file
    ? [file]
    : files.value.filter((f) => f.path && paths.value.has(f.path));
  if (!items.length) return;
  deleteTarget.value = { items, location: displayedFolder(), batch: !file };
  deleteError.value = "";
}
async function deleteFile() {
  const target = deleteTarget.value;
  if (!props.projectId || !target || deleting.value || !target.items.length)
    return;
  const { area, path } = target.location;
  deleting.value = true;
  deleteError.value = "";
  try {
    let removed: string[];
    if (target.batch) {
      const result = await manager.deleteFiles(
        props.projectId,
        area,
        path,
        target.items.map((f) => f.name),
      );
      if (deleteTarget.value !== target) return;
      removed = result.deleted;
      if (result.failed.length) {
        const failed = new Set(result.failed.map((f) => f.path));
        target.items = target.items.filter((f) => failed.has(f.path));
        deleteError.value = result.failed
          .map((f) => `${f.path}：${f.message}`)
          .join("\n");
      }
    } else {
      const item = target.items[0]!;
      await manager.deleteFile(props.projectId, area, item.path);
      if (deleteTarget.value !== target) return;
      removed = [item.path];
    }
    if (!deleteError.value) deleteTarget.value = null;
    if (!removed.length) return;
    const deleted = new Set(removed);
    panelTabs.removeFiles(
      (preview) =>
        preview.area === area &&
        removed.some(
          (p) => preview.path === p || preview.path.startsWith(p + "/"),
        ),
    );
    files.value = files.value.filter(
      (file) => file.area !== area || !deleted.has(file.path),
    );
    clearSelection();
    emit("uploaded"); // Reuse the project file revision notification.
    await load();
  } catch (e) {
    if (deleteTarget.value === target) deleteError.value = errorText(e);
  } finally {
    deleting.value = false;
  }
}
function select(value: Selection) {
  panelTabs.openFile(value);
}
watch(
  selectionKey,
  () => {
    controller?.abort();
    clearSelection();
    uploadController?.abort();
    artifactController?.abort();
    artifacts.value = [];
    artifactsError.value = "";
    artifactDirectory.value = "";
    files.value = [];
    fileCursor.value = null;
    displayedLocation.value = null;
    displayedTab = undefined;
    directory.value = null;
    error.value = "";
    uploadError.value = "";
    newFolder.value = null;
    deleteTarget.value = null;
    deleteError.value = "";
    uploadProgress.value = "";
    loading.value = false;
  },
  { immediate: true, flush: "sync" },
);
const plan = computed(() =>
  workspacePlan(
    props.messages.filter(
      (message) => message.role === "assistant" && !message.finished_at,
    ),
    props.plan.map((item) => ({
      id: item.id,
      subject: item.subject,
      status: item.state,
    })),
  ),
);
const currentLocation = computed(() =>
  tab.value === "artifacts"
    ? { area: "artifacts" as const, path: artifactDirectory.value }
    : directory.value,
);
const crumbs = computed(() => {
  const location = files.value.length
    ? displayedLocation.value
    : currentLocation.value;
  if (!location) return [];
  const result: { label: string; location: WorkspaceLocation }[] = [];
  if (location.area !== "uploads" && tab.value !== "artifacts")
    result.push({
      label: workspaceAreaLabel[location.area],
      location: { area: location.area, path: "" },
    });
  const parts = location.path.split("/").filter(Boolean);
  return result.concat(
    parts.map((label, index) => ({
      label,
      location: {
        area: location.area,
        path: parts.slice(0, index + 1).join("/"),
      },
    })),
  );
});
let displayedRevision: string | undefined;
let folderScroll = 0;
async function load(more = false) {
  if (more && (loading.value || !fileCursor.value)) return;
  controller?.abort();
  loading.value = false;
  const targetTab = tab.value;
  const targetRevision = props.revision;
  if (
    !props.visible ||
    (targetTab !== "workspace" && targetTab !== "artifacts")
  )
    return;
  if (displayedTab !== targetTab || !props.projectId) {
    clearSelection();
    files.value = [];
    fileCursor.value = null;
    displayedLocation.value = null;
  }
  error.value = "";
  if (!props.projectId) {
    loading.value = false;
    return;
  }
  controller = new AbortController();
  const signal = controller.signal,
    targetScope = scopeId.value;
  loadingMore.value = more;
  loading.value = true;
  try {
    const location = currentLocation.value;
    const result = await fetchListing(
      props.projectId,
      signal,
      location?.area || "uploads",
      location?.path || "",
      false,
      more ? (fileCursor.value ?? undefined) : undefined,
    );
    if (signal.aborted || targetScope !== scopeId.value) return;
    const area = location?.area ?? "uploads";
    const rows = result.items.map((file) => ({
      ...file,
      area,
    }));
    // 根目录的 .work 和产物是虚拟入口，只在第一页加入。
    if (more) files.value.push(...rows);
    else {
      if (!downloading.value) clearSelection();
      files.value = location ? rows : workspaceRootFiles(rows);
      if (fileTree.value) fileTree.value.scrollTop = 0;
    }
    displayedTab = targetTab;
    displayedRevision = targetRevision;
    displayedLocation.value = location;
    fileCursor.value = result.next_cursor ?? null;
  } catch (e) {
    if (!signal.aborted) error.value = errorText(e);
  } finally {
    if (!signal.aborted) loading.value = false;
  }
}
watch(
  [() => props.visible, scopeId, () => props.revision, tab, currentLocation],
  (_, [, , , previousTab]) => {
    if (fileTree.value && tab.value !== displayedTab)
      folderScroll = fileTree.value.scrollTop;
    const returning = previousTab === "preview" || previousTab === "worker";
    if (
      returning &&
      props.visible &&
      displayedTab &&
      displayedTab === tab.value &&
      displayedRevision === props.revision &&
      !error.value &&
      displayedLocation.value?.area === currentLocation.value?.area &&
      displayedLocation.value?.path === currentLocation.value?.path
    ) {
      void nextTick(() => {
        if (fileTree.value) fileTree.value.scrollTop = folderScroll;
      });
    } else void load();
    void loadArtifacts();
  },
  { immediate: true },
);
const activeWorker = computed(() => {
  const item = panelTabs.active.value;
  return item?.kind === "worker"
    ? props.workers?.find(
        (worker) => worker.worker_session_id === item.workerId,
      )
    : undefined;
});
watch(
  () => props.workers,
  (workers) => {
    for (const item of panelTabs.tabs.value)
      if (
        item.kind === "worker" &&
        !workers?.some((worker) => worker.worker_session_id === item.workerId)
      )
        panelTabs.close(item);
  },
);
function backFromWorker() {
  const item = panelTabs.active.value;
  if (item?.kind !== "worker") return;
  panelTabs.close(item);
  emit("workerBack", item.workerId);
}
function showTab(next: Exclude<WorkspacePage, "start">) {
  panelTabs.openPage(next);
}
function navigate(location: WorkspaceLocation | null) {
  if (tab.value === "artifacts") artifactDirectory.value = location?.path || "";
  else directory.value = location;
}
function clickRow(file: WorkspaceFile) {
  if (downloading.value) return;
  if (!selecting.value || !file.path) return choose(file);
  if (paths.value.has(file.path)) paths.value.delete(file.path);
  else paths.value.add(file.path);
}
function choose(file: WorkspaceFile) {
  const area = file.area || currentLocation.value?.area || "uploads";
  if (file.is_directory) return navigate({ area, path: file.path });
  select({ path: file.path, area, scopeId: scopeId.value });
}
function openFile(path: string, area = "artifacts") {
  if (!scopeId.value) return;
  if (!["uploads", "work", "artifacts"].includes(area)) return;
  const location = workspaceLinkLocation(path, area as Area);
  select({ ...location, scopeId: scopeId.value });
  return true;
}
function openArtifacts() {
  artifactDirectory.value = "";
  panelTabs.openPage("artifacts");
}
function openSources(replyId: string) {
  panelTabs.openSources(replyId);
}
function showOverviewPage(page: "artifacts" | "workspace" | "plan") {
  if (page === "workspace") directory.value = null;
  if (page === "artifacts") artifactDirectory.value = "";
  panelTabs.openPage(page);
}
function showOverviewFile(file: WorkspaceFile) {
  if (file.is_directory)
    showOverviewPage(file.area === "artifacts" ? "artifacts" : "workspace");
  choose(file);
}
defineExpose({
  showOverviewPage,
  showOverviewFile,
  plan,
  activeWorker,
  openWorker: panelTabs.openWorker,
  openReference,
  openFile,
  openTab: showTab,
  openArtifacts,
  openSources,
});
async function upload(event: Event) {
  const input = event.target as HTMLInputElement;
  const batch = Array.from(input.files ?? []);
  input.value = "";
  const project = props.projectId;
  if (
    !batch.length ||
    !project ||
    uploading.value ||
    loading.value ||
    error.value
  )
    return;
  const location = displayedFolder();
  const path = location.area === "uploads" ? location.path : "";
  const failures: string[] = [];
  uploadController = new AbortController();
  const signal = uploadController.signal;
  uploadError.value = "";
  try {
    // 同一批固定上传目录，逐个处理重名确认，避免多个弹窗重叠。
    for (const [index, file] of batch.entries()) {
      if (signal.aborted) return;
      uploadProgress.value =
        batch.length === 1 ? "上传中…" : `上传中 ${index + 1}/${batch.length}`;
      try {
        await uploadProjectFile(project, file, signal, path);
      } catch (e) {
        if (signal.aborted) return;
        failures.push(
          e instanceof UploadCancelled
            ? e.message
            : `${file.name}：${errorText(e)}`,
        );
      }
    }
    if (signal.aborted) return;
    if (failures.length) {
      const summary =
        batch.length > 1
          ? `成功上传 ${batch.length - failures.length}/${batch.length} 个文件。\n`
          : "";
      uploadError.value = summary + failures.join("\n");
    }
    if (failures.length === batch.length) return;
    if (location.area !== "uploads" && displayedLocation.value === location)
      navigate(null);
    emit("uploaded");
    await load();
  } finally {
    if (!signal.aborted) uploadProgress.value = "";
  }
}
let stopResize: (() => void) | undefined;
function drag(event: PointerEvent) {
  if (event.button !== 0) return;
  stopResize?.();
  resizing.value = true;
  event.preventDefault();
  const start = event.clientX,
    initial = width.value;
  const move = (e: PointerEvent) => {
    width.value = Math.max(
      280,
      Math.min(850, window.innerWidth - 420, initial + start - e.clientX),
    );
  };
  const end = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", end);
    window.removeEventListener("pointercancel", end);
    stopResize = undefined;
    resizing.value = false;
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", end, { once: true });
  window.addEventListener("pointercancel", end, { once: true });
  stopResize = end;
}
onUnmounted(() => {
  stopResize?.();
  controller?.abort();
  uploadController?.abort();
  artifactController?.abort();
});
</script>
<template>
  <Transition name="workspace"
    ><aside
      v-show="visible"
      class="workspace-panel"
      :class="{ 'is-resizing': resizing, 'is-expanded': expanded }"
      :style="{ '--workspace-width': `${width}px`, width: `${width}px` }"
      :inert="!visible"
      :aria-hidden="!visible || undefined"
    >
      <div class="workspace-content">
        <div
          class="resize-handle"
          role="separator"
          aria-label="调整工作区宽度"
          aria-orientation="vertical"
          tabindex="0"
          @pointerdown="drag"
          @keydown.left.prevent="width = Math.min(850, width + 30)"
          @keydown.right.prevent="width = Math.max(280, width - 30)"
        ></div>
        <header class="workspace-header">
          <div
            class="workspace-tab-strip"
            role="tablist"
            aria-label="工作区标签"
            @wheel="scrollPreviewTabs"
          >
            <div
              v-for="(item, index) in panelTabs.tabs.value"
              :key="item.id"
              class="workspace-tab"
              :class="{
                active: panelTabs.activeId.value === item.id,
                'file-tab': item.kind === 'file',
              }"
            >
              <button
                role="tab"
                :id="tabId(item.id)"
                :aria-selected="panelTabs.activeId.value === item.id"
                :aria-controls="panelId(item.id)"
                :tabindex="panelTabs.activeId.value === item.id ? 0 : -1"
                :title="
                  item.kind === 'file'
                    ? workspaceDisplayPath(item.area, item.path)
                    : workspaceTabTitle(item)
                "
                @click="panelTabs.activate(item)"
                @keydown="tabKeydown($event, index)"
              >
                <FileTypeIcon
                  v-if="item.kind === 'file'"
                  :name="item.path"
                  :size="16"
                />
                <component v-else :is="pageIcons[item.kind]" :size="16" />
                <span>{{ workspaceTabTitle(item) }}</span>
              </button>
              <button
                class="workspace-tab-close"
                :aria-label="`关闭标签 ${workspaceTabTitle(item)}`"
                @click="panelTabs.close(item)"
              >
                <span aria-hidden="true">×</span>
              </button>
            </div>
          </div>
          <div class="header-actions">
            <button
              v-if="selected && !/\.(xlsx|pptx?)$/i.test(selected.path)"
              class="plain"
              aria-label="下载文件"
              @click="previews.get(activePreview)?.download()"
            >
              <AppIcon name="download" :size="16" />
            </button>
            <button
              class="plain"
              aria-label="新标签页"
              title="新标签页"
              @click="panelTabs.newTab"
            >
              <Plus :size="18" />
            </button>
            <button
              class="plain"
              aria-label="刷新文件"
              title="刷新当前页面"
              @click="refresh"
            >
              <RotateCw :size="15" />
            </button>
            <button
              class="plain"
              :aria-label="expanded ? '还原工作区' : '放大工作区'"
              :title="expanded ? '还原工作区' : '放大工作区'"
              @click="expanded = !expanded"
            >
              <Minimize2 v-if="expanded" :size="16" /><Maximize2
                v-else
                :size="16"
              />
            </button>
            <button
              class="plain"
              aria-label="关闭工作空间"
              title="收起工作区"
              @click="canLeavePreview() && $emit('close')"
            >
              <PanelRightClose :size="18" />
            </button>
          </div>
        </header>
        <div
          v-if="tab !== 'preview'"
          class="workspace-page"
          role="tabpanel"
          :id="panelId(panelTabs.activeId.value)"
          :aria-labelledby="tabId(panelTabs.activeId.value)"
        >
          <section v-if="tab === 'start'" class="workspace-start">
            <div class="workspace-start-content">
              <nav class="workspace-start-actions" aria-label="打开工作区页面">
                <button
                  v-for="entry in startEntries"
                  :key="entry.kind"
                  @click="showTab(entry.kind)"
                >
                  <component :is="entry.icon" :size="19" /><span>{{
                    entry.label
                  }}</span
                  ><AppIcon name="chevron" :size="13" />
                </button>
              </nav>
              <button class="workspace-start-plan" @click="showTab('plan')">
                <ListChecks :size="16" />查看计划<span v-if="plan.length"
                  >{{
                    plan.filter((item) => item.status === "completed").length
                  }}
                  / {{ plan.length }}</span
                >
              </button>
              <section class="workspace-start-artifacts" aria-label="项目产物">
                <div class="workspace-start-section-heading">
                  <span
                    >产物<span v-if="!artifactsLoading">
                      ({{ artifacts.length }})</span
                    ></span
                  ><button v-if="artifacts.length > 6" @click="openArtifacts">
                    查看全部
                  </button>
                </div>
                <AsyncState
                  :loading="artifactsLoading"
                  :error="artifactsError"
                  :empty="!artifacts.length"
                  empty-title="暂无产物"
                  empty-text="助手交付的文件会显示在这里。"
                  @retry="loadArtifacts"
                >
                  <ul>
                    <li v-for="file in artifacts.slice(0, 6)" :key="file.path">
                      <button :title="file.path" @click="choose(file)">
                        <FileTypeIcon :name="file.name" :size="19" /><span
                          >{{ file.name
                          }}<time
                            v-if="modifiedTime(file.modified_at)"
                            :datetime="file.modified_at"
                            :title="`更新时间 ${new Date(file.modified_at).toLocaleString()}`"
                            >{{ modifiedTime(file.modified_at) }}</time
                          ></span
                        >
                      </button>
                    </li>
                  </ul>
                </AsyncState>
              </section>
            </div>
          </section>
          <CollaboratorPanel
            v-else-if="tab === 'worker' && activeWorker"
            :key="activeWorker.worker_session_id"
            :id="`collaborator-window-${activeWorker.worker_session_id}`"
            :progress="activeWorker"
            @back="backFromWorker"
            @file="openFile($event, 'work')"
          />
          <KnowledgeSourcesView
            v-else-if="tab === 'sources'"
            :references="sourceReferences"
          />
          <section v-else-if="tab === 'plan'" class="plan">
            <div v-if="!plan.length" class="empty-message">
              <h3>暂无计划</h3>
              <p>当助手创建任务计划时，进度会显示在这里。</p>
            </div>
            <ul v-else>
              <li v-for="item in plan" :key="item.id">
                <span class="plan-status">{{
                  item.status === "completed"
                    ? "✓"
                    : item.status === "in_progress"
                      ? "◌"
                      : "○"
                }}</span
                ><span>{{ item.subject }}</span
                ><small>{{
                  taskStateLabels[item.status] || item.status
                }}</small>
              </li>
            </ul>
          </section>
          <template v-else-if="tab === 'workspace' || tab === 'artifacts'"
            ><div class="list-toolbar">
              <div class="breadcrumb">
                <button @click="navigate(null)">
                  {{ tab === "artifacts" ? "产物" : "工作空间" }}</button
                ><template v-for="(part, index) in crumbs" :key="index"
                  ><span>/</span
                  ><button @click="navigate(part.location)">
                    {{ part.label }}
                  </button></template
                >
              </div>
              <button
                v-if="!selecting && projectId"
                class="back multi new-folder"
                :disabled="loading || !!error || uploading || deleting"
                @click="newFolder = displayedFolder()"
              >
                <FolderPlus :size="15" aria-hidden="true" />新建文件夹
              </button>
              <button
                v-if="!selecting && files.some((f) => f.path)"
                class="back multi"
                :disabled="loading || !!error || uploading"
                @click="selecting = true"
              >
                多选
              </button>
              <button
                v-if="selecting"
                class="back multi"
                @click="clearSelection"
              >
                {{ downloading ? "取消打包" : "取消" }}
              </button>
              <label
                v-if="!selecting && tab === 'workspace' && scopeId"
                class="upload"
                :title="
                  displayedLocation && displayedLocation.area !== 'uploads'
                    ? '上传到工作空间根目录，可多选'
                    : '上传到当前目录，可多选'
                "
                ><span aria-live="polite">{{ uploadProgress || "上传" }}</span
                ><input
                  type="file"
                  multiple
                  :disabled="uploading || loading || !!error"
                  @change="upload"
              /></label>
            </div>
            <p
              v-if="tab === 'workspace' && uploadError"
              class="error upload-error"
              role="alert"
            >
              {{ uploadError }}
            </p>
            <div v-if="selecting" class="selection-tools">
              <label
                ><input
                  type="checkbox"
                  :checked="all"
                  :indeterminate="paths.size > 0 && !all"
                  :disabled="downloading"
                  @change="toggleAll"
                />全选已加载</label
              >
              <button
                class="back batch-delete"
                :disabled="
                  !paths.size || downloading || loading || deleting || !!error
                "
                @click="requestDelete()"
              >
                <AppIcon name="trash" :size="14" />
                批量删除
              </button>
              <button
                class="back"
                :disabled="!paths.size || downloading || loading || !!error"
                @click="download"
              >
                <AppIcon name="download" :size="14" />
                {{ downloading ? "正在打包…" : `打包下载 (${paths.size})` }}
              </button>
            </div>
            <p v-if="downloadError" class="error upload-error" role="alert">
              {{ downloadError }}
            </p>
            <p v-if="downloading && downloadName" class="packing" role="status">
              {{ downloadName }}
            </p>
            <div
              v-if="files.length && (error || (loading && !loadingMore))"
              class="directory-status"
              role="status"
            >
              <template v-if="error">
                <span>{{ error }}</span>
                <button class="back" @click="load(loadingMore)">
                  重新加载
                </button>
              </template>
              <span v-else
                >正在加载{{
                  currentLocation?.path ||
                  workspaceAreaLabel[currentLocation?.area || "uploads"] ||
                  "工作空间"
                }}…</span
              >
            </div>
            <div ref="fileTree" class="file-tree" :aria-busy="loading">
              <AsyncState
                :loading="loading && !files.length"
                :error="files.length ? '' : error"
                :empty="!files.length"
                :empty-title="
                  scopeId
                    ? tab === 'artifacts'
                      ? '暂无产物'
                      : '暂无文件'
                    : '尚未选择项目'
                "
                :empty-text="
                  scopeId
                    ? '当前项目的资料和过程文件会显示在这里。'
                    : '选择项目后可上传资料并查看项目文件。'
                "
                @retry="load()"
                ><div
                  v-for="file in files"
                  :key="`${file.area}:${file.is_directory}:${file.path}`"
                  class="file-row"
                  @click="clickRow(file)"
                  :class="{
                    'is-hidden-directory':
                      tab === 'workspace' &&
                      !displayedLocation &&
                      file.area === 'work' &&
                      file.is_directory,
                  }"
                >
                  <input
                    v-if="selecting && file.path"
                    type="checkbox"
                    v-model="paths"
                    :value="file.path"
                    :aria-label="`选择${file.name}`"
                    :disabled="downloading"
                    @click.stop
                  />
                  <button
                    type="button"
                    class="file-open"
                    :disabled="downloading"
                    @click.stop="clickRow(file)"
                  >
                    <AppIcon
                      v-if="file.is_directory"
                      name="folder"
                      :size="24"
                    />
                    <FileTypeIcon v-else :name="file.name" :size="26" />
                    <span :title="file.name"
                      >{{ file.name
                      }}<time
                        v-if="modifiedTime(file.modified_at)"
                        :datetime="file.modified_at"
                        :title="`更新时间 ${new Date(file.modified_at).toLocaleString()}`"
                        >{{ modifiedTime(file.modified_at) }}</time
                      ></span
                    ><small v-if="!file.is_directory"
                      >{{ Math.ceil(file.size / 1024) }} KB</small
                    ><AppIcon v-else name="chevron" :size="12" />
                  </button>
                  <button
                    v-if="file.path && !selecting"
                    type="button"
                    class="file-delete"
                    :aria-label="`删除${file.name}`"
                    :disabled="deleting || uploading || loading || !!error"
                    @click.stop="requestDelete(file)"
                  >
                    <AppIcon name="trash" :size="16" />
                  </button>
                </div>
                <button
                  v-if="fileCursor && !error && (!loading || loadingMore)"
                  class="back directory-more"
                  :disabled="loading"
                  @click="load(true)"
                >
                  {{ loading ? "正在加载…" : "加载更多" }}
                </button>
              </AsyncState>
            </div></template
          >
        </div>
        <section
          v-show="tab === 'preview'"
          class="preview-view"
          :inert="tab !== 'preview'"
        >
          <template v-if="projectId">
            <div
              v-for="item in previewTabs"
              :key="previewKey(item)"
              v-show="activePreview === previewKey(item)"
              class="preview-document"
              role="tabpanel"
              :id="panelId(item.id)"
              :aria-labelledby="tabId(item.id)"
              :inert="activePreview !== previewKey(item)"
            >
              <FilePreview
                v-if="item.loaded"
                :ref="(node) => registerPreview(node, previewKey(item))"
                :project-id="projectId"
                :area="item.area"
                :path="item.path"
                :active="
                  visible &&
                  tab === 'preview' &&
                  activePreview === previewKey(item)
                "
                :anchor="item.anchor"
                @reference="(value, accept) => emit('reference', value, accept)"
                @saved="emit('uploaded')"
              />
            </div>
          </template>
        </section>
      </div></aside
  ></Transition>
  <WorkspaceFolderDialog
    v-if="newFolder && projectId"
    :project-id="projectId"
    :location="newFolder"
    @cancel="newFolder = null"
    @created="folderCreated"
  />
  <WorkspaceDeleteDialog
    v-if="deleteTarget"
    :items="deleteTarget.items"
    :batch="deleteTarget.batch"
    :pending="deleting"
    :error="deleteError"
    @cancel="deleteTarget = null"
    @confirm="deleteFile"
  />
</template>
<style scoped src="./WorkspacePanel.css"></style>
