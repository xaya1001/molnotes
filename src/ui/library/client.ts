import {
  computed,
  inject,
  ref,
  shallowRef,
  watch,
  type InjectionKey,
} from "vue";
import { api } from "../api.ts";
import type {
  PageLibrary,
  FigureReference,
  LibrarySnapshot,
} from "../../../shared/chemical-library/types.ts";

let pending: Promise<LibrarySnapshot> | undefined;
export function loadLibrary() {
  return (pending ??= api<LibrarySnapshot>("/api/library").catch((error) => {
    pending = undefined;
    throw error;
  }));
}

export const pageLibraryKey: InjectionKey<() => PageLibrary | undefined> =
  Symbol("page-library");

/** Readers supply their projected entries. Standalone figures load the shared catalog on demand. */
export function useFigureLibrary(
  needed: () => boolean | FigureReference = () => true,
) {
  const pageLibrary = inject(pageLibraryKey, undefined);
  const loaded = shallowRef<PageLibrary>();
  const error = ref("");
  const library = computed(() => pageLibrary?.() ?? loaded.value);
  watch(
    () => !pageLibrary && needed(),
    async (missing) => {
      if (!missing) return;
      try {
        loaded.value = await loadLibrary();
        error.value = "";
      } catch (e) {
        error.value = e instanceof Error ? e.message : String(e);
      }
    },
    { immediate: true },
  );
  return { library, error };
}

/** Resolve saved image identity without changing the caller's image layout. */
export function useLibraryImage(
  input: () => string | FigureReference | undefined,
) {
  const { library, error } = useFigureLibrary(() => {
    const value = input();
    return typeof value === "object" && value;
  });
  const image = computed(() => {
    const value = input();
    if (typeof value === "string") return { src: value, alt: "" };
    if (!value || !library.value) return { src: "", alt: "" };
    const entry = library.value.entries[value.ref];
    if (entry?.kind !== "image")
      throw new Error(`Expected image: ${value.ref}`);
    return {
      src: `/library/assets/${entry.asset}`,
      alt: value.alt ?? entry.alt,
    };
  });
  return { image, error };
}
