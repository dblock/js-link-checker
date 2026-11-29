import assert from "node:assert/strict";
import test from "node:test";
import { fragmentTarget, missingFragment } from "../src/fragments.js";
import { isHtml, PageScanner, refreshUrl, scanPage } from "../src/html.js";
import { defaultFragmentsToSkip } from "../src/index.js";

test("isHtml accepts HTML and XHTML media types with parameters, in any case", () => {
  assert.equal(isHtml("text/html"), true);
  assert.equal(isHtml(" Text/HTML ; charset=utf-8"), true);
  assert.equal(isHtml(["application/xhtml+xml", "text/plain"]), true);
  assert.equal(isHtml("text/plain"), false);
  assert.equal(isHtml(undefined), false);
});

test("refreshUrl follows the shared declarative refresh steps", () => {
  /** @type {[string, string | undefined][]} */
  const cases = [
    ["0", ""],
    [" 5.5 ", ""],
    ["5;url=/x", "/x"],
    ["0, URL = \"/y\" z", "/y"],
    ["0; url='/z", "/z"],
    ["0;/plain ", "/plain"],
    ["0; u/abc", "u/abc"],
    ["1 next", "next"],
    ["x", undefined],
    ["1x", undefined],
    ["", undefined],
  ];
  for (const [content, expected] of cases) {
    assert.equal(refreshUrl(content), expected, content);
  }
});

test("scanPage finds ids, anchor names, and the first valid refresh, but not inside raw text", () => {
  const page = scanPage(`<!doctype html><p id=a ID=b><a name="c&amp;d">x</a><span name="n"></span>
    <script>"<div id=s>"</script><!-- <div id="comment"> --><div id="&#233;"></div><div id=""></div><p id=a>
    <meta http-equiv="refresh"><meta http-equiv="Content-Type" content="0;url=/no">
    <meta http-equiv=" Refresh " content="invalid"><meta http-equiv=refresh content="0; url='/new'">
    <meta http-equiv=refresh content="0; url=/later">`);
  assert.deepEqual(page, { anchors: ["a", "c&d", "é"], refresh: "/new" });
  assert.deepEqual(scanPage(`<meta http-equiv=refresh content=0><meta http-equiv=refresh content="0;url=/x">`),
    { anchors: [], refresh: undefined });
});

test("PageScanner decodes UTF-8 split across chunks", () => {
  const bytes = new TextEncoder().encode(`<div id="café">`);
  const scanner = new PageScanner();
  scanner.write(bytes.slice(0, 13));
  scanner.write(bytes.slice(13));
  assert.deepEqual(scanner.end().anchors, ["café"]);
});

test("fragmentTarget decodes fragments and skips empty, top, text, and skipped fragments", () => {
  const url = "https://example.com/page";
  assert.equal(fragmentTarget(url, "caf%C3%A9", []), "café");
  assert.equal(fragmentTarget(url, "100%", []), "100%");
  assert.equal(fragmentTarget(url, "install:~:text=gem", []), "install");
  for (const fragment of ["", "top", "TOP", ":~:text=install"]) {
    assert.equal(fragmentTarget(url, fragment, []), undefined, fragment);
  }
  const blob = "https://github.com/dblock/js-link-checker/blob/master/README.md";
  assert.equal(fragmentTarget(blob, "L10", defaultFragmentsToSkip), undefined);
  assert.equal(fragmentTarget(blob, "usage", defaultFragmentsToSkip), "usage");
  assert.equal(fragmentTarget("https://github.com/dblock/js-link-checker", "L10", defaultFragmentsToSkip), "L10");
  assert.equal(fragmentTarget(url, "caf%C3%A9", [[url, "café"]]), undefined);
  assert.equal(fragmentTarget(url, "caf%C3%A9", [[url, "caf%C3%A9"]]), undefined);
  assert.equal(fragmentTarget(url, "x", [["https://example.com/other", /./u]]), "x");
});

test("missingFragment matches decoded fragments, fragments as written, and GitHub heading ids", () => {
  const anchors = new Set(["café", "100%25", "user-content-usage"]);
  for (const fragment of ["caf%C3%A9", "100%25", "usage", "top", ""]) {
    assert.equal(missingFragment(new URL(`https://example.com/#${fragment}`), anchors, []), undefined, fragment);
  }
  assert.equal(missingFragment(new URL("https://example.com/#nope"), anchors, []), "nope");
});
