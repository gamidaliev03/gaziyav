#!/usr/bin/env node
// Builds src/wavespeed/snapshot.json: every picture and video generator WaveSpeed lists, with its inputs and its
// list price, read from WaveSpeed's PUBLIC pages (no key): https://wavespeed.ai/for-ai (ids, names and types) and
// each model's https://wavespeed.ai/models/<id>/llms.txt (inputs and the price in words). One request at a time
// with a short pause. The app uses this file when there is no key (and in tests); with a key the live list wins.
//
//   node scripts/wavespeed-snapshot.mjs                 # the whole catalog → src/wavespeed/snapshot.json
//   node scripts/wavespeed-snapshot.mjs --cache <dir>   # keep the fetched pages there (a second run reads them)
//   node scripts/wavespeed-snapshot.mjs --limit 20 --out /tmp/s.json
//
// The parsers are exported for the unit test (src/wavespeed/__tests__/snapshot-parse.test.ts).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SITE = "https://wavespeed.ai";
const AGENT = "Mozilla/5.0 (compatible; model-catalog-snapshot)";

/** WaveSpeed's types that make a picture or a video from what the user gives. */
export const GEN_TYPES = [
  "text-to-image",
  "image-to-image",
  "text-to-video",
  "image-to-video",
  "reference-to-video",
  "video-to-video",
  "video-extend",
  "motion-control",
  "digital-human",
  "audio-to-video",
];

const strip = (s) => s.replace(/<!-- -->/g, "").replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').trim();

/** for-ai → {models: [{id, name, type}], prices: {id: {usd, unit}}} (prices only for the models the page features). */
export function parseForAi(html) {
  const at = html.indexOf('aria-labelledby="all-models"');
  const all = at < 0 ? html : html.slice(at);
  const head = at < 0 ? "" : html.slice(0, at);
  const models = [];
  const seen = new Set();
  const blocks = all.split(/<h3 id="type-/).slice(1);
  for (const block of blocks) {
    const type = block.slice(0, block.indexOf('"'));
    for (const m of block.matchAll(/<a href="\/models\/[^"]+">([\s\S]*?)<\/a>\s*<code>([^<]+)<\/code>/g)) {
      const id = strip(m[2]);
      if (seen.has(id)) continue;
      seen.add(id);
      models.push({ id, name: strip(m[1]), type });
    }
  }
  const prices = {};
  for (const m of head.matchAll(/<code>([^<]+)<\/code>[\s\S]*?<\/li>/g)) {
    const price = /Price:([\s\S]*?)<\/span>/.exec(m[0]);
    if (!price) continue;
    const said = strip(price[1].replace(/<s>[\s\S]*?<\/s>/g, ""));
    const n = /^\$([\d.]+)\s+per\s+(second|image|run|model)/.exec(said);
    if (n) prices[strip(m[1])] = { usd: Number(n[1]), unit: n[2] === "second" ? "second" : "run" };
  }
  return { models, prices };
}

const value = (raw) => {
  const s = raw.trim().replace(/^`|`$/g, "");
  try {
    return JSON.parse(s);
  } catch {
    return s.replace(/^"|"$/g, "");
  }
};

/** One llms.txt → {type, note, properties, required, order}: a JSON-schema-like record of the inputs. */
export function parseLlms(text) {
  const type = /\*\*Category\*\*:\s*([a-z0-9-]+)/.exec(text)?.[1];
  const note = (/^> (.+)$/m.exec(text)?.[1] ?? "").replace(/\s*Ready-to-use REST inference API.*$/, "").trim();
  const from = text.indexOf("### Input Schema");
  const to = from < 0 ? -1 : text.slice(from).search(/\*\*Required Parameters Example\*\*|\*\*Full Example\*\*|### Result Data Schema/);
  const body = from < 0 ? "" : to < 0 ? text.slice(from) : text.slice(from, from + to);
  const properties = {};
  const required = [];
  const order = [];
  for (const part of body.split(/\n(?=- \*\*`)/).slice(1)) {
    const head = /^- \*\*`([^`]+)`\*\* \(`([^`]+)`(?:, _(required|optional)_)?\)/.exec(part);
    if (!head) continue;
    const [, name, kind, need] = head;
    const lines = part.split("\n").slice(1);
    const words = lines.filter((l) => l.trim() && !/^\s+- (Default|Options|Range):/.test(l)).map((l) => l.trim()).join(" ");
    const prop = {};
    const array = /^array of (.+)$/.exec(kind);
    if (array) {
      prop.type = "array";
      prop.items = { type: array[1].trim() };
      const max = /\b(?:max(?:imum)?(?: of)?|up to|at most)\s+(\d+)\b/i.exec(words);
      if (max) prop.maxItems = Number(max[1]);
    } else prop.type = kind.split(/[ (]/)[0];
    if (words) prop.description = words.length > 160 ? `${words.slice(0, 157)}…` : words;
    for (const l of lines) {
      const d = /^\s+- Default:\s*(.+)$/.exec(l);
      if (d) prop.default = value(d[1]);
      const o = /^\s+- Options:\s*(.+)$/.exec(l);
      if (o) {
        try {
          prop.enum = JSON.parse(`[${o[1]}]`);
        } catch {
          prop.enum = o[1].split(",").map((x) => value(x));
        }
      }
      const r = /^\s+- Range:\s*`?(-?[\d.]+)`?\s+to\s+`?(-?[\d.]+)`?/.exec(l);
      if (r) {
        prop.minimum = Number(r[1]);
        prop.maximum = Number(r[2]);
      }
    }
    properties[name] = prop;
    order.push(name);
    if (need === "required") required.push(name);
  }
  return { type, note, properties, required, order };
}

/**
 * The price WaveSpeed's page states in words → {usd, unit}: dollars for one second of video ("second") or for one
 * run ("run"), after the page's own discount (struck-out prices are dropped). null when the page gives no figure.
 * It is a list price to sort by and to show as «from»: the exact price of a request is WaveSpeed's own quote.
 */
export function parsePrice(text, schema) {
  const from = text.indexOf("## Pricing");
  if (from < 0) return null;
  const end = text.slice(from + 10).search(/\n## /);
  const said = (end < 0 ? text.slice(from) : text.slice(from, from + 10 + end)).replace(/~~[^~]*~~/g, "").replace(/\*\*/g, "");
  const duration = schema?.properties?.duration;
  const start = typeof duration?.default === "number" && duration.default > 0 ? duration.default : undefined;
  const shortest = duration?.enum?.length ? Math.min(...duration.enum.filter((n) => typeof n === "number" && n > 0)) : duration?.minimum > 0 ? duration.minimum : undefined;
  const timed = Boolean(duration) || /per second|per \d+[- ]seconds?|billed (?:per|by) (?:the )?second|(?:audio|video) (?:duration|length)/i.test(said);
  const num = (s) => Number(s.replace(/,/g, "").replace(/\.+$/, ""));
  let m = /default[^$\n|]{0,120}\$([\d.,]+)/i.exec(said);
  if (m) {
    const seconds = Number(/\b(\d+)\s*(?:s\b|sec|seconds)/i.exec(m[0])?.[1]) || start;
    return duration && seconds ? { usd: num(m[1]) / seconds, unit: "second" } : { usd: num(m[1]), unit: "run" };
  }
  m = /\$([\d.,]+)\s+per\s+(\d+)[- ]?(?:s\b|seconds?)/i.exec(said) ?? /per\s+(\d+)-second[^$]{0,200}?\$([\d.,]+)/i.exec(said);
  if (m) {
    const [usd, seconds] = m[0].startsWith("$") ? [num(m[1]), Number(m[2])] : [num(m[2]), Number(m[1])];
    if (seconds > 0) return { usd: usd / seconds, unit: "second" };
  }
  m = /\$([\d.,]+)\s*(?:\/|per)\s*(?:second|sec\b|s\b)/i.exec(said);
  if (m) return { usd: num(m[1]), unit: "second" };
  m = /\$([\d.,]+)\s+per\s+(?:generated\s+|output\s+)?(?:image|run|generation|video|request|job|clip|picture)/i.exec(said);
  if (m) return duration && start ? { usd: num(m[1]) / start, unit: "second" } : { usd: num(m[1]), unit: "run" };
  const cells = [...said.matchAll(/\$([\d.,]+)/g)].map((x) => num(x[1])).filter((n) => n > 0);
  const bare = cells.length ? [] : [...said.matchAll(/\|\s*(0?\.\d+|\d+\.\d+)\s*(?=\|)/g)].map((x) => Number(x[1])).filter((n) => n > 0);
  const lowest = Math.min(...cells, ...bare);
  if (!Number.isFinite(lowest)) return null;
  if (duration && shortest) return { usd: lowest / shortest, unit: "second" };
  return { usd: lowest, unit: timed && !duration ? "second" : "run" };
}

/** A model in the shape of WaveSpeed's own GET /api/v3/models row, plus what only the pages say (unit, the name). */
export function record(model, llms, featured) {
  const schema = parseLlms(llms);
  const price = featured ?? parsePrice(llms, schema);
  return {
    model_id: model.id,
    name: model.name,
    type: model.type || schema.type,
    base_price: price ? Number(price.usd.toFixed(6)) : null,
    unit: price?.unit ?? (schema.properties.duration ? "second" : "run"),
    description: schema.note.length > 200 ? `${schema.note.slice(0, 197)}…` : schema.note,
    api_schema: {
      api_schemas: [
        {
          type: "model_run",
          method: "POST",
          api_path: `/api/v3/${model.id}`,
          request_schema: { type: "object", properties: schema.properties, required: schema.required, "x-order-properties": schema.order },
        },
      ],
    },
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(url, cache) {
  const file = cache ? path.join(cache, encodeURIComponent(url.slice(SITE.length))) : null;
  if (file && fs.existsSync(file)) return { text: fs.readFileSync(file, "utf8"), cached: true };
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(url, { headers: { "user-agent": AGENT, accept: "text/plain,text/html,*/*" }, signal: AbortSignal.timeout(30_000) });
      if (res.status === 404) return { text: "", cached: false };
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      if (file) fs.writeFileSync(file, text);
      return { text, cached: false };
    } catch (error) {
      if (attempt >= 2) throw error;
      await sleep(1500 * (attempt + 1));
    }
  }
}

async function main() {
  const args = process.argv.slice(2);
  const arg = (name) => {
    const i = args.indexOf(`--${name}`);
    return i < 0 ? undefined : args[i + 1];
  };
  const here = path.dirname(fileURLToPath(import.meta.url));
  const out = path.resolve(arg("out") ?? path.join(here, "..", "src", "wavespeed", "snapshot.json"));
  const cache = arg("cache") ? path.resolve(arg("cache")) : null;
  const pause = Number(arg("pause") ?? 250);
  const limit = Number(arg("limit") ?? 0);
  if (cache) fs.mkdirSync(cache, { recursive: true });

  const forAi = parseForAi((await get(`${SITE}/for-ai`, cache)).text);
  let list = forAi.models.filter((m) => GEN_TYPES.includes(m.type));
  if (limit) list = list.slice(0, limit);
  if (!list.length) throw new Error("for-ai lists no models: the page's markup changed");
  const models = [];
  const missing = [];
  const unpriced = [];
  for (const [i, model] of list.entries()) {
    try {
      const page = await get(`${SITE}/models/${model.id}/llms.txt`, cache);
      if (!page.text.includes("### Input Schema")) missing.push(model.id);
      else {
        const row = record(model, page.text, forAi.prices[model.id]);
        if (row.base_price === null) unpriced.push(model.id);
        models.push(row);
      }
      if (!page.cached) await sleep(pause);
    } catch (error) {
      missing.push(model.id);
      console.error(`${model.id}: ${error.message}`);
    }
    if ((i + 1) % 50 === 0) console.error(`${i + 1} / ${list.length}`);
  }
  if (models.length < list.length * 0.9) throw new Error(`only ${models.length} of ${list.length} models could be read: nothing written`);
  fs.writeFileSync(out, `${JSON.stringify({ at: new Date().toISOString(), source: "wavespeed.ai public pages", listed: forAi.models.length, models })}\n`);
  console.error(`${models.length} models → ${out}; no page: ${missing.length}; no price: ${unpriced.length}`);
  if (missing.length) console.error(`no page: ${missing.join(", ")}`);
  if (unpriced.length) console.error(`no price: ${unpriced.join(", ")}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
