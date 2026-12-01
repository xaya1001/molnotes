<script setup lang="ts">
import { useFigureLibrary } from "./client.ts";
import type { FigureReference } from "../../../shared/chemical-library/types.ts";
import LibraryFigure from "./LibraryFigure.vue";
defineProps<{ reference: FigureReference }>();
const { library, error } = useFigureLibrary();
</script>
<template>
  <LibraryFigure v-if="library" :library="library" :reference="reference" />
  <p v-else-if="error" role="alert">{{ error }}</p>
</template>
