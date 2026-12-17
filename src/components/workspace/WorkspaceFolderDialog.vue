<script setup lang="ts">
import { computed, ref } from "vue";
import { errorText } from "../../api/http";
import { manager } from "../../api/manager";
import type { WorkspaceLocation } from "../../domain/workspaceView";
import DialogShell from "../common/DialogShell.vue";

const props = defineProps<{ projectId: string; location: WorkspaceLocation }>();
const emit = defineEmits<{ cancel: []; created: [] }>();
const name = ref("");
const pending = ref(false);
const error = ref("");
const invalid = computed(() => {
  const value = name.value.trim();
  if (value === "." || value === ".." || /[/\\\x00-\x1f]/.test(value))
    return "请输入文件夹名称，不能包含路径或特殊字符。";
  if (new TextEncoder().encode(value).length > 255) return "文件夹名称过长。";
  return "";
});
async function create() {
  if (pending.value || !name.value.trim() || invalid.value) return;
  pending.value = true;
  error.value = "";
  try {
    const { area, path } = props.location;
    await manager.createFolder(props.projectId, area, path, name.value.trim());
    emit("created");
  } catch (e) {
    error.value = errorText(e);
  } finally {
    pending.value = false;
  }
}
</script>
<template>
  <DialogShell
    open
    label="新建文件夹"
    :width="420"
    @close="!pending && emit('cancel')"
  >
    <form class="form-stack" @submit.prevent="create">
      <h2>新建文件夹</h2>
      <input
        v-model="name"
        autofocus
        aria-label="文件夹名称"
        placeholder="输入文件夹名称"
        :disabled="pending"
        @input="error = ''"
      />
      <p v-if="invalid || error" class="error" role="alert">
        {{ invalid || error }}
      </p>
      <div class="form-actions">
        <t-button
          variant="outline"
          type="button"
          :disabled="pending"
          @click="emit('cancel')"
          >取消</t-button
        >
        <t-button
          theme="primary"
          type="submit"
          :loading="pending"
          :disabled="!name.trim() || !!invalid"
          >创建</t-button
        >
      </div>
    </form>
  </DialogShell>
</template>
<style scoped>
form {
  padding: 24px;
}
h2 {
  margin: 0;
  font-size: 20px;
  font-weight: 600;
}
input {
  width: 100%;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--bg);
  color: var(--text);
  font-size: 14px;
}
input:focus {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
</style>
