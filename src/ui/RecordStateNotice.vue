<script setup lang="ts">
import type { SiteRecordState } from "./site-records.ts";

/** Why a topic's records are not shown, with where to fix it. */
defineProps<{ state: SiteRecordState }>();
</script>

<template>
  <span v-if="state === 'unreadable'" class="record-notice--unreadable">
    记录无法读取，请到<a href="/review/">复习页</a>导出记录。
  </span>
</template>

<style scoped>
.record-notice--unreadable {
  color: var(--danger);
}
</style>
