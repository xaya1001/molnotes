import { isExerciseBlock } from "../src/ui/topic/blocks.ts";
import type { TopicBlock } from "../src/ui/topic/blocks.ts";
import type { ExerciseEntry } from "../src/ui/topic/content.ts";
import { defineMatrix } from "../src/ui/matrix/model.ts";
import { defineTimeline, timelineText } from "../src/ui/diagrams/model.ts";
import { defineFlow, flowText } from "../src/ui/diagrams/flow.ts";
import { definePanels, panelsText } from "./panels.ts";
import { isObject } from "./json.ts";

export const routePlaceholder = /\{(\w+)\}/g;

/**
 * Route of a chapter inside its topic. A chapter's own `path` wins;
 * otherwise `chapterRoute` (for example `/chapters/{number}`) names it from
 * the chapter's `{id}` or `{number}`; without it chapters use `/<id>`. The root is the topic home.
 */
export function chapterRoutePath(
  content: { chapterRoute?: string },
  chapter: { id: string; number?: unknown; path?: string },
): string {
  if (chapter.path !== undefined) return chapter.path;
  if (content.chapterRoute === undefined) return `/${chapter.id}`;
  // The content check allows only these two placeholders.
  return content.chapterRoute.replace(routePlaceholder, (_, name: string) =>
    String(name === "number" ? chapter.number : chapter.id),
  );
}

/**
 * The exercises and answer gates of a chapter, with their record IDs.
 */
export function chapterExercises(
  chapter: { id: string; blocks: readonly TopicBlock[] },
  data?: Record<string, unknown>,
): Omit<ExerciseEntry, "chapter">[] {
  const found: Omit<ExerciseEntry, "chapter">[] = [];
  for (const block of chapter.blocks) {
    if (isExerciseBlock(block)) found.push({ id: block.id, exercise: block });
    if (block.type === "quiz" && block.id !== undefined)
      found.push({
        id: block.id,
        exercise: {
          type: "quiz",
          questions: block.questions,
          diagnostic: block.diagnostic === true,
        },
      });
    if (block.type === "matrix")
      found.push({
        id: block.id ?? chapter.id,
        exercise: {
          type: "matrix",
          model: defineMatrix(resolveData(block.matrix, data, "matrix")),
        },
      });
  }
  return found;
}

/** The prose of a chapter's blocks, for the search index; `data` resolves values kept there. */
export function blockSearchText(
  blocks: readonly TopicBlock[],
  data?: Record<string, unknown>,
): (string | undefined)[] {
  return blocks.flatMap((block): (string | undefined)[] => {
    switch (block.type) {
      case "heading":
      case "paragraph":
      case "callout":
        return [block.text];
      case "list":
        return block.items;
      case "table":
        return [
          block.caption,
          ...block.columns,
          ...resolveData(block.rows, data, "table rows")
            .flat()
            .map((cell) =>
              typeof cell === "string" ? cell : "text" in cell ? cell.text : "",
            ),
          ...(block.spans ?? []).map((s) => s.label),
        ];
      case "tabs":
        return block.items.flatMap((item) => [
          item.label,
          ...blockSearchText(item.blocks, data),
        ]);
      case "molecule":
        return [block.name];
      case "molecules":
        return resolveData(block.items, data, "molecules").map((m) => m.name);
      case "formula":
        return block.caption === undefined ? [] : [block.caption];
      case "figure-ref":
        return block.caption === undefined ? [] : [block.caption];
      case "figure":
        return [block.caption];
      case "panels":
        return panelsText(
          definePanels({
            mode: block.mode,
            caption: block.caption,
            items: block.items,
          }),
        );
      case "lab":
        return [block.title, block.intro];
      case "data-table":
        return [block.title];
      case "spectrum":
        return [block.caption];
      case "matrix":
        return [block.heading, block.caption];
      case "timeline":
        return [
          ...(block.caption ? [block.caption] : []),
          ...timelineText(
            defineTimeline(resolveData(block.timeline, data, "timeline")),
          ),
        ];
      case "flow":
        return [
          ...(block.caption ? [block.caption] : []),
          ...flowText(defineFlow(resolveData(block.flow, data, "flow"))),
        ];
      default:
        return [];
    }
  });
}

/** Resolves a field that may name an entry of the topic's `data` instead of holding the value. */
export function resolveData<T>(
  value: T | string,
  data: Record<string, unknown> | undefined,
  where: string,
): T {
  if (typeof value !== "string") return value;
  if (!isObject(data) || !(value in data))
    throw new Error(`${where} refers to unknown data ${value}`);
  // The caller checks the value it resolves.
  return data[value] as T;
}

/** Every exercise of the topic with the id its records are kept under and its chapter. */
export function topicExercises(content: {
  chapters: readonly { id: string; blocks: readonly TopicBlock[] }[];
  data?: Record<string, unknown>;
}): ExerciseEntry[] {
  return content.chapters.flatMap((chapter) =>
    chapterExercises(chapter, content.data).map((entry) => ({
      ...entry,
      chapter: chapter.id,
    })),
  );
}

/** Public base for a topic; content storage continues to use sites/<slug>. */
export function topicBasePath(site: { slug: string; group?: string }): string {
  return `/${site.group === "练习" ? "practice" : "sites"}/${site.slug}`;
}
