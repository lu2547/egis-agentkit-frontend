<script setup lang="ts">
import { computed, ref, watch } from "vue";
import {
  Bot,
  ChevronRight,
  CircleCheck,
  Folder,
  ListTree,
  X,
} from "lucide-vue-next";
import { manager } from "../../api/manager";
import type { PlanItem } from "../../domain/workspacePlan";
import type { CollaboratorProgress, WorkspaceFile } from "../../types/api";
import FileTypeIcon from "../common/FileTypeIcon.vue";

const props = defineProps<{
  projectId: string;
  revision: string;
  plan: PlanItem[];
  workers: CollaboratorProgress[];
  outputs: WorkspaceFile[];
}>();
defineEmits<{
  worker: [id: string];
  page: [page: "workspace" | "plan" | "artifacts"];
  file: [file: WorkspaceFile];
}>();
const expanded = ref(false);
const active = computed(
  () =>
    props.plan.find((item) => item.status === "in_progress") ||
    props.plan.find((item) => item.status !== "completed") ||
    props.plan.at(-1),
);
const completed = computed(
  () => props.plan.filter((item) => item.status === "completed").length,
);
const running = (worker: CollaboratorProgress) =>
  ["queued", "running", "waiting"].includes(worker.status);
const ordered = computed(() =>
  [...props.workers].sort((a, b) => Number(running(b)) - Number(running(a))),
);
const statuses = {
  queued: "已派单",
  running: "正在运行",
  waiting: "等待确认",
  completed: "已结束",
  interrupted: "已停止",
  failed: "执行失败",
};
const sections = [
  { area: "uploads", label: "来源", page: "workspace", empty: "暂无上传文件" },
  {
    area: "artifacts",
    label: "输出内容",
    page: "artifacts",
    empty: "暂无产物",
  },
] as const;
type Area = (typeof sections)[number]["area"];
const lists = ref<Partial<Record<Area, WorkspaceFile[]>>>({});
const errors = ref<Partial<Record<Area, boolean>>>({});
watch(
  [() => props.projectId, () => props.revision],
  ([project], previous, cleanup) => {
    if (previous?.[0] !== project) lists.value = {};
    const controller = new AbortController();
    cleanup(() => controller.abort());
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(15000),
    ]);
    for (const { area } of sections) {
      errors.value[area] = false;
      // Opening the summary must never trigger a recursive project walk.
      manager
        .files(project, area, "", signal, false, { limit: 6 })
        .then((result) => {
          if (!signal.aborted)
            lists.value[area] = result.items.map((file) => ({ ...file, area }));
        })
        .catch(() => {
          if (!controller.signal.aborted) errors.value[area] = true;
        });
    }
  },
  { immediate: true },
);
const displayed = computed(() => {
  const outputs = new Map<string, WorkspaceFile>();
  for (const file of [...props.outputs, ...(lists.value.artifacts ?? [])])
    outputs.set(file.path, { ...file, area: "artifacts" });
  return {
    uploads: (lists.value.uploads ?? []).slice(0, 3),
    artifacts: [...outputs.values()]
      .sort((a, b) => Date.parse(b.modified_at) - Date.parse(a.modified_at))
      .slice(0, 3),
  };
});
</script>
<template>
  <div
    class="overview-slot"
    :class="{ expanded }"
    @keydown.esc="expanded = false"
  >
    <button
      type="button"
      class="compact"
      :aria-expanded="expanded"
      aria-label="切换工作区概览"
      @click="expanded = !expanded"
    >
      <X v-if="expanded" :size="17" /><ListTree v-else :size="17" />
    </button>
    <aside class="workspace-overview" aria-label="工作区概览">
      <details open>
        <summary>
          计划 <span v-if="plan.length">{{ completed }}/{{ plan.length }}</span
          ><ChevronRight :size="15" />
        </summary>
        <button v-if="active" class="item" @click="$emit('page', 'plan')">
          <CircleCheck
            :size="15"
            v-if="active.status === 'completed'"
          /><span>{{ active.subject }}</span>
        </button>
        <p v-else>暂无计划</p>
      </details>
      <details open>
        <summary>
          子智能体<span v-if="workers.length">{{ workers.length }}</span>
          <ChevronRight :size="15" />
        </summary>
        <div v-if="workers.length" class="workers">
          <button
            class="item"
            v-for="worker in ordered"
            :key="worker.worker_session_id"
            @click="$emit('worker', worker.worker_session_id)"
          >
            <Bot :size="16" :class="{ active: running(worker) }" />
            <span :title="worker.display_name">{{ worker.display_name }}</span>
            <small>{{ statuses[worker.status] }}</small>
          </button>
        </div>
        <p v-else>暂无子智能体</p>
      </details>
      <details v-for="part in sections" :key="part.area" open>
        <summary>{{ part.label }}<ChevronRight :size="15" /></summary>
        <button
          v-for="file in displayed[part.area]"
          :key="file.path"
          class="item"
          :title="file.path"
          @click="$emit('file', file)"
        >
          <Folder v-if="file.is_directory" :size="16" />
          <FileTypeIcon v-else :name="file.name" :size="17" /><span>{{
            file.name
          }}</span>
        </button>
        <button
          v-if="errors[part.area]"
          class="all"
          @click="$emit('page', part.page)"
        >
          加载失败，打开目录重试
        </button>
        <button
          v-else-if="displayed[part.area].length"
          class="all"
          @click="$emit('page', part.page)"
        >
          查看全部
        </button>
        <p v-else>{{ lists[part.area] ? part.empty : "正在加载…" }}</p>
      </details>
    </aside>
  </div>
</template>
<style scoped>
.overview-slot {
  width: min(240px, calc(100vw - 32px));
  margin: calc(var(--conversation-header-height) + 16px) 16px 16px 8px;
  flex: none;
  align-self: flex-start;
  z-index: 6;
}
.workspace-overview {
  max-height: min(
    330px,
    calc(100dvh - var(--conversation-header-height) - 32px)
  );
  overflow: auto;
  overscroll-behavior: contain;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 2px 12px;
  font-size: 13px;
  color: var(--muted);
}
details {
  padding: 5px 0;
}
details + details {
  border-top: 1px solid var(--border);
}
summary,
button {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
button {
  padding: 3px 0;
  border: none;
  background: none;
  font: inherit;
  color: inherit;
  cursor: pointer;
  text-align: left;
}
button:hover,
button:focus-visible,
summary:hover,
summary:focus-visible {
  color: var(--text);
}
summary {
  min-height: 26px;
  cursor: pointer;
  list-style: none;
}
summary::-webkit-details-marker {
  display: none;
}
details[open] > summary svg {
  transform: rotate(90deg);
}
summary svg,
summary span,
small {
  margin-left: auto;
  flex: none;
}
summary span + svg {
  margin-left: 0;
}
.item {
  color: var(--text);
  line-height: 20px;
}
.item:hover span {
  text-decoration: underline;
  text-underline-offset: 3px;
}
.item span {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.item svg,
.item img {
  flex: none;
}
.active {
  color: var(--accent);
}
small,
p,
.all {
  color: var(--muted);
  font-size: 12px;
}
p {
  margin: 0;
  padding: 3px 0;
}
.all {
  padding: 2px 0 1px 25px;
  line-height: 17px;
}
.workers {
  max-height: 150px;
  overflow: auto;
}
.compact {
  display: none;
}
@container conversation (max-width: 940px) {
  .overview-slot {
    position: absolute;
    right: 12px;
    top: calc(var(--conversation-header-height) + 12px);
    margin: 0;
    pointer-events: none;
  }
  .compact {
    pointer-events: auto;
    display: grid;
    place-items: center;
    margin-left: auto;
    width: 32px;
    height: 32px;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 50%;
  }
  .workspace-overview {
    display: none;
    pointer-events: auto;
    box-shadow: var(--shadow);
    margin-top: 4px;
    max-height: min(330px, calc(100dvh - 140px));
  }
  .expanded .workspace-overview {
    display: block;
  }
}
</style>
