import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("RT75 release preparation requires built tarball compatibility before publishing", () => {
  const { scripts } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  const steps = scripts["release:prepare"].split(/\s*&&\s*/);
  const build = steps.indexOf("npm run build:release");
  assert.ok(build >= 0 && steps.indexOf("npm run test:packed") > build);
  assert.match(scripts["release:publish"], /^npm run release:prepare && /);
});
