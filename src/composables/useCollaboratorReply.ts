import { computed, ref, shallowRef, watch } from "vue";
import type { Msg } from "@agentscope-ai/agentscope/message";
import type { CollaboratorProgress } from "../types/api";
import { runtime } from "../api/runtime";
import { errorText } from "../api/http";
import { ConversationEvents } from "../domain/agentEventReducer";
import { useChatStream } from "./useChatStream";

/** Only the visible worker tab subscribes. Parent progress contains no tool arguments. */
export function useCollaboratorReply(progress: () => CollaboratorProgress) {
  const reply = shallowRef<Msg>();
  const stream = useChatStream();
  const retry = ref(0);
  const readError = ref("");
  const terminal = computed(() =>
    ["completed", "failed", "interrupted"].includes(progress().status),
  );
  const problem = computed(
    () =>
      readError.value ||
      (!terminal.value && progress().reply_id ? stream.error.value : ""),
  );

  watch(
    [
      () => progress().worker_session_id,
      () => progress().worker_agent_id,
      () => progress().reply_id,
      terminal,
      retry,
    ],
    async ([worker, agent, id, finished], previous, cleanup) => {
      // Keep the live rows (including expanded details) while persistence catches up.
      if (worker !== previous[0] || agent !== previous[1] || id !== previous[2])
        reply.value = undefined;
      readError.value = "";
      if (!id) return;
      const controller = new AbortController();
      const signal = controller.signal;
      cleanup(() => {
        controller.abort();
        stream.stop();
      });
      try {
        for (const delay of finished ? [0, 180, 400, 800, 1400] : [0]) {
          if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
          signal.throwIfAborted();
          const history = await runtime.history(worker, agent, signal);
          signal.throwIfAborted();
          const saved = history.messages.find(
            (m) => m.role === "assistant" && m.id === id,
          );
          if (saved?.finished_at) {
            reply.value = saved;
            return;
          }
          if (finished) continue;

          const state = new ConversationEvents(saved ? [saved] : [], true);
          if (saved) reply.value = saved;
          void stream.start(
            worker,
            agent,
            signal,
            history.event_cursor,
            (event) => {
              if (
                !("reply_id" in event) ||
                event.reply_id !== id ||
                !state.apply(event)
              )
                return;
              const message = state.messages.find(
                (m) => m.role === "assistant" && m.id === id,
              );
              if (message) reply.value = message;
            },
          );
          return;
        }
        if (!reply.value?.finished_at) readError.value = "专家回复暂未同步";
      } catch (cause) {
        if (!signal.aborted) readError.value = errorText(cause);
      }
    },
    { immediate: true },
  );
  return { reply, terminal, problem, retry: () => retry.value++ };
}
