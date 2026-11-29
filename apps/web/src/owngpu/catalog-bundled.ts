// The own card's bundled model rows (docs/OWN-GPU.md §10): the copy of gaziyav-gpu-worker/manifests/models.json that
// package B writes beside this file, so the lists show while no machine exists. Kept in a module of its own so that the
// pure catalog (catalog.ts) can be tested with a fixture in its place.
import rows from "./models.bundled.json";

export const BUNDLED: unknown = rows;
