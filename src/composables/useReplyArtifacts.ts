import { computed, ref, watch, type Ref } from "vue";
import { manager } from "../api/manager";
import { groupReplyArtifacts } from "../domain/replyArtifacts";
import type { ReplyArtifact } from "../types/api";

/** One manifest per session. Each card belongs to the reply that wrote the file. */
export function useReplyArtifacts(sessionId: Ref<string>, revision: Ref<string>) {
  const files = ref<ReplyArtifact[]>([]);
  watch(
    [sessionId, revision],
    async ([id], previous, onCleanup) => {
      if (id !== previous?.[0]) files.value = [];
      if (!id) return;
      const controller = new AbortController();
      onCleanup(() => controller.abort());
      try {
        const result = await manager.sessionArtifacts(id, controller.signal);
        if (!controller.signal.aborted) files.value = result.items;
      } catch {
        // Keep known deliveries if a background refresh fails.
      }
    },
    { immediate: true },
  );
  return computed(() => groupReplyArtifacts(files.value));
}
