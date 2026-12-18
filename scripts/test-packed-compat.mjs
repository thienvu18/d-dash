// RT56. Run after npm run build, from the d-dash root.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const temp = mkdtempSync(join(tmpdir(), "d-dash-compat-"));
const packages = resolve("packages");
const consumers = readdirSync(packages).filter(name => name !== "core");
const npm = process.platform === "win32" ? "npm.cmd" : "npm";

function pack(name) {
  const output = execFileSync(npm, ["pack", "--ignore-scripts", "--json", "--pack-destination", temp], {
    cwd: join(packages, name), encoding: "utf8",
  });
  const [artifact] = JSON.parse(output);
  return join(temp, artifact.filename);
}

// Changesets rewrites regular dependency ranges (builder) to the new core only,
// while peer ranges keep their 0.4.x alternative.
function acceptsCore04(name) {
  const manifest = JSON.parse(readFileSync(join(packages, name, "package.json"), "utf8"));
  const range = manifest.peerDependencies?.["@d-dash/core"] ?? manifest.dependencies?.["@d-dash/core"] ?? "";
  return range.split("||").some(part => part.trim().startsWith("^0.4"));
}

function verify(label, version, core, names, skip = []) {
  const cwd = join(temp, label);
  mkdirSync(cwd);
  writeFileSync(join(cwd, "package.json"), JSON.stringify({ private: true, type: "module" }));
  console.log(`RT56 testing ${names.join(", ")} with @d-dash/core@${version}`);
  execFileSync(npm, [
    "install", "--strict-peer-deps", "--legacy-peer-deps=false", "--ignore-scripts",
    "--no-audit", "--no-fund", core, ...names.map(name => tarballs[name]),
  ], { cwd, stdio: "inherit" });
  const { packages: installed } = JSON.parse(readFileSync(join(cwd, "package-lock.json"), "utf8"));
  const cores = Object.keys(installed).filter(path => path.endsWith("node_modules/@d-dash/core"));
  assert.deepEqual(cores, ["node_modules/@d-dash/core"]);
  assert.equal(installed[cores[0]].version, version);

  // Exercise public package exports in place of workspace-relative dist imports.
  // The smoke test imports every consumer, so it needs the complete set.
  const tests = [];
  if (names.length === consumers.length) {
    const smoke = join(cwd, "packed-consumer.mjs");
    copyFileSync(new URL("./packed-consumer.mjs", import.meta.url), smoke);
    tests.push(smoke);
  }
  for (const name of names) {
    const dir = join(packages, name, "tests");
    for (const file of readdirSync(dir).filter(file => file.endsWith(".spec.js"))) {
      const source = readFileSync(join(dir, file), "utf8");
      const test = join(cwd, `${name}-${file}`);
      writeFileSync(test, source.replaceAll('"../dist/index.js"', `"@d-dash/${name}"`));
      tests.push(test);
    }
  }
  execFileSync(process.execPath, ["--test", ...skip, ...tests], { cwd, stdio: "inherit" });
}

const tarballs = {};

try {
  for (const name of consumers) tarballs[name] = pack(name);
  // T-C28 asserts scheduler cancellation, which the published 0.4.2 core lacks.
  verify("published", "0.4.2", "@d-dash/core@0.4.2", consumers.filter(acceptsCore04),
    ["--test-skip-pattern=T-C28"]);
  // Changesets sets the release version, so check the workspace core as packed.
  const { version } = JSON.parse(readFileSync(join(packages, "core", "package.json"), "utf8"));
  verify("workspace", version, pack("core"), consumers);
} finally {
  rmSync(temp, { recursive: true, force: true });
}
