// Generates assets/logo.svg: two chain links on a yellow tile, the lower one broken, with "JS" in the corner.
// Run `npm run logo` after changing it; test/logo.test.js checks that the committed asset is up to date.
import { writeFile } from "node:fs/promises";
import process from "node:process";
import { fileURLToPath } from "node:url";

const yellow = "#f7df1e";

// The J and S glyphs of the community JavaScript logo, https://github.com/voodootikigod/logo.js, in its 630 by 630
// coordinates. Copyright (c) 2011 Christopher Williams and Manuel Strehl, MIT License; see assets/LICENSE.
const j = "m 165.65,526.47375 48.2125,-29.1775 C 223.16375,513.7875 231.625,527.74 251.92,527.74 c 19.45375,0 31.71875,-7.60975 31.71875,-37.21 l 0,-201.3 59.20375,0 0,202.1375 c 0,61.32 -35.94375,89.23125 -88.385,89.23125 -47.36125,0 -74.8525,-24.52875 -88.8075,-54.13";
const s = "m 375,520.13 48.20625,-27.91125 c 12.69,20.72375 29.1825,35.9475 58.36125,35.9475 24.53125,0 40.17375,-12.26475 40.17375,-29.18125 0,-20.29875 -16.06875,-27.48875 -43.135,-39.32625 l -14.7975,-6.3475 c -42.715,-18.18125 -71.05,-41.0175 -71.05,-89.2275 0,-44.40375 33.83125,-78.2375 86.695,-78.2375 37.6375,0 64.7025,13.11125 84.15375,47.36625 l -46.09625,29.60125 c -10.15,-18.1825 -21.1425,-25.37125 -38.0575,-25.37125 -17.33875,0 -28.335,10.995 -28.335,25.37125 0,17.7625 10.99625,24.9525 36.3675,35.94875 l 14.8,6.3425 c 50.325,21.56875 78.66,43.5575 78.66,93.03375 0,53.2875 -41.86625,82.465 -98.11,82.465 -54.97625,0 -90.5,-26.2175 -107.83625,-60.47375";
const ink = "#222";

/**
 * @param {number} x
 * @param {string} stroke
 * @param {number} width
 * @param {string} [extra]
 * @returns {string}
 */
function link(x, stroke, width, extra = "") {
  return `<rect x="${x}" y="-36" width="124" height="72" rx="36" stroke="${stroke}" stroke-width="${width}"${extra}/>`;
}

/**
 * Returns the logo as an SVG document. The links interlock: where they cross, the upper link passes over the lower
 * link below the chain's axis and under it above the axis, with a yellow contour at each crossing. "JS" uses the
 * glyph paths of the community JavaScript logo rather than font text, so the logo renders the same without any font.
 *
 * @returns {string}
 */
export function logo() {
  const lower = -108;
  const upper = -16;
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 260 260">',
    "  <title>js-link-checker</title>",
    "  <!-- The JS glyphs: Copyright (c) 2011 Christopher Williams and Manuel Strehl, MIT License,",
    "       https://github.com/voodootikigod/logo.js. -->",
    "  <defs>",
    '    <clipPath id="under"><rect x="-20" y="0" width="60" height="60"/></clipPath>',
    '    <clipPath id="over"><rect x="-20" y="-60" width="60" height="60"/></clipPath>',
    '    <clipPath id="seam"><rect x="-30" y="-60" width="70" height="60"/></clipPath>',
    "  </defs>",
    `  <rect width="260" height="260" rx="40" fill="${yellow}"/>`,
    '  <g transform="translate(130,130) rotate(-45) scale(0.875)" fill="none">',
    `    ${link(lower, ink, 18)}`,
    `    ${link(upper, yellow, 30, ' clip-path="url(#under)"')}`,
    `    ${link(upper, ink, 18)}`,
    `    <g clip-path="url(#over)">${link(lower, yellow, 30)}</g>`,
    `    <g clip-path="url(#seam)">${link(lower, ink, 18)}</g>`,
    `    <rect x="-122" y="-7" width="28" height="14" fill="${yellow}"/>`,
    "  </g>",
    `  <g transform="translate(124.1,131.6) scale(0.19)" fill="${ink}">`,
    `    <path d="${j}"/>`,
    `    <path d="${s}"/>`,
    "  </g>",
    "</svg>",
    "",
  ].join("\n");
}

/* c8 ignore next 3 -- runs only as `npm run logo`. */
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await writeFile(new URL("../assets/logo.svg", import.meta.url), logo());
}
