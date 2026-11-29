import js from "@eslint/js";
import markdown from "@eslint/markdown";
import globals from "globals";

export default [
  {
    ignores: ["coverage/**", "types/**"],
  },
  {
    ...js.configs.recommended,
    files: ["**/*.js"],
    languageOptions: {
      globals: globals.node,
    },
    rules: {
      // Rest destructuring leaves out the properties named before it, which are then unused on purpose.
      "no-unused-vars": ["error", { ignoreRestSiblings: true }],
    },
  },
  {
    files: ["*.md"],
    plugins: { markdown },
    processor: "markdown/markdown",
  },
  {
    // Documentation examples are fragments that show the API, not complete programs.
    files: ["**/*.md/*.js"],
    rules: {
      "no-unused-vars": "off",
    },
  },
];
