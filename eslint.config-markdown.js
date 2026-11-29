import markdown from "@eslint/markdown";
import preferences from "eslint-plugin-markdown-preferences";
import paragraph from "eslint-plugin-markdown-preferences-paragraph";
import proseSpellcheck from "eslint-plugin-prose-spellcheck";
import markdownLinks from "eslint-plugin-markdown-links";
import unlinked from "eslint-plugin-markdown-links-unlinked";
import documentation from "./scripts/documentation-plugin.js";

export default [
  {
    ignores: ["coverage/**", "types/**"],
  },
  {
    files: ["*.md"],
    plugins: {
      markdown,
      "markdown-preferences": preferences,
      paragraph,
      "prose-spellcheck": proseSpellcheck,
      "markdown-links": markdownLinks,
      "markdown-links-unlinked": unlinked,
      documentation,
    },
    language: "markdown/gfm",
    rules: {
      ...markdown.configs.recommended[0].rules,
      ...preferences.configs.standard.rules,
      "markdown/no-duplicate-headings": "error",
      "markdown/no-bare-urls": "error",
      "markdown/no-html": ["error", { allowed: ["img"] }],
      "markdown-preferences/no-heading-trailing-punctuation": "error",
      // Allow both hard-break forms and unaligned tables, matching sibling packages.
      "markdown-preferences/hard-linebreak-style": "off",
      "markdown-preferences/no-text-backslash-linebreak": "off",
      "markdown-preferences/table-pipe-alignment": "off",
      "markdown-preferences/heading-casing": ["error", {
        style: "Title Case",
        preserveWords: ["JavaScript", "TypeScript", "Node.js", "npm", "API", "CI", "HTTP", "URL", "URLs", "README", "js-link-checker"],
      }],
      "paragraph/wrap": ["error", { width: "nowrap" }],
      "prose-spellcheck/spellcheck": ["error", {
        dictionaries: ["@cspell/dict-en_us", "@cspell/dict-software-terms", "./.spellcheck.txt"],
        baseDir: import.meta.dirname,
      }],
      // Local links only: documentation lint must not depend on the network.
      "markdown-links/no-missing-path": "error",
      "markdown-links/no-missing-fragments": "error",
      "documentation/first-heading": "error",
      "documentation/final-newline": "error",
      // Every documentation page must be reachable from README.
      "markdown-links-unlinked/no-unlinked-pages": ["error", { roots: ["README.md", "AGENTS.md"] }],
    },
  },
];
