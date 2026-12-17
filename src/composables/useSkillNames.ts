import { computed, watch } from "vue";
import type { Msg } from "@agentscope-ai/agentscope/message";
import { manager } from "../api/manager";
import { useAsyncData } from "./useAsyncData";

export function useSkillNames(messages: () => Msg[]) {
  const calledSkills = computed(() => [
    ...new Set(
      messages().flatMap((message) =>
        message.content.flatMap((block) => {
          if (block.type !== "tool_call" || block.name !== "Skill") return [];
          try {
            const input = JSON.parse(block.input) as { skill?: unknown };
            return typeof input.skill === "string" ? [input.skill] : [];
          } catch {
            return [];
          }
        }),
      ),
    ),
  ]);
  const { data: skills, load: loadSkills } = useAsyncData(async () => {
    const names = calledSkills.value;
    const pages = await Promise.all(
      Array.from({ length: Math.ceil(names.length / 100) }, (_, index) =>
        manager.skillNames(names.slice(index * 100, (index + 1) * 100)),
      ),
    );
    return { items: pages.flatMap((page) => page.items) };
  });
  const skillNames = computed(() => {
    const names = new Map<string, string>();
    for (const skill of skills.value?.items ?? []) {
      if (skill.runtime_name) names.set(skill.runtime_name, skill.display_name);
    }
    return names;
  });
  watch(
    () => calledSkills.value.join("\0"),
    (names) => {
      if (names) void loadSkills();
    },
    { immediate: true },
  );
  return skillNames;
}
