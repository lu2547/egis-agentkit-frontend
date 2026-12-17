<script setup lang="ts">
import {
  ArrowLeft,
  Bot,
  ChevronDown,
  LoaderCircle,
  Terminal,
} from "lucide-vue-next";
import { computed, ref, useId, watch } from "vue";
import { errorText } from "../../api/http";
import { runtime } from "../../api/runtime";
import { presentTurn, toolTitle } from "../../domain/turnPresentation";
import type { CollaboratorProgress } from "../../types/api";
import ExpertTrialLinks from "./ExpertTrialLinks.vue";
import MarkdownContent from "./MarkdownContent.vue";
import ProcessActivityRow from "./ProcessActivityRow.vue";

const props = defineProps<{ progress: CollaboratorProgress }>();
defineEmits<{ file: [path: string]; back: [] }>();
const labels = {
  queued: "已派单",
  running: "正在处理",
  waiting: "等待确认",
  completed: "已完成",
  failed: "执行失败",
  interrupted: "已停止",
};
const terminal = computed(() =>
  ["completed", "failed", "interrupted"].includes(props.progress.status),
);
const activityLabels: Record<string, string> = {
  success: "完成",
  error: "失败",
  denied: "已拒绝",
  interrupted: "已停止",
};
const presentation = ref<ReturnType<typeof presentTurn>>();
const retry = ref(0);
const readError = ref("");
const id = useId();

watch(
  [() => props.progress.reply_id, terminal, retry],
  async ([replyId, finished], _, onCleanup) => {
    presentation.value = undefined;
    readError.value = "";
    if (!replyId || !finished) return;
    const controller = new AbortController();
    onCleanup(() => controller.abort());
    try {
      const { worker_session_id: worker, worker_agent_id: agent } =
        props.progress;
      // The terminal SSE frame can arrive just before native message persistence.
      for (const delay of [0, 180, 400, 800, 1400]) {
        if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
        controller.signal.throwIfAborted();
        const history = await runtime.history(worker, agent, controller.signal);
        controller.signal.throwIfAborted();
        const reply = history.messages.find(
          (message) => message.id === replyId,
        );
        if (reply?.finished_at && reply.role === "assistant") {
          presentation.value = presentTurn(reply);
          return;
        }
      }
      readError.value = "专家回复暂未同步";
    } catch (cause) {
      if (!controller.signal.aborted) readError.value = errorText(cause);
    }
  },
  { immediate: true },
);
</script>

<template>
  <section
    class="collaborator-panel"
    :aria-labelledby="id"
    tabindex="-1"
    @keydown.esc="$emit('back')"
  >
    <header>
      <button
        type="button"
        aria-label="返回"
        title="返回"
        @click="$emit('back')"
      >
        <ArrowLeft :size="18" />
      </button>
      <Bot :size="18" aria-hidden="true" />
      <strong :id="id" :title="progress.display_name">{{
        progress.display_name
      }}</strong>
      <span role="status">
        <LoaderCircle
          v-if="progress.status === 'running'"
          class="spin"
          :size="14"
        />
        {{ labels[progress.status] }}
      </span>
    </header>
    <div class="worker-body">
      <template v-for="entry in presentation?.entries" :key="entry.id">
        <details v-if="entry.type === 'activities'" open>
          <summary>
            <ChevronDown :size="14" />{{
              entry.toolCount ? `执行工具 ${entry.toolCount} 次` : "思考过程"
            }}
          </summary>
          <ol>
            <li v-for="item in entry.items" :key="item.id">
              <ProcessActivityRow
                :activity="item"
                @file="$emit('file', $event)"
              />
            </li>
          </ol>
        </details>
        <MarkdownContent
          v-else
          :text="entry.text"
          @file="$emit('file', $event)"
        />
      </template>
      <details
        v-if="!presentation?.toolCount && progress.activities.length"
        open
      >
        <summary>
          <ChevronDown :size="14" />执行工具 {{ progress.activities.length }} 次
        </summary>
        <ol>
          <li
            v-for="activity in progress.activities"
            :key="activity.id"
            class="live-action"
          >
            <Terminal :size="15" aria-hidden="true" />
            <span
              :class="{
                'running-shimmer': !terminal && activity.state === 'running',
              }"
              >{{ toolTitle(activity.name) }}</span
            >
            <small>{{
              activityLabels[activity.state] || (terminal ? "已结束" : "处理中")
            }}</small>
          </li>
        </ol>
      </details>
      <p v-if="!terminal && !progress.activities.length">
        {{ progress.status === "waiting" ? "等待确认" : "正在准备任务…" }}
      </p>
      <MarkdownContent
        v-if="presentation?.answer"
        :text="presentation.answer"
        @file="$emit('file', $event)"
      />
      <ExpertTrialLinks
        v-if="presentation"
        :trials="presentation.expertTrials"
      />
      <p v-if="readError" role="alert">
        {{ readError }} <button @click="retry++">重试</button>
      </p>
    </div>
  </section>
</template>
<style scoped>
.collaborator-panel {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  outline: none;
}
header,
header span,
summary,
.live-action {
  display: flex;
  align-items: center;
  gap: 9px;
}
header {
  padding: 10px 15px;
  border-bottom: 1px solid var(--border);
}
strong {
  flex: 1;
  font-size: 15px;
  font-weight: 550;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
button {
  display: inline-flex;
  align-items: center;
  background: none;
  color: var(--muted);
  padding: 6px;
  border: 0;
  border-radius: 6px;
}
button:hover {
  background: var(--hover);
  color: var(--text);
}
header span,
small,
p {
  color: var(--muted);
  font-size: 12px;
}
.worker-body {
  overflow: auto;
  overflow-wrap: anywhere;
  padding: 20px 22px 40px;
  font-size: 14px;
  line-height: 1.7;
}
details {
  color: var(--muted);
  margin: 0 0 16px;
  font-size: 13px;
}
summary {
  cursor: pointer;
  padding-block: 4px;
  list-style: none;
}
summary::-webkit-details-marker {
  display: none;
}
details:not([open]) summary svg {
  transform: rotate(-90deg);
}
ol {
  padding-inline-start: 16px;
  margin: 8px 0 8px 6px;
  list-style: none;
  border-left: 1px solid var(--border);
}
.live-action {
  min-height: 32px;
}
.live-action span {
  flex: 1;
}
.spin {
  animation: spin 1s linear infinite;
}
@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
@media (prefers-reduced-motion: reduce) {
  .spin {
    animation: none;
  }
}
</style>
