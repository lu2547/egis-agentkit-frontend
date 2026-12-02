<script setup lang="ts">
import type { missingExpertTrials } from "../../domain/turnPresentation";

defineProps<{ trials: ReturnType<typeof missingExpertTrials> }>();
</script>
<template>
  <p
    v-for="trial in trials"
    :key="trial.path + ':' + trial.query.version"
  >
    <RouterLink class="expert-trial-link" :to="trial">试用这个专家</RouterLink>
  </p>
</template>
<style scoped>
.expert-trial-link {
  text-decoration: underline;
  text-underline-offset: 3px;
}
</style>
