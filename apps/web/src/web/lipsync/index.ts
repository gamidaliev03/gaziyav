// Lipsync in the browser through the same-origin Gaziyav Modal proxy. No provider credentials or external media hosts
// are needed in the page. Mount: `mountWebLipsync(registerBrowserAi)`; CSP / connect-hosts: CONNECT_HOSTS (empty).
export { bridgeUploadXhr, createWebLipsync, mountWebLipsync, type WebAiAdapter, type WebLipsyncOptions } from "./adapter";
export { CONNECT_HOSTS, KEY_HOSTS, STORAGE_HOSTS } from "./hosts";
export { forgetKey, keyHint, readKey, saveKey } from "./key";
export { needsConfirm, runPrice } from "./price";
export { APP_CHEAPER, SENTENCES } from "./sentences";
