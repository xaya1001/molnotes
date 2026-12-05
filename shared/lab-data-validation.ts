import { defineDataTable } from "../src/ui/data/values.ts";
import {
  isFiniteNumber,
  isInteger,
  isObject,
  type JsonObject,
} from "./json.ts";
import type {
  AtpData,
  HammettData,
  LabData,
  MeasuredDataset,
  OverlayData,
  PkaData,
  RadicalData,
  RadicalAlkane,
  RadicalShare,
} from "../src/ui/models/data.ts";
import {
  derive,
  hydrogenLabel,
  measuredFor,
  onScale,
  routeComparison,
} from "../src/ui/models/organic-chemistry.ts";

const isNonEmptyText = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0;
function requireCase(condition: unknown, field: unknown): asserts condition {
  if (!condition) throw new Error(`模型数据 ${field} 无效`);
}

function validateAtp(data: unknown) {
  requireCase(isObject(data), "ATP experiment");
  const lists: Partial<Pick<AtpData, "variants" | "inhibitors">> = {};
  for (const key of ["variants", "inhibitors"] as const) {
    const values = data[key];
    requireCase(
      Array.isArray(values) &&
        values.length > 0 &&
        values.every(isNonEmptyText),
      key,
    );
    requireCase(new Set(values).size === values.length, key);
    lists[key] = values;
  }
  requireCase(
    isObject(data.inhibitorLabels) && isObject(data.kd) && isObject(data.km),
    "ATP datasets",
  );
  for (const inhibitor of lists.inhibitors!) {
    requireCase(
      isNonEmptyText(data.inhibitorLabels[inhibitor]) &&
        isObject(data.kd[inhibitor]),
      "inhibitor",
    );
    for (const variant of lists.variants!) {
      for (const value of [data.kd[inhibitor][variant], data.km[variant]]) {
        requireCase(
          isObject(value) &&
            isFiniteNumber(value.value) &&
            value.value > 0 &&
            isFiniteNumber(value.sd) &&
            value.sd >= 0,
          "measurement",
        );
      }
    }
  }
  for (const key of ["atpSteps", "comparisonAtp"])
    requireCase(
      Array.isArray(data[key]) &&
        data[key].length > 0 &&
        data[key].every((v) => isFiniteNumber(v) && v >= 0),
      key,
    );
  requireCase(
    isInteger(data.defaultStep) &&
      data.defaultStep >= 0 &&
      data.defaultStep < (data.atpSteps as number[]).length,
    "defaultStep",
  );
  requireCase(isObject(data.roles), "roles");
  const roles = data.roles;
  for (const role of ["reference", "numerator", "denominator"])
    requireCase(
      lists.variants!.some((value) => value === roles[role]),
      role,
    );
  requireCase(
    data.roles.numerator !== data.roles.denominator,
    "comparison roles",
  );
  for (const key of [
    "parameterCaption",
    "comparisonCaption",
    "referenceWarning",
  ])
    requireCase(isNonEmptyText(data[key]), key);
  for (const [key, count] of [
    ["parameterColumns", 5],
    ["comparisonColumns", 4],
  ])
    requireCase(
      Array.isArray(data[key]) &&
        data[key].length === count &&
        data[key].every(isNonEmptyText),
      key,
    );
}

function validateAssayPanel(data: unknown) {
  requireCase(isObject(data), "panel");
  requireCase(isNonEmptyText(data.caption), "caption");
  requireCase(
    Array.isArray(data.endpoints) && data.endpoints.length > 0,
    "endpoints",
  );
  const ids = new Set();
  for (const endpoint of data.endpoints) {
    requireCase(
      isObject(endpoint) &&
        isNonEmptyText(endpoint.value) &&
        isNonEmptyText(endpoint.label),
      "endpoint",
    );
    requireCase(!ids.has(endpoint.value), "endpoint.value");
    ids.add(endpoint.value);
    requireCase(
      Array.isArray(endpoint.columns) &&
        endpoint.columns.length >= 3 &&
        endpoint.columns.every(isNonEmptyText),
      "endpoint.columns",
    );
  }
  requireCase(isObject(data.ratio), "ratio");
  requireCase(Array.isArray(data.rows) && data.rows.length > 0, "rows");
  for (const row of data.rows) {
    requireCase(isObject(row) && isNonEmptyText(row.name), "row.name");
    for (const endpoint of data.endpoints) {
      const values = row[endpoint.value];
      requireCase(
        Array.isArray(values) &&
          values.length === endpoint.columns.length - 2 &&
          values.every((v) => isFiniteNumber(v) && v >= 0),
        "row.values",
      );
      for (const index of [data.ratio.numerator, data.ratio.denominator])
        requireCase(
          isInteger(index) && index >= 0 && index < values.length,
          "ratio index",
        );
      requireCase(
        values[data.ratio.denominator as number] > 0,
        "ratio denominator",
      );
    }
  }
}

function validateElimination(data: unknown) {
  requireCase(
    isObject(data) && Array.isArray(data.presets) && data.presets.length > 0,
    "presets",
  );
  for (const preset of data.presets) {
    requireCase(
      isObject(preset) &&
        isNonEmptyText(preset.name) &&
        isNonEmptyText(preset.label),
      "preset",
    );
    requireCase(
      isFiniteNumber(preset.halfLife) && preset.halfLife > 0,
      "preset.halfLife",
    );
    requireCase(
      isNonEmptyText(preset.source) ||
        (isInteger(preset.source) && preset.source > 0),
      "preset.source",
    );
  }
}

function validateCorrelation(data: unknown) {
  if (
    !isObject(data) ||
    !Array.isArray(data.columns) ||
    !Array.isArray(data.rows)
  )
    throw new Error("缺少相关性数据表");
  const table = defineDataTable({
    ...data,
    columns: data.columns,
    rows: data.rows,
  });
  if (
    !table.columns.every(
      (c) => isNonEmptyText(c.key) && isNonEmptyText(c.label),
    )
  )
    throw new Error("相关性数据列须有键名和标签");
  const keys = new Set<unknown>(table.columns.map((c) => c.key));
  const config = data.correlation;
  if (
    !isObject(config) ||
    !keys.has(config.defaultX) ||
    !keys.has(config.defaultY)
  )
    throw new Error("相关性默认轴须指向数据列");
  const cohort = config.cohort;
  if (
    !isObject(cohort) ||
    !Array.isArray(cohort.keys) ||
    cohort.keys.length < 2 ||
    new Set(cohort.keys).size !== cohort.keys.length ||
    !cohort.keys.every((k: string) => keys.has(k)) ||
    !isNonEmptyText(cohort.description)
  )
    throw new Error("共同样本组须有至少两个唯一数据列及说明");
  if (
    !isObject(data.alternates) ||
    !isNonEmptyText(data.alternates!.alternate) ||
    !isNonEmptyText(data.alternates!.listed)
  )
    throw new Error("相关性比较须提供两套来源标签");
}

function validateAtpSelectivity(data: unknown) {
  if (
    !isObject(data) ||
    !Array.isArray(data.variants) ||
    data.variants.length === 0
  )
    throw new Error("缺少激酶数据");
  const names = new Set();
  for (const variant of data.variants) {
    if (
      !variant ||
      !isNonEmptyText(variant.name) ||
      names.has(variant.name) ||
      ![variant.kd, variant.km].every((v) => Number.isFinite(v) && v > 0)
    )
      throw new Error("激酶名称须唯一，Kd 和 Km 须为有限正数");
    names.add(variant.name);
  }
  if (
    !isObject(data.comparison) ||
    !names.has(data.comparison.numerator) ||
    !names.has(data.comparison.denominator) ||
    data.comparison.numerator === data.comparison.denominator
  )
    throw new Error("比较角色须指向两个不同的激酶");
  if (
    !isNonEmptyText(data.caption) ||
    !Array.isArray(data.columns) ||
    data.columns.length !== 5 ||
    !data.columns.every(isNonEmptyText)
  )
    throw new Error("缺少表格标题或列名");
}

function validateRadicalData(data: unknown): asserts data is RadicalData {
  function require(condition: unknown, field: string): asserts condition {
    if (!condition) throw new Error(`自由基数据 ${field} 无效`);
  }
  require(isObject(data) &&
    isNonEmptyText(data.sourceLabel) &&
    Array.isArray(data.alkanes) &&
    data.alkanes.length > 0 &&
    Array.isArray(data.halogens) &&
    data.halogens.length > 0 &&
    Array.isArray(data.measured), "dataset");
  const alkanes = new Map<unknown, RadicalAlkane>(),
    halogens = new Set();
  for (const a of data.alkanes) {
    require(isObject(a) &&
      isNonEmptyText(a.id) &&
      !alkanes.has(a.id) &&
      isNonEmptyText(a.name) &&
      isObject(a.counts) &&
      isObject(a.products), "alkane");
    const counts = a.counts,
      products = a.products;
    const keys = Object.keys(counts);
    require(keys.includes("primary") &&
      keys.every(
        (k) =>
          Object.hasOwn(hydrogenLabel, k) &&
          isInteger(counts[k]) &&
          counts[k] > 0 &&
          isNonEmptyText(products[k]),
      ) &&
      Object.keys(a.products).every((k) =>
        keys.includes(k),
      ), "counts/products");
    alkanes.set(a.id, {
      id: a.id,
      name: a.name,
      counts: counts as Record<string, number>,
      products: products as Record<string, string>,
    });
  }
  for (const h of data.halogens) {
    require(isObject(h) &&
      isNonEmptyText(h.id) &&
      !halogens.has(h.id) &&
      isNonEmptyText(h.label) &&
      isNonEmptyText(h.source) &&
      isObject(h.offered), "halogen");
    halogens.add(h.id);
  }
  const pairs = new Set();
  for (const m of data.measured) {
    const a = alkanes.get(m?.alkane),
      pair = JSON.stringify([m?.alkane, m?.halogen]);
    require(isObject(a) &&
      halogens.has(m.halogen) &&
      !pairs.has(pair) &&
      isNonEmptyText(m.page) &&
      isNonEmptyText(m.condition) &&
      isNonEmptyText(m.note) &&
      m.shares, "measurement");
    pairs.add(pair);
    const keys = Object.keys(m.shares);
    require(keys.length === Object.keys(a.counts).length &&
      keys.every((k) => k in a.counts), "share keys");
    for (const share of Object.values(m.shares))
      require(isObject(share) &&
        (["=", "<", ">"] as readonly unknown[]).includes(share!.op) &&
        isFiniteNumber(share!.value) &&
        share!.value > 0 &&
        share!.value <= 100, "share");
    const shares = Object.values(m.shares) as RadicalShare[];
    if (shares.every((s) => s.op === "="))
      require(Math.abs(shares.reduce((sum, s) => sum + s.value, 0) - 100) <
        1e-9, "share total");
    else {
      const lower = shares.reduce(
        (sum, s) => sum + (s.op === "<" ? 0 : s.value),
        0,
      );
      const upper = shares.reduce(
        (sum, s) => sum + (s.op === ">" ? 100 : s.value),
        0,
      );
      require(lower < 100 && upper > 100, "share bounds");
    }
    derive(m, a.counts);
  }
  for (const h of data.halogens) {
    for (const type of ["secondary", "tertiary"]) {
      const descriptor = h.offered[type];
      require(isObject(descriptor) &&
        (["printed", "measured"] as readonly unknown[]).includes(
          descriptor.kind,
        ), "factor kind");
      if (descriptor.kind === "printed")
        require(isFiniteNumber(descriptor.value) &&
          descriptor.value > 0, "printed factor");
      else {
        const m = measuredFor(descriptor.alkane as string, h.id, data.measured);
        require(m && alkanes.has(descriptor.alkane), "factor reference");
        const result = derive(m!, alkanes.get(descriptor.alkane)!.counts).find(
          (d) => d.type === type,
        );
        require(result && result.op === "=", "exact factor");
      }
    }
  }
  require(isObject(data.defaults) &&
    alkanes.has(data.defaults.estimateAlkane) &&
    alkanes.has(data.defaults.offeredAlkane) &&
    halogens.has(data.defaults.halogen), "defaults");
}

function checkValues(id: string, values: object) {
  const entries = Object.entries(values);
  if (!entries.length) throw new Error(`${id} has no printed value`);
  for (const [scale, list] of entries) {
    if (scale !== "water" && scale !== "dmso")
      throw new Error(`${id} uses an unknown scale ${scale}`);
    if (!Array.isArray(list) || !list.length)
      throw new Error(`${id} lists no value on ${scale}`);
    for (const { value, source } of list)
      if (
        !isFiniteNumber(value) ||
        typeof source !== "string" ||
        !source.trim()
      )
        throw new Error(`${id} has a value without a number or a source`);
  }
}

function validatePkaData(
  data: unknown,
  scale: string,
): asserts data is PkaData {
  if (
    !isObject(data) ||
    !Array.isArray(data.donors) ||
    !data.donors.length ||
    !Array.isArray(data.bases) ||
    !data.bases.length
  )
    throw new Error("缺少 pKa 数据");
  const ids = new Set();
  for (const [items, label] of [
    [data.donors, "name"],
    [data.bases, "acid"],
  ] as const) {
    for (const item of items) {
      if (
        !item ||
        !isNonEmptyText(item.id) ||
        ids.has(item.id) ||
        !isNonEmptyText(item.label) ||
        !isNonEmptyText(item[label]) ||
        !item.values
      )
        throw new Error("pKa 条目无效或重复");
      ids.add(item.id);
      checkValues(item.id, item.values);
    }
  }
  for (const [key, items] of [
    ["donorId", data.donors],
    ["baseId", data.bases],
  ] as const)
    if (
      !onScale(items, scale).some(
        (item) => item.id === (data.defaults as JsonObject | undefined)?.[key],
      )
    )
      throw new Error("pKa 默认选项须在当前标尺上有值");
}

function validateHammettData(data: unknown): asserts data is HammettData {
  if (!isObject(data) || !isFiniteNumber(data.referencePka))
    throw new Error("缺少 Hammett 参照 pKa");
  const tables: [string, string[]][] = [
    ["substituents", ["pkaPara", "pkaMeta", "sigmaPara", "sigmaMeta"]],
    ["reactions", ["rho"]],
  ];
  for (const [key, fields] of tables) {
    if (!Array.isArray(data[key]) || !data[key].length)
      throw new Error("缺少 Hammett 条目");
    const ids = new Set();
    for (const item of data[key]) {
      if (
        !item ||
        !isNonEmptyText(item.id) ||
        ids.has(item.id) ||
        !isNonEmptyText(item.name) ||
        !fields.every((field) => isFiniteNumber(item[field]))
      )
        throw new Error("Hammett 条目无效或重复");
      ids.add(item.id);
    }
  }
  if (
    !(data.substituents as HammettData["substituents"]).some(
      (s) => s.id === (data.defaults as JsonObject | undefined)?.subId,
    ) ||
    !(data.reactions as HammettData["reactions"]).some(
      (r) => r.id === (data.defaults as JsonObject | undefined)?.reaction,
    ) ||
    !(["para", "meta"] as readonly unknown[]).includes(
      (data.defaults as JsonObject | undefined)?.sigmaPosition,
    ) ||
    !(["para", "meta"] as readonly unknown[]).includes(
      (data.defaults as JsonObject | undefined)?.ratePosition,
    )
  )
    throw new Error("Hammett 默认选项无效");
}

function validateChair(data: unknown) {
  if (
    !isObject(data) ||
    !Array.isArray(data.rows) ||
    data.rows.length === 0 ||
    !isNonEmptyText(data.referenceLabel)
  )
    throw new Error("缺少构象参考数据");
  if (
    !isFiniteNumber(data.referenceTemperature) ||
    data.referenceTemperature < 250 ||
    data.referenceTemperature > 350 ||
    !isFiniteNumber(data.defaultDeltaG) ||
    data.defaultDeltaG < -25 ||
    data.defaultDeltaG > 25
  )
    throw new Error("构象参考温度或默认自由能差超出范围");
  const energies = new Set();
  for (const row of data.rows) {
    if (
      !row ||
      !isNonEmptyText(row.substituent) ||
      !isFiniteNumber(row.deltaG) ||
      energies.has(row.deltaG) ||
      !isFiniteNumber(row.k) ||
      row.k <= 0 ||
      !isFiniteNumber(row.percent) ||
      row.percent < 0 ||
      row.percent > 100 ||
      (row.lowerBound !== undefined && typeof row.lowerBound !== "boolean")
    )
      throw new Error("构象参考行无效或自由能差重复");
    energies.add(row.deltaG);
  }
  if (!energies.has(data.defaultDeltaG))
    throw new Error("默认自由能差须来自参考行");
}

function validateRoute(data: unknown) {
  const fraction = (v: unknown): v is number =>
    isFiniteNumber(v) && v >= 0 && v <= 1;
  function require(condition: unknown, field: string): asserts condition {
    if (!condition) throw new Error(`路线数据 ${field} 无效`);
  }
  require(isObject(data), "ledger");
  require(isNonEmptyText(data.inputLabel), "inputLabel");
  require(Array.isArray(data.routes) && data.routes.length > 0, "routes");
  for (const route of data.routes) {
    require(isObject(route) &&
      isNonEmptyText(route.title) &&
      isNonEmptyText(route.claimedText), "route");
    require(fraction(route.claimed), "route.claimed");
    require(Array.isArray(route.steps) && route.steps.length > 0, "steps");
    for (const step of route.steps) {
      require(isObject(step) &&
        isNonEmptyText(step.name) &&
        isNonEmptyText(step.note), "step");
      require(fraction(step.yield), "step.yield");
      require(step.assumed === undefined ||
        typeof step.assumed === "boolean", "step.assumed");
    }
  }
  const m = data.mass;
  require(isObject(m) && isNonEmptyText(m.title), "mass");
  require(fraction(m.claimed), "mass.claimed");
  for (const field of ["startFormula", "productFormula"]) {
    require(isNonEmptyText(m[field]), field);
    const weight = routeComparison.formulaWeight(m[field]);
    if (!isFiniteNumber(weight) || weight <= 0)
      throw new Error(`${field}必须是正数`);
  }
  for (const field of ["startGrams", "startMol", "productGrams"]) {
    const value = m[field];
    if (!isFiniteNumber(value) || value <= 0)
      throw new Error(`${field}必须是正数`);
  }
}

function validateOverlays(
  data: unknown,
  group: string,
  kinds: string[],
): asserts data is OverlayData {
  function require(valid: unknown, field: string): asserts valid {
    if (!valid) throw new Error(`实测叠加数据 ${field} 无效`);
  }
  const config =
    isObject(data) && isObject(data.overlays)
      ? data.overlays[group]
      : undefined;
  require(isObject(config) &&
    isNonEmptyText(config.label) &&
    Array.isArray(config.choices) &&
    config.choices.length > 0, group);
  const values = new Set(["none"]);
  for (const choice of config.choices) {
    require(isObject(choice) &&
      isNonEmptyText(choice.value) &&
      !values.has(choice.value) &&
      isNonEmptyText(choice.label), "choice");
    values.add(choice.value);
    require(Array.isArray(choice.series) && choice.series.length > 0, "series");
    for (const descriptor of choice.series) {
      require(isObject(descriptor) &&
        (kinds as readonly unknown[]).includes(descriptor.kind) &&
        isNonEmptyText(descriptor.name) &&
        isNonEmptyText(descriptor.dataset) &&
        Object.hasOwn(data as object, descriptor.dataset), "descriptor");
      const r = (data as JsonObject)[descriptor.dataset] as MeasuredDataset;
      const dose =
        descriptor.kind === "signal-peak" ||
        descriptor.kind === "protein-decrease-peak";
      const x = dose ? r?.dose : r?.hours;
      const y = descriptor.kind === "signal-peak" ? r?.signal : r?.level;
      require(Array.isArray(x) &&
        x.length > 0 &&
        Array.isArray(y) &&
        x.length === y.length, "paired arrays");
      require(x.every(
        (v: unknown) =>
          isFiniteNumber(v) &&
          (descriptor.kind === "signal-peak" ? v > 0 : v >= 0),
      ) &&
        y.every((v: unknown) => isFiniteNumber(v) && v >= 0), "measurements");
      if (descriptor.kind === "signal-peak")
        require(Math.max(...r.signal) > 0, "signal peak");
      if (descriptor.kind === "protein-decrease-peak")
        require(Math.max(...r.level.map((v: number) => 100 - v)) >
          0, "maximum protein decrease");
      if (descriptor.kind === "protein-washout")
        require([r.start, r.pretreatHours].every(
          (v: unknown) => isFiniteNumber(v) && v >= 0,
        ), "washout start/offset");
    }
  }
}

function validateConcentrationOverlay(data: unknown) {
  validateOverlays(data, "concentration", [
    "signal-peak",
    "protein-decrease-peak",
  ]);
}

function validateTimeOverlay(data: unknown) {
  validateOverlays(data, "time", ["protein-time", "protein-washout"]);
}

export const labDataValidators: Record<keyof LabData, (data: unknown) => void> =
  {
    atp: validateAtp,
    assayPanel: validateAssayPanel,
    elimination: validateElimination,
    correlation: validateCorrelation,
    atpSelectivity: validateAtpSelectivity,
    radical: validateRadicalData,
    hammett: validateHammettData,
    "pka-dmso": (data) => validatePkaData(data, "dmso"),
    "pka-water": (data) => validatePkaData(data, "water"),
    chair: validateChair,
    route: validateRoute,
    concentrationOverlay: validateConcentrationOverlay,
    timeOverlay: validateTimeOverlay,
  };
