import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const shell = process.platform === "win32";
const manifest = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));

/**
 * Packs the package into an empty directory and returns the only archive. This avoids parsing `npm pack --json`,
 * whose shape differs between npm 11 and npm 12 (the release workflow's npm).
 *
 * @param {string} directory
 * @returns {Promise<string>}
 */
async function pack(directory) {
  const destination = join(directory, "pack");
  await mkdir(destination);
  execFileSync(npm, ["pack", "--pack-destination", destination], { cwd: root, stdio: "pipe", shell });
  const archives = (await readdir(destination)).filter((name) => name.endsWith(".tgz"));
  assert.equal(archives.length, 1, `npm pack must produce one archive, found: ${archives.join(", ")}`);
  return join(destination, archives[0]);
}

test("the packed archive installs, imports, and type-checks in a consumer", async () => {
  const directory = await mkdtemp(join(tmpdir(), "js-link-checker-consumer-"));
  try {
    const archive = process.env.PACKAGE_ARCHIVE || await pack(directory);
    const paths = execFileSync("tar", ["-tzf", archive], { encoding: "utf8" })
      .trim().split(/\r?\n/u).map((path) => path.replace(/^package\//u, ""));
    for (const path of ["package.json", "src/index.js", "types/index.d.ts", "README.md", "LICENSE", "CHANGELOG.md"]) {
      assert.ok(paths.includes(path), `The archive must include ${path}.`);
    }
    assert.ok(paths.every((path) =>
      !/^(?:test|scripts|node_modules|coverage)\//u.test(path) && !path.endsWith(".tgz")
    ), "The archive must exclude development and generated files.");

    await writeFile(join(directory, "package.json"), JSON.stringify({ private: true, type: "module" }));
    execFileSync(npm, ["install", "--ignore-scripts", "--no-audit", "--no-fund", archive], {
      cwd: directory, stdio: "pipe", shell,
    });
    const installed = JSON.parse(await readFile(join(directory, "node_modules/js-link-checker/package.json"), "utf8"));
    assert.equal(installed.version, manifest.version);

    await writeFile(join(directory, "consumer.js"), [
      'import { LinkChecker, version } from "js-link-checker";',
      'const { error } = await new LinkChecker().check("not a url").run();',
      "console.log(version, error[0].reason);",
      "",
    ].join("\n"));
    const output = execFileSync(process.execPath, ["consumer.js"], { cwd: directory, encoding: "utf8" });
    assert.equal(output.trim(), `${manifest.version} Invalid URL`);

    await writeFile(join(directory, "consumer.ts"), [
      'import { LinkChecker, type LinkCheckResult, version } from "js-link-checker";',
      "const value: string = version;",
      'const checker = new LinkChecker({ maxRedirects: 1, hostHeaders: [[/example/u, { "X-Test": "1" }]] });',
      'checker.on("result", (result: LinkCheckResult) => console.log(result.state, result.status));',
      "export { checker, value };",
      "",
    ].join("\n"));
    await writeFile(join(directory, "tsconfig.json"), JSON.stringify({
      compilerOptions: {
        module: "nodenext", moduleResolution: "nodenext", target: "es2023", strict: true, noEmit: true,
        // Like any Node.js consumer, it needs Node.js types; the repository's keep the test offline.
        typeRoots: [join(root, "node_modules/@types")], types: ["node"],
      },
      files: ["consumer.ts"],
    }));
    const tsc = join(root, "node_modules/typescript/bin/tsc");
    execFileSync(process.execPath, [tsc, "--project", join(directory, "tsconfig.json")], { cwd: directory, stdio: "pipe" });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
