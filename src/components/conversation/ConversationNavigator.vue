<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { Bookmark, MoreHorizontal } from "lucide-vue-next";
import type { Msg } from "@agentscope-ai/agentscope/message";
import { useIdentity } from "../../composables/useIdentity";
import type { ConversationTimelineItem } from "../../domain/conversationTimeline";
import { userMessageText } from "../../domain/userMessageEditing";
import {
  getMessageProjectFiles,
  getMessageReferences,
} from "../../domain/previewReferences";
import { presentTurn } from "../../domain/turnPresentation";

const props = defineProps<{
  timeline: ConversationTimelineItem[];
  viewport: HTMLElement | null;
  sessionId?: string;
  hasMore: boolean;
  loading: boolean;
}>();
const emit = defineEmits<{ jump: [id: string]; older: [] }>();
const rail = ref<HTMLElement>();
const track = ref<HTMLElement>();
const current = ref("");
const selected = ref("");
const top = ref(0);

// Use display order so a follow-up inserted during a reply gets its own segment.
const turns = computed(() => {
  const items: { question: Msg; reply?: Msg }[] = [];
  for (const item of props.timeline) {
    if (item.kind !== "message") continue;
    const message = item.message;
    if (message.role === "user") items.push({ question: message });
    else if (message.role === "assistant" && items.length)
      items[items.length - 1]!.reply = message;
  }
  return items;
});
const preview = computed(() => {
  if (!selected.value) return;
  const turn = turns.value.find((t) => t.question.id === selected.value);
  if (!turn) return;
  const { question, reply } = turn;
  const prompt =
    userMessageText(question).trim() ||
    getMessageProjectFiles(question)[0]?.name ||
    getMessageReferences(question)[0]?.path.split("/").pop() ||
    "附件消息";
  return {
    prompt: prompt.slice(0, 140),
    answer: reply ? presentTurn(reply).answer.trim().slice(0, 400) : "",
  };
});

const { user } = useIdentity();
const storageKey = computed(() =>
  user.value && props.sessionId
    ? "egis_turn_bookmarks:" + user.value.user_id + ":" + props.sessionId
    : "",
);
const bookmarks = ref(new Set<string>());
watch(
  storageKey,
  (key) => {
    bookmarks.value.clear();
    try {
      const ids = key && JSON.parse(localStorage.getItem(key) || "[]");
      if (Array.isArray(ids))
        bookmarks.value = new Set(ids.filter((id) => typeof id === "string"));
    } catch {
      /* Storage may be disabled. */
    }
  },
  { immediate: true },
);
function toggleBookmark() {
  const ids = bookmarks.value;
  if (!ids.delete(selected.value)) ids.add(selected.value);
  const key = storageKey.value;
  if (!key) return;
  try {
    if (ids.size) localStorage.setItem(key, JSON.stringify([...ids]));
    else localStorage.removeItem(key);
  } catch {
    /* Keep in-memory bookmarks for this chat. */
  }
}

function revealTick(tick: HTMLElement) {
  const el = track.value;
  if (!el) return;
  if (tick.offsetTop < el.scrollTop) el.scrollTop = tick.offsetTop;
  else if (tick.offsetTop + tick.offsetHeight > el.scrollTop + el.clientHeight)
    el.scrollTop = tick.offsetTop + tick.offsetHeight - el.clientHeight;
}
function positionPreview() {
  const tick = track.value?.querySelector<HTMLElement>(".previewed");
  if (tick && rail.value)
    top.value =
      tick.getBoundingClientRect().top -
      rail.value.getBoundingClientRect().top +
      tick.offsetHeight / 2;
}
watch(selected, positionPreview, { flush: "post" });

// Observe the message column once, without measuring every message on each stream delta.
watch(
  [
    () => props.viewport,
    () => turns.value.map((t) => t.question.id).join("\0"),
  ],
  ([viewport], _, cleanup) => {
    if (!viewport) return;
    const anchors = viewport.querySelectorAll<HTMLElement>(
      ".message-entry.user-turn",
    );
    const ticks = track.value?.querySelectorAll<HTMLElement>(".turn-tick");
    if (selected.value && !preview.value) close();
    let frame = 0;
    function sync() {
      frame = 0;
      if (!viewport || !anchors.length) return;
      let low = 0,
        high = anchors.length - 1;
      if (
        viewport.scrollTop + viewport.clientHeight >=
        viewport.scrollHeight - 3
      )
        low = high;
      else {
        const line = viewport.getBoundingClientRect().top + 32;
        while (low < high) {
          const mid = Math.ceil((low + high) / 2);
          if (anchors[mid]!.getBoundingClientRect().top <= line) low = mid;
          else high = mid - 1;
        }
      }
      current.value = anchors[low]!.dataset.messageId!;
      if (selected.value) positionPreview();
      else {
        const tick = ticks?.[low];
        if (tick && !track.value?.matches(":hover, :focus-within"))
          revealTick(tick);
      }
    }
    function schedule() {
      if (!frame) frame = requestAnimationFrame(sync);
    }
    const observer = new ResizeObserver(schedule);
    observer.observe(viewport);
    if (viewport.firstElementChild)
      observer.observe(viewport.firstElementChild);
    viewport.addEventListener("scroll", schedule, { passive: true });
    schedule();
    cleanup(() => {
      observer.disconnect();
      viewport.removeEventListener("scroll", schedule);
      cancelAnimationFrame(frame);
    });
  },
  { flush: "post", immediate: true },
);

function close() {
  selected.value = "";
}
function jump(id: string) {
  close();
  emit("jump", id);
}
function activate(event: MouseEvent, id: string) {
  if ((event as PointerEvent).pointerType === "touch" && selected.value !== id)
    selected.value = id;
  else jump(id);
}
function move(event: KeyboardEvent, index: number) {
  const last = turns.value.length - 1;
  const target = {
    ArrowDown: Math.min(index + 1, last),
    ArrowUp: Math.max(index - 1, 0),
    Home: 0,
    End: last,
  }[event.key];
  if (target === undefined) return;
  event.preventDefault();
  const tick = track.value?.querySelectorAll<HTMLElement>(".turn-tick")[target];
  if (!tick) return;
  revealTick(tick);
  tick.focus({ preventScroll: true });
  selected.value = turns.value[target]!.question.id;
  positionPreview();
}
watch(
  () => !!selected.value,
  (open, _, cleanup) => {
    if (!open) return;
    const listeners = new AbortController();
    document.addEventListener(
      "pointerdown",
      (event) => {
        if (!rail.value?.contains(event.target as Node)) close();
      },
      { signal: listeners.signal },
    );
    document.addEventListener(
      "keydown",
      (event) => {
        if (event.key === "Escape") close();
      },
      { signal: listeners.signal },
    );
    cleanup(() => listeners.abort());
  },
);
</script>
<template>
  <nav
    v-if="turns.length || hasMore"
    ref="rail"
    class="turn-navigation"
    aria-label="对话导航"
    @pointerleave="$event.pointerType === 'mouse' && close()"
    @focusout="!rail?.contains($event.relatedTarget as Node | null) && close()"
  >
    <div ref="track" class="turn-track" @scroll.passive="positionPreview">
      <button
        v-if="hasMore"
        type="button"
        class="earlier"
        title="加载更早的对话"
        aria-label="加载更早的对话"
        :disabled="loading"
        @pointerenter="close"
        @click="emit('older')"
      >
        <MoreHorizontal :size="14" />
      </button>
      <button
        v-for="({ question }, index) in turns"
        :key="question.id"
        type="button"
        class="turn-tick"
        :class="{
          bookmarked: bookmarks.has(question.id),
          previewed: selected === question.id,
        }"
        :aria-current="current === question.id ? 'location' : undefined"
        :aria-label="`第 ${index + 1} 轮对话${bookmarks.has(question.id) ? '，已添加书签' : ''}`"
        :tabindex="
          (selected || current || turns[0]?.question.id) === question.id
            ? 0
            : -1
        "
        @pointerenter="
          $event.pointerType !== 'touch' && (selected = question.id)
        "
        @focus="
          ($event.target as HTMLElement).matches(':focus-visible') &&
          (selected = question.id)
        "
        @keydown="move($event, index)"
        @click="activate($event, question.id)"
      />
    </div>
    <div
      v-if="preview"
      class="turn-preview"
      :style="{ '--anchor-y': top + 'px' }"
    >
      <div class="preview-card">
        <button type="button" class="preview-text" @click="jump(selected)">
          <span class="question">{{ preview.prompt }}</span>
          <span v-if="preview.answer" class="answer">{{ preview.answer }}</span>
        </button>
        <button
          type="button"
          class="bookmark"
          :aria-pressed="bookmarks.has(selected)"
          :aria-label="bookmarks.has(selected) ? '移除书签' : '添加书签'"
          @click="toggleBookmark"
        >
          <Bookmark
            :size="15"
            :fill="bookmarks.has(selected) ? 'currentColor' : 'none'"
          />
        </button>
      </div>
    </div>
  </nav>
</template>
<style scoped src="../../styles/components/conversation-navigator.css"></style>
