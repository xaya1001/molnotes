import { loadPythonToolkit } from "./chemical-toolkit.ts";
import type { PythonToolkit } from "./chemical-toolkit.ts";

let toolkit: Promise<PythonToolkit> | undefined;
/** Publication compilers and their figure workers share one Python RDKit service. */
export function moleculeToolkit() {
  return (toolkit ??= loadPythonToolkit());
}
