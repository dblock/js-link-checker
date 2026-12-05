import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import test from "node:test";
import { fileURLToPath } from "node:url";

// npm-package-release supports Node.js ^22.14.0 || ^24 || >=26, which excludes Node.js 25 of the package's engines.
const major = Number(process.versions.node.split(".")[0]);

test("the release configuration publishes the validated archive and prepares the next version", {
  // Releases run on Linux, and this test takes most of the Windows CI time.
  skip: major === 25 || process.platform === "win32",
}, async (t) => {
  const { ReleaseTestProject } = await import("npm-package-release/testing");
  const { createReleaseWorkflow } = await import("../npr.config.js");
  const project = await ReleaseTestProject.create();
  t.after(() => project.dispose());
  const root = fileURLToPath(new URL("../", import.meta.url));
  await project.copyFiles(root, [
    ".gitignore", "README.md", "LICENSE", "CONTRIBUTING.md", "DESIGN.md", "RELEASING.md", "tsconfig.json",
    "tsconfig.build.json", "test/package.check.js",
  ]);
  await project.copyFiles(root, "src/**/*.js");
  await project.write("CHANGELOG.md", [
    "# Changelog", "", "## 0.1.0 (Next)", "",
    "- Exercise the release workflow.", "- Your contribution here.", "",
  ].join("\n"));
  const manifest = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  const { typescript, "@types/node": types } = manifest.devDependencies;
  await project.write("package.json", JSON.stringify({
    ...manifest,
    version: "0.1.0",
    scripts: {
      test: "node --check src/index.js",
      lint: "node --check src/link-checker.js",
      "build:types": manifest.scripts["build:types"],
      prepack: manifest.scripts.prepack,
      "package:check": manifest.scripts["package:check"],
    },
    devDependencies: { typescript, "@types/node": types },
  }));
  await project.run("npm", ["install", "--no-audit", "--no-fund"]);
  await project.commit();
  const released = "0.1.0";
  const workflow = createReleaseWorkflow(project.services);
  const prepared = await workflow.prepare({ ...project.options, version: released });
  assert.equal(await project.publisher.view(manifest.name, released), null);
  const result = await workflow.run({ ...project.options, version: released, env: prepared.runtime.env });
  assert.equal(result.verification, "verified");
  const [artifact] = result.artifacts ?? [];
  assert.ok(artifact, "The release must retain its archive.");
  const releaseNotes = await project.remoteFile(`v${released}`, "CHANGELOG.md");
  assert.match(releaseNotes, /^## 0\.1\.0 \(\d{4}\/\d{2}\/\d{2}\)$/mu);
  assert.doesNotMatch(releaseNotes, /Your contribution here/u);
  assert.equal(JSON.parse(await project.remoteFile(`v${released}`, "package.json")).version, released);
  assert.match(await project.remoteFile("master", "CHANGELOG.md"),
    /^## 0\.1\.1 \(Next\)\n\n- Your contribution here\./mu);
  assert.equal(JSON.parse(await project.remoteFile("master", "package.json")).version, "0.1.1");
  const archive = await readFile(project.publisher.archive(manifest.name, released));
  assert.deepEqual(archive, await readFile(project.host.archive(manifest.name, released)));
  assert.deepEqual(archive, await readFile(join(project.artifacts, artifact.filename)));
  assert.equal(await project.git("status", "--porcelain"), "");
});
