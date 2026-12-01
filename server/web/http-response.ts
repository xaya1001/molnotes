import { createHash } from "node:crypto";
import { promisify } from "node:util";
import {
  brotliCompress,
  gzip,
  constants,
  createBrotliCompress,
  createGzip,
} from "node:zlib";
import type {
  IncomingMessage,
  OutgoingHttpHeaders,
  ServerResponse,
} from "node:http";

/** A response body with its validator and compressed variants. */
export interface Encoded {
  bytes: Buffer;
  headers: OutgoingHttpHeaders & { ETag: string };
  br?: Buffer;
  gzip?: Buffer;
}

export function send(res: ServerResponse, status: number, value: unknown) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(JSON.stringify(value));
}
const brotliQuality = 5;
const brotliOptions = {
  params: { [constants.BROTLI_PARAM_QUALITY]: brotliQuality },
};
const compressors: Record<"br" | "gzip", (bytes: Buffer) => Promise<Buffer>> = {
  br: (bytes) => promisify(brotliCompress)(bytes, brotliOptions),
  gzip: promisify(gzip),
};

// Together with the source hash, the encoder version and settings identify
// the exact streamed representation without buffering the file to hash it.
export const assetEncoders = {
  br: {
    tag: `br-${process.versions.brotli}-q${brotliQuality}`,
    stream: () => createBrotliCompress(brotliOptions),
  },
  gzip: { tag: `gzip-${process.versions.zlib}`, stream: () => createGzip() },
};

export function assetEncoding(header = "") {
  const weights = new Map<string, number>();
  for (const item of header.toLowerCase().split(",")) {
    const match =
      /^\s*(br|gzip|identity|\*)\s*(?:;\s*q=(0(?:\.\d{0,3})?|1(?:\.0{0,3})?))?\s*$/.exec(
        item,
      );
    if (match) weights.set(match[1], Number(match[2] ?? 1));
  }
  const wildcard = weights.get("*");
  const br = weights.get("br") ?? wildcard ?? 0;
  const gzip = weights.get("gzip") ?? wildcard ?? 0;
  const best = Math.max(br, gzip);
  if (best > 0 && best >= (weights.get("identity") ?? 0))
    return br >= gzip ? "br" : "gzip";
  if ((weights.get("identity") ?? (wildcard === 0 ? 0 : 1)) > 0)
    return "identity";
}
// A response body with its validator and compressed variants, built once and served many times.
export async function encoded(
  bytes: Buffer,
  headers: OutgoingHttpHeaders & { "Content-Type": string },
): Promise<Encoded> {
  const entry: Encoded = {
    bytes,
    headers: {
      ...headers,
      ETag: `W/"${createHash("sha256").update(bytes).digest("base64url")}"`,
      Vary: "Accept-Encoding",
    },
  };
  if (
    bytes.length >= 1024 &&
    /^(text\/|application\/json|image\/svg)/.test(headers["Content-Type"])
  )
    for (const name of ["br", "gzip"] as const)
      entry[name] = await compressors[name](bytes);
  return entry;
}
export const json = (value: unknown) =>
  encoded(Buffer.from(JSON.stringify(value)), {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-cache",
    "X-Content-Type-Options": "nosniff",
  });
export function sendEncoded(
  req: IncomingMessage,
  res: ServerResponse,
  entry: Encoded,
) {
  if (req.headers["if-none-match"] === entry.headers.ETag) {
    res.writeHead(304, entry.headers);
    res.end();
    return;
  }
  const accepted = req.headers["accept-encoding"] ?? "";
  const encoding = (["br", "gzip"] as const).find(
    (name) => entry[name] && new RegExp(`\\b${name}\\b`).test(accepted),
  );
  res.writeHead(
    200,
    encoding
      ? { ...entry.headers, "Content-Encoding": encoding }
      : entry.headers,
  );
  res.end(
    req.method === "HEAD"
      ? undefined
      : ((encoding && entry[encoding]) ?? entry.bytes),
  );
}
export async function body(req: IncomingMessage): Promise<unknown> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 2_000_000) throw new Error("记录超过 2 MB");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}
