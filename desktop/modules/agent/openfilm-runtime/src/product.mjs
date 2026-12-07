// @ts-check
/**
 * Which product this build is: product.json, beside the package's manifest. Upstream's file names only where the
 * desktop app looks for updates; a fork names itself there, and its builds then keep a home, a projects library and a
 * desktop identity of their own, so they never share a file, a lock or a port with an installed OpenFilm:
 *
 *   name      what people read                                     (OpenFilm)
 *   version   the version people read, in the app and in Studio    (the package's own)
 *   home      Studio's own folder in the person's home             (.openfilm)
 *   folder    the folder of projects in Movies / Videos            (OpenFilm)
 *   hidden    { agents, providers }: ids this build does not offer (none)
 *   recommended { providers }: the services Settings shows first (upstream's own; read by the editor, lib/product.ts)
 *   desktop   { updates, name, bundleId, port, author, copyright }: the desktop app's update feed and identity;
 *             `connected`: the agents used from the first launch as they are signed in on the computer (upstream
 *             asks the person to connect Claude Code first)
 *
 * What a file leaves out is upstream's own. Reads nothing else, so every module can use it, the command's too.
 */
import { readFileSync } from 'node:fs';

/** @param {unknown} value @param {string} fallback */
const word = (value, fallback) => (typeof value === 'string' && value.trim() ? value.trim() : fallback);
/** @param {unknown} value */
const ids = (value) => Object.freeze(Array.isArray(value) ? value.filter((id) => typeof id === 'string') : []);

/** The product a product.json describes. @param {any} raw */
export function productOf(raw) {
  const p = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const d = p.desktop && typeof p.desktop === 'object' ? p.desktop : {};
  const name = word(p.name, 'OpenFilm');
  const home = word(p.home, '.openfilm');
  if (!/^\.[\w-]+$/.test(home)) throw new Error(`product.json: home must be a dot folder's name (".myapp"), not ${JSON.stringify(p.home)}`);
  const folder = word(p.folder, name);
  if (/[\\/:]/.test(folder) || folder.startsWith('.')) throw new Error(`product.json: folder must be a folder's name, not ${JSON.stringify(p.folder)}`);
  const port = Number.isInteger(d.port) && d.port > 1024 && d.port < 65500 ? d.port : 4747;
  return Object.freeze({
    name,
    /* a fork's own number (2.0.0); the package's own, upstream's, stays in its package.json */
    version: /^\d+\.\d+\.\d+(?:-[\w.]+)?$/.test(word(p.version, '')) ? word(p.version, '') : null,
    home,
    folder,
    hidden: Object.freeze({ agents: ids(p.hidden?.agents), providers: ids(p.hidden?.providers) }),
    desktop: Object.freeze({
      updates: word(d.updates, '').replace(/\/+$/, ''),
      name: word(d.name, name),
      bundleId: word(d.bundleId, 'dev.openfilm.desktop'),
      port,
      connected: ids(d.connected),
      author: word(d.author, name),
      copyright: word(d.copyright, `Copyright © ${new Date().getFullYear()} ${name}`),
    }),
  });
}

/**
 * Upstream's own tests say what upstream's product does (Claude Code connected by the person, ~/.openfilm…): run
 * under Node's test runner with OPENFILM_PRODUCT=upstream (the packages' `test` scripts), they get upstream's product
 * whatever this checkout's file says, so they pass unchanged in a fork. Nothing else can ask for it: a built app
 * never runs under the test runner.
 */
const upstreamAsked = () => process.env.OPENFILM_PRODUCT === 'upstream' && Boolean(process.env.NODE_TEST_CONTEXT);

function read() {
  if (upstreamAsked()) return {};
  try { return JSON.parse(readFileSync(new URL('../product.json', import.meta.url), 'utf8')); } catch { return {}; }
}

/** This build's product. */
export const PRODUCT = productOf(read());

/** The version people read: the product's own when its file names one, else the package's (`own`). @param {string} own */
export const productVersion = (own) => PRODUCT.version ?? own;

/**
 * Words written elsewhere (a skill's description, from the catalog or the person's own folder), as this product
 * shows them: upstream's name as a word of its own reads as this product's. Upstream's own build changes nothing.
 * @param {string} text
 */
export const named = (text) => (PRODUCT.name === 'OpenFilm' ? text : String(text).replace(/\bOpenFilm\b/g, PRODUCT.name));
