import type { LabData } from "./data.ts";

export type LabInput =
  | {
      id: string;
      label: string;
      kind: "number";
      /** A slider instead of a number field. */
      control?: "range";
      min: number;
      max: number;
      step?: number;
      unit?: string;
      default: number;
    }
  | {
      id: string;
      label: string;
      kind: "select";
      options: { value: string | number; label: string }[];
      default: string | number;
    };
export interface LabResult {
  /** Shown only after the reader presses the block's `reveal` button. */
  revealed?: Omit<LabResult, "revealed">;
  summary?: string;
  readouts?: { label: string; value: string }[];
  charts?: {
    title?: string;
    xLabel: string;
    yLabel: string;
    /** One line, or `series` for several lines and scattered readings. */
    points?: { x: number; y: number }[];
    series?: {
      name: string;
      points: { x: number; y: number }[];
      scatter?: boolean;
    }[];
    xDomain?: [number, number];
    yDomain?: [number, number];
  }[];
  tables?: {
    caption: string;
    columns: string[];
    rows: string[][];
    note?: string;
  }[];
}
export type LabValues = Record<string, number | string>;
/** A model with fixed controls and no external dataset. */
export interface LabModel {
  inputs: LabInput[];
  run(values: LabValues, data?: unknown): LabResult;
}
/** A model that reads data checked during the content build. */
export interface DataLabModel<Data> {
  inputs: LabInput[] | ((data: Data) => LabInput[]);
  run(values: LabValues, data: Data): LabResult;
}
export interface BoundLab {
  inputs: LabInput[];
  run(values: LabValues): LabResult;
}
export type LabEntry = ((data?: unknown) => BoundLab) & {
  dataKind?: keyof LabData;
};

export function lab(model: LabModel): LabEntry {
  return (data) => ({
    inputs: model.inputs,
    run: (values) => model.run(values, data),
  });
}

export function labWithData<Kind extends keyof LabData>(
  dataKind: Kind,
  model: DataLabModel<LabData[Kind]>,
): LabEntry {
  return Object.assign(
    (publishedData?: unknown) => {
      // The build validates dataKind before writing the topic to a snapshot.
      const data = publishedData as LabData[Kind];
      return {
        inputs:
          typeof model.inputs === "function"
            ? model.inputs(data)
            : model.inputs,
        run: (values: LabValues) => model.run(values, data),
      };
    },
    { dataKind },
  );
}

/** Resolve the controls for a model's published data. */
export function modelInputs(model: LabEntry, data?: unknown): LabInput[] {
  return model(data).inputs;
}

export const rangeInput = (
  id: string,
  label: string,
  min: number,
  max: number,
  step: number,
  value: number,
  unit?: string,
): LabInput => ({
  id,
  label,
  kind: "number",
  control: "range",
  min,
  max,
  step,
  default: value,
  ...(unit ? { unit } : {}),
});
