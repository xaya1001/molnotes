<script setup lang="ts">
import { computed, inject, shallowRef, ref, watch } from "vue";
import type {
  Diagnostic,
  FigureReference,
  FigureCardPlan,
  PageLibrary,
} from "../../../shared/chemical-library/types.ts";
import { figureCardPlan } from "../../../shared/chemical-library/views.ts";
import FigureCard from "../FigureCard.vue";
import UiFigure from "../UiFigure.vue";
import ImageViewer from "../ImageViewer.vue";
import { lazyFiguresKey, snapshotRender, snapshotSvg } from "./snapshot-svg.ts";
import { imageSvg } from "./image-svg.ts";
import { moleculeBondLength } from "../chemistry/drawing.ts";
import { useFigureWidths } from "../figure-width.ts";

const props = defineProps<{
  library: PageLibrary;
  reference: FigureReference;
  contained?: boolean;
  scale?: number;
  showDiagnosticMarks?: boolean;
  activeDiagnostic?: number | null;
}>();
const emit = defineEmits<{ diagnostics: [value: Diagnostic[]] }>();
const entry = computed(() => props.library.entries[props.reference.ref]);
const lazy = inject(lazyFiguresKey, false);
const published = computed(() =>
  snapshotRender(props.library, props.reference),
);
const viewing = ref(false);
const host = ref<HTMLElement>();
const root = ref<HTMLElement>();
const error = ref("");
const widths = useFigureWidths(host);
const drawing = shallowRef<{
  svg: SVGSVGElement;
  width: number;
  height: number;
  minimumScale: number;
  diagnostics: Diagnostic[];
  diagnosticMarks?: string;
  marksGroup?: Element;
  original: Element[];
  plans: (FigureCardPlan & { group: Element })[];
}>();

function parseMarksGroup(markup?: string): Element | undefined {
  if (!markup) return undefined;
  const doc = new DOMParser().parseFromString(
    `<svg xmlns="http://www.w3.org/2000/svg">${markup}</svg>`,
    "image/svg+xml",
  );
  return doc.documentElement.firstElementChild ?? undefined;
}

function syncActiveMark(group: Element | undefined, active?: number | null) {
  if (!group) return;
  const hasActive = active !== null && active !== undefined;
  group.classList.toggle("has-active", hasActive);
  for (const mark of group.querySelectorAll(".diagnostic-mark")) {
    const index = Number(mark.getAttribute("data-diagnostic-index"));
    mark.classList.toggle("is-active", hasActive && index === active);
  }
}
const inlineImage = computed(
  () => entry.value?.kind === "image" && !entry.value.crop,
);
async function loadDrawing(target: HTMLElement, signal: AbortSignal) {
  try {
    const result =
      entry.value?.kind === "image"
        ? { ...(await imageSvg(entry.value)), diagnostics: [] }
        : await snapshotSvg(props.library, props.reference, signal);
    if (signal.aborted) return;
    const list = result.svg.querySelector("defs[data-card-plans]");
    const plans = [...(list?.children ?? [])].map((group) => ({
      ...figureCardPlan((name) => group.getAttribute(name)),
      group,
    }));
    list?.remove();
    const marksGroup =
      props.showDiagnosticMarks && "diagnosticMarks" in result
        ? parseMarksGroup(result.diagnosticMarks)
        : undefined;
    syncActiveMark(marksGroup, props.activeDiagnostic);
    drawing.value = {
      ...result,
      marksGroup,
      plans,
      original: [...result.svg.children],
    };
    target.replaceChildren(result.svg);
    error.value = "";
    emit("diagnostics", result.diagnostics);
  } catch (reason) {
    if (!signal.aborted)
      error.value = reason instanceof Error ? reason.message : String(reason);
  }
}
watch(
  [root, () => props.library, () => JSON.stringify(props.reference)],
  ([target], _, cleanup) => {
    if (!target) return;
    drawing.value = undefined;
    error.value = "";
    target.replaceChildren();
    const controller = new AbortController();
    cleanup(() => controller.abort());
    if (lazy && published.value) {
      const observer = new IntersectionObserver(
        ([entry]) => {
          if (!entry.isIntersecting || controller.signal.aborted) return;
          observer.disconnect();
          void loadDrawing(target, controller.signal);
        },
        { rootMargin: "400px 0px" },
      );
      observer.observe(target);
      cleanup(() => observer.disconnect());
    } else {
      void loadDrawing(target, controller.signal);
    }
  },
  { flush: "post" },
);
const choice = computed(() => {
  const plans = drawing.value?.plans ?? published.value?.cardPlans;
  const { reading, wide, desktop } = widths.value;
  if (!plans?.length || drawing.value?.marksGroup) return;
  const pad = desktop ? 34 : 26;
  const phone = plans.at(-1)!;
  if (!desktop) return { plan: phone, wide: undefined };
  function fitting(width: number) {
    return (
      plans!
        .filter((plan) => plan.natural * plan.scale <= width - pad + 1)
        .sort(
          (a, b) => a.rows - b.rows || b.scale - a.scale || a.width - b.width,
        )[0] ?? phone
    );
  }
  const normal = fitting(reading);
  const expanded = props.contained ? normal : fitting(wide);
  return expanded.rows < normal.rows
    ? { plan: expanded, wide }
    : { plan: normal, wide: undefined };
});

const artworkSize = computed(() => {
  const size = drawing.value ?? published.value;
  if (!size) return;
  const plan = choice.value?.plan;
  const width = plan?.natural ?? size.width;
  const height = plan?.height ?? size.height;
  const scale = plan?.scale ?? props.scale;
  const natural =
    entry.value?.kind === "compound"
      ? moleculeBondLength / (entry.value.style?.bond ?? 32)
      : 1;
  return {
    width:
      scale === undefined
        ? `clamp(${width * size.minimumScale}px, 100%, ${width * natural}px)`
        : `${width * scale}px`,
    aspectRatio: `${width} / ${height}`,
  };
});
watch(
  [drawing, choice],
  () => {
    const result = drawing.value;
    if (!result) return;
    const plan = result.plans.find(
      (plan) => plan.width === choice.value?.plan.width,
    );
    const width = plan?.natural ?? result.width;
    const height = plan?.height ?? result.height;
    result.svg.replaceChildren(
      ...(plan
        ? [plan.group]
        : result.marksGroup
          ? [...result.original, result.marksGroup]
          : result.original),
    );
    syncActiveMark(result.marksGroup, props.activeDiagnostic);
    result.svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  },
  { flush: "post" },
);

watch(
  () => props.activeDiagnostic,
  (active) => {
    syncActiveMark(drawing.value?.marksGroup, active);
  },
);
</script>

<template>
  <div ref="host" class="library-host">
    <UiFigure
      v-if="inlineImage && entry?.kind === 'image'"
      :src="`/library/assets/${entry.asset}`"
      :alt="reference.alt ?? entry.alt"
      :caption="reference.caption ?? ''"
    >
      <template v-if="$slots.caption" #caption
        ><slot name="caption"
      /></template>
    </UiFigure>
    <FigureCard
      v-else
      class="library-figure"
      :wide="choice?.wide"
      :caption="reference.caption"
      :data-frame-overflow="choice?.plan.oversizedFrame ? '' : undefined"
    >
      <button
        v-if="entry?.kind === 'image'"
        type="button"
        class="figure-image-open library-image"
        :aria-label="`放大查看：${reference.caption ?? entry.alt}`"
        @click="viewing = true"
      >
        <span ref="root" class="library-artwork" />
      </button>
      <div
        v-else
        class="library-canvas"
        tabindex="0"
        role="group"
        :aria-label="entry?.title"
      >
        <div ref="root" class="library-artwork" :style="artworkSize" />
      </div>
      <ImageViewer
        v-if="entry?.kind === 'image'"
        v-model:open="viewing"
        :src="`/library/assets/${entry.asset}`"
        :alt="reference.alt ?? entry.alt"
        :title="reference.caption ?? entry.title"
      />
      <p v-if="error" role="alert">{{ error }}</p>
      <template v-if="$slots.caption" #caption
        ><slot name="caption"
      /></template>
    </FigureCard>
  </div>
</template>

<style scoped>
.library-host {
  display: flow-root;
  min-width: 0;
}
.library-canvas {
  overflow-x: auto;
  max-width: 100%;
}
.library-canvas .library-artwork {
  position: relative;
  margin-inline: auto;
}
.library-canvas .library-artwork > :deep(svg) {
  display: block;
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  max-width: none;
}
.library-canvas
  :deep(.diagnostic-marks.has-active .diagnostic-mark:not(.is-active)) {
  opacity: 0.25;
}
.library-canvas
  :deep(.diagnostic-marks .diagnostic-mark.is-active .diagnostic-mark-shape) {
  stroke-width: 2.75;
  fill: var(--danger-soft, #f8e8e5);
  fill-opacity: 0.35;
}
.library-image :deep(svg) {
  display: block;
  max-width: 100%;
  max-height: var(--figure-card-image-height);
  width: auto !important;
  height: auto !important;
}
</style>
