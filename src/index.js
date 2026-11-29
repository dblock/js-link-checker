export { RedirectLimitError, RedirectLoopError, UnsupportedSchemeError } from "./errors.js";
export { npmFallbacks } from "./fallbacks.js";
export { defaultFragmentsToSkip } from "./fragments.js";
export { checkUrls, LinkChecker } from "./link-checker.js";
export { FileStore, MemoryStore } from "./stores.js";
export { version } from "./version.js";

/**
 * @typedef {import("./options.js").LinkCheckerOptions} LinkCheckerOptions
 * @typedef {import("./link-checker.js").LinkCheckResult} LinkCheckResult
 * @typedef {import("./link-checker.js").LinkCheckResults} LinkCheckResults
 * @typedef {import("./link-checker.js").ResultState} ResultState
 * @typedef {import("./link-checker.js").Redirect} Redirect
 * @typedef {import("./cache.js").CacheOptions} CacheOptions
 * @typedef {import("./stores.js").CacheStore} CacheStore
 * @typedef {import("./fragments.js").FragmentToSkip} FragmentToSkip
 * @typedef {import("./fragments.js").FragmentPattern} FragmentPattern
 * @typedef {import("./fallbacks.js").Fallback} Fallback
 * @typedef {import("./fallbacks.js").Fallbacks} Fallbacks
 */
