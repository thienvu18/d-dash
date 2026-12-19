import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const tsc = createRequire(import.meta.url).resolve("typescript/bin/tsc");
const consumer = fileURLToPath(new URL("./consumer.ts", import.meta.url));

for (const [module, resolution] of [["NodeNext", "NodeNext"], ["ESNext", "Bundler"]]) {
  test(`public core declarations compile with ${resolution}`, () => {
    const result = spawnSync(process.execPath, [
      tsc, "--ignoreConfig", "--noEmit", "--strict", "--skipLibCheck", "false",
      "--target", "ES2022", "--module", module, "--moduleResolution", resolution, consumer,
    ], { encoding: "utf8" });
    if (result.error) throw result.error;
    assert.equal(result.status, 0, result.stdout + result.stderr);
  });
}
