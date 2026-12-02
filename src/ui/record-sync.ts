const equal = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);
const conflictMessage =
  "conflict: 同一项记录已在其他页面修改。当前输入仍保留，请核对后再保存。";
const object = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);
/** Three-way merge; only chapter membership arrays have set semantics. */
export function mergeRecords<T>(
  base: T | undefined,
  local: T,
  remote: T,
  key = "",
  resolve = false,
): T {
  return mergeFrom([base], local, remote, key, resolve);
}

// On reload, a PUT still awaiting its response may already be on the server.
// Changes made after it was sent must survive either version of the record.
function mergeFrom<T>(
  bases: (T | undefined)[],
  local: T,
  remote: T,
  key?: string,
  resolve?: boolean,
): T;
// Records are JSON documents, merged field by field.
function mergeFrom(
  bases: unknown[],
  local: unknown,
  remote: unknown,
  key = "",
  resolve = false,
): unknown {
  if (key === "recent" && object(local) && object(remote))
    return (local.opened as number) >= (remote.opened as number)
      ? local
      : remote;
  if (bases.every((base) => equal(local, base))) return remote;
  if (bases.some((base) => equal(remote, base)) || equal(local, remote))
    return local;
  if (
    ["complete", "bookmarks"].includes(key) &&
    bases.every(Array.isArray) &&
    Array.isArray(local) &&
    Array.isArray(remote)
  ) {
    return [...new Set([...bases[0], ...local, ...remote])].filter((id) =>
      bases.every((base) => local.includes(id) === base.includes(id))
        ? remote.includes(id)
        : local.includes(id),
    );
  }
  if (
    object(local) &&
    object(remote) &&
    bases.every((base) => base === undefined || object(base))
  ) {
    const result: Record<string, unknown> = {};
    for (const field of new Set([
      ...Object.keys(bases[0] ?? {}),
      ...Object.keys(local),
      ...Object.keys(remote),
    ])) {
      const value = mergeFrom(
        bases.map((base) => base?.[field]),
        local[field],
        remote[field],
        field,
        resolve,
      );
      if (value !== undefined) result[field] = value;
    }
    return result;
  }
  if (resolve) return local;
  throw new Error(conflictMessage);
}
class RecordRequestError extends Error {
  status: number;
  constructor(status: number) {
    super(`记录请求失败（${status}）`);
    this.status = status;
  }
}

/** A snapshot and its server validator move together only after a successful save. */
export function recordSync<T>(
  endpoint: string,
  validate: (document: T) => void = () => {},
  storage?: Pick<Storage, "getItem" | "setItem" | "removeItem">,
  key = `molnotes/pending:${endpoint}`,
) {
  let base: T | undefined,
    etag: string | null = null,
    conflicted = false;
  let submitted: T[] = [];
  let pending = false;
  function stage(document: T) {
    if (!storage) return;
    validate(document);
    storage.setItem(
      key,
      JSON.stringify({ base, submitted, document, conflicted }),
    );
    pending = true;
  }
  async function request(
    options: RequestInit & { body?: string },
  ): Promise<{ document: T; etag: string | null }> {
    if (options.method === "PUT")
      options.keepalive =
        new TextEncoder().encode(options.body).byteLength <= 60_000;
    const response = await fetch(endpoint, options);
    if (!response.ok) throw new RecordRequestError(response.status);
    return {
      document: await response.json(),
      etag: response.headers.get("etag"),
    };
  }
  return {
    async load(): Promise<T> {
      const value = await request({ cache: "no-store" });
      validate(value.document);
      base = value.document;
      etag = value.etag;
      conflicted = false;
      const saved = storage?.getItem(key) ?? null;
      pending = saved !== null;
      if (saved !== null) {
        const draft = JSON.parse(saved);
        validate(draft.base);
        validate(draft.document);
        submitted = draft.submitted ?? [];
        submitted.forEach(validate);
        const bases = [draft.base, ...submitted];
        let merged: T;
        try {
          merged = mergeFrom(bases, draft.document, base);
          conflicted = draft.conflicted === true;
        } catch {
          merged = mergeFrom(bases, draft.document, base, "", true);
          conflicted = true;
        }
        validate(merged);
        stage(merged);
        return structuredClone(merged);
      }
      return structuredClone(base);
    },
    stage,
    get pending() {
      return pending;
    },
    get conflicted() {
      return conflicted;
    },
    async save(local: T, resolve = false, current = () => local): Promise<T> {
      if (conflicted && !resolve) throw new Error(conflictMessage);
      const previousSubmissions = submitted;
      const bases = [base, ...previousSubmissions];
      let candidate = local,
        expected = etag;
      if (resolve) {
        const latest = await request({ cache: "no-store" });
        candidate = mergeFrom(bases, local, latest.document, "", true);
        expected = latest.etag;
      }
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          if (
            storage &&
            !previousSubmissions.some((sent) => equal(sent, local))
          )
            submitted = [...previousSubmissions, local];
          const value = await request({
            method: "PUT",
            headers: {
              "Content-Type": "application/json",
              "If-Match": String(expected),
            },
            body: JSON.stringify(candidate),
          });
          let rebased;
          conflicted = false;
          try {
            rebased = mergeRecords(local, current(), value.document);
          } catch {
            rebased = mergeRecords(local, current(), value.document, "", true);
            conflicted = true;
          }
          validate(rebased);
          submitted = [];
          base = value.document;
          etag = value.etag;
          if (equal(rebased, value.document) && !conflicted) {
            storage?.removeItem(key);
            pending = false;
          } else stage(rebased);
          return structuredClone(rebased);
        } catch (error) {
          if (!(error instanceof RecordRequestError)) throw error;
          submitted = previousSubmissions;
          if (error.status !== 412) throw error;
          const latest = await request({ cache: "no-store" });
          try {
            candidate = mergeFrom(bases, local, latest.document, "", resolve);
          } catch (cause) {
            conflicted = true;
            stage(current());
            throw cause;
          }
          expected = latest.etag;
        }
      }
      throw new Error("记录持续变化，请重试。当前输入仍保留。");
    },
  };
}
