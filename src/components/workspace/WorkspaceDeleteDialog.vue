<script setup lang="ts">
import { computed } from "vue";
import DialogShell from "../common/DialogShell.vue";
import type { WorkspaceFile } from "../../types/api";
const props = defineProps<{
  items: WorkspaceFile[];
  batch: boolean;
  pending: boolean;
  error: string;
}>();
defineEmits<{ cancel: []; confirm: [] }>();
const folders = computed(
  () => props.items.filter((item) => item.is_directory).length,
);
const title = computed(() =>
  props.batch ? "批量删除" : folders.value ? "删除文件夹" : "删除文件",
);
</script>
<template>
  <DialogShell open :label="title" @close="!pending && $emit('cancel')">
    <div class="delete-content">
      <h2>{{ batch ? `删除选中的 ${items.length} 项` : title }}？</h2>
      <ul v-if="batch" class="delete-items">
        <li v-for="item in items" :key="item.path">
          {{ item.name }}{{ item.is_directory ? "（文件夹）" : "" }}
        </li>
      </ul>
      <p v-if="batch" class="delete-description">
        <template v-if="folders">所选文件夹及其全部内容将一并删除。</template
        >删除后无法恢复，同项目的其他对话也会受到影响。
      </p>
      <p v-else class="delete-description">
        “{{ items[0]?.name }}”{{
          folders ? "及其全部内容" : ""
        }}将从当前项目删除，同项目的其他对话也会受到影响。
      </p>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <div class="form-actions">
        <t-button variant="outline" :disabled="pending" @click="$emit('cancel')"
          >取消</t-button
        >
        <t-button theme="danger" :loading="pending" @click="$emit('confirm')">{{
          error && batch ? "重试" : "删除"
        }}</t-button>
      </div>
    </div>
  </DialogShell>
</template>
<style scoped src="./WorkspaceDeleteDialog.css"></style>
