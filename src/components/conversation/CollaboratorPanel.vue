<script setup lang="ts">
import {
  ArrowLeft,
  Bot,
  ChevronDown,
  LoaderCircle,
  Terminal,
} from "lucide-vue-next";
import { computed, ref, useId } from "vue";
import { useCollaboratorReply } from "../../composables/useCollaboratorReply";
import { useSkillNames } from "../../composables/useSkillNames";
import { useScrollFollower } from "../../composables/useScrollFollower";
import { replyErrorText } from "../../domain/chatErrors";
import { presentTurn, toolTitle } from "../../domain/turnPresentation";
import type { CollaboratorProgress } from "../../types/api";
import ExpertTrialLinks from "./ExpertTrialLinks.vue";
import MarkdownContent from "./MarkdownContent.vue";
import TurnProcess from "./TurnProcess.vue";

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
const activityLabels: Record<string, string> = {
  success: "完成",
  error: "失败",
  denied: "已拒绝",
  interrupted: "已停止",
};
const id = useId();
const { reply, terminal, problem, retry } = useCollaboratorReply(
  () => props.progress,
);
const skillNames = useSkillNames(() => (reply.value ? [reply.value] : []));
const presentation = computed(() =>
  reply.value ? presentTurn(reply.value, skillNames.value) : undefined,
);
const replyError = computed(() =>
  replyErrorText(
    reply.value?.error ||
      (reply.value?.finished_reason === "error" ? {} : null),
  ),
);
const viewport = ref<HTMLElement | null>(null);
const content = ref<HTMLElement | null>(null);
const { onScroll } = useScrollFollower(viewport, content);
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
    <div ref="viewport" class="worker-body" @scroll.passive="onScroll">
      <div ref="content" :key="progress.reply_id">
        <TurnProcess
          v-if="reply && presentation"
          :message="reply"
          :entries="presentation.entries"
          :tool-count="presentation.toolCount"
          initially-open
          @file="$emit('file', $event)"
        />
        <details
          v-if="!presentation?.toolCount && progress.activities.length"
          open
        >
          <summary>
            <ChevronDown :size="14" />执行工具
            {{ progress.activities.length }} 次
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
                activityLabels[activity.state] ||
                (terminal ? "已结束" : "处理中")
              }}</small>
            </li>
          </ol>
        </details>
        <p v-if="!terminal && !reply && !progress.activities.length">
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
        <p v-if="replyError" role="alert">{{ replyError }}</p>
        <p v-if="problem" role="alert">
          {{ problem }} <button @click="retry">重试</button>
        </p>
      </div>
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
  flex: 1;
  min-height: 0;
  overflow: auto;
  overscroll-behavior: contain;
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
