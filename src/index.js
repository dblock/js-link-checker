import packageJson from "../package.json" with { type: "json" };

/**
 * The installed version of js-link-checker.
 *
 * @type {string}
 */
export const version = packageJson.version;
