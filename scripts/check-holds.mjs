#!/usr/bin/env node
/**
 * Is any Renovate hold in this repo ready to lift?
 *
 *   node scripts/check-holds.mjs              # consistency + live registry check
 *   node scripts/check-holds.mjs --self-test  # prove the verdicts, no network
 *
 * A hold is an `allowedVersions` rule in renovate.json. It stops Renovate from
 * proposing a major, and nothing about it expires: left alone, it keeps the repo
 * on the old line long after the reason is gone. So every hold is declared in
 * scripts/holds.json with the condition that lifts it, and this script checks
 * two things:
 *
 *   1. renovate.json and holds.json name the same holds with the same ranges.
 *      A rule without a lift condition, or a lift condition for a rule that no
 *      longer exists, exits 1.
 *   2. For each hold, the latest release of `liftWhen.package` on the npm
 *      registry is read, and its `liftWhen.peer` peer range is tested against
 *      `liftWhen.admits`. A range that admits it exits 2: the hold can lift.
 *
 * Exit codes follow the freshness checks: 0 nothing to do, 2 a hold can lift,
 * 1 no verdict could be reached. Not a pull-request gate: the answer changes
 * when someone publishes a package, not when this repo changes, so it runs on
 * a schedule (.github/workflows/hold-lift.yml) where a red run is the notice.
 *
 * `semver` is read from node_modules, so run it after `npm ci`.
 */
import { readFileSync } from "node:fs";

const fail = (msg) => {
  console.error(`check-holds: ${msg}`);
  process.exit(1);
};

/** The holds renovate.json declares: package name -> allowedVersions. */
export function renovateHolds(renovate) {
  const out = new Map();
  for (const rule of renovate.packageRules ?? []) {
    if (!rule.allowedVersions) continue;
    for (const name of rule.matchPackageNames ?? []) out.set(name, rule.allowedVersions);
  }
  return out;
}

/** Disagreements between renovate.json's holds and holds.json, as messages. */
export function consistency(renovate, declared) {
  const errors = [];
  const inRenovate = renovateHolds(renovate);
  const inFile = new Map(declared.holds.map((h) => [h.package, h.allowedVersions]));
  for (const [name, range] of inRenovate) {
    if (!inFile.has(name))
      errors.push(
        `renovate.json holds ${name} at ${range}, but scripts/holds.json gives no lift condition for it`,
      );
    else if (inFile.get(name) !== range)
      errors.push(
        `${name}: renovate.json holds it at ${range}, scripts/holds.json at ${inFile.get(name)}`,
      );
  }
  for (const name of inFile.keys()) {
    if (!inRenovate.has(name))
      errors.push(
        `scripts/holds.json declares a hold on ${name}, which renovate.json no longer has; remove it`,
      );
  }
  return errors;
}

/** True when the peer range admits the target version. */
export function admits(semver, range, version) {
  return typeof range === "string" && semver.satisfies(version, range);
}

async function main() {
  const { default: semver } = await import("semver").catch(() =>
    fail("semver is not installed; run npm ci first"),
  );
  if (process.argv.includes("--self-test")) return selfTest(semver);

  const renovate = JSON.parse(readFileSync("renovate.json", "utf-8"));
  const declared = JSON.parse(readFileSync("scripts/holds.json", "utf-8"));
  const errors = consistency(renovate, declared);
  if (errors.length)
    fail(`renovate.json and scripts/holds.json disagree:\n  - ${errors.join("\n  - ")}`);

  const ready = [];
  for (const h of declared.holds) {
    const { package: pkg, peer, admits: target } = h.liftWhen;
    const res = await fetch(`https://registry.npmjs.org/${pkg}/latest`).catch((e) =>
      fail(`registry unreachable for ${pkg}: ${e.message}`),
    );
    if (!res.ok) fail(`registry answered ${res.status} for ${pkg}`);
    const latest = await res.json();
    const range = latest.peerDependencies?.[peer];
    if (range === undefined)
      fail(
        `${pkg}@${latest.version} declares no ${peer} peer; the lift condition for ${h.package} needs rewriting`,
      );
    if (admits(semver, range, target)) {
      ready.push(
        `${h.package} ${h.allowedVersions} can lift: ${pkg}@${latest.version} peers on ${peer} ${range}, which admits ${target}`,
      );
    } else {
      console.log(
        `hold on ${h.package} ${h.allowedVersions} stays: ${pkg}@${latest.version} peers on ${peer} ${range}`,
      );
    }
  }
  if (ready.length) {
    console.error(
      `A hold can lift. Remove the rule from renovate.json and the entry from scripts/holds.json, then let Renovate propose the major:\n  - ${ready.join("\n  - ")}`,
    );
    process.exit(2);
  }
}

function selfTest(semver) {
  const rule = { packageRules: [{ matchPackageNames: ["typescript"], allowedVersions: "<7" }] };
  const file = { holds: [{ package: "typescript", allowedVersions: "<7" }] };
  const cases = [
    ["matching holds agree", consistency(rule, file).length === 0],
    ["a rule without a lift condition is caught", consistency(rule, { holds: [] }).length === 1],
    ["a stale lift condition is caught", consistency({ packageRules: [] }, file).length === 1],
    [
      "a range mismatch is caught",
      consistency(rule, { holds: [{ package: "typescript", allowedVersions: "<8" }] }).length === 1,
    ],
    ["typedoc 0.28's range keeps the hold", !admits(semver, "5.0.x || 5.9.x || 6.0.x", "7.0.0")],
    ["a range naming 7.x lifts it", admits(semver, "5.0.x || 6.0.x || 7.0.x", "7.0.0")],
    ["an open range lifts it", admits(semver, ">=5.0.0", "7.0.0")],
    ["a missing range never lifts it", !admits(semver, undefined, "7.0.0")],
  ];
  const failed = cases.filter(([, ok]) => !ok);
  for (const [name, ok] of cases) console.log(`${ok ? "ok  " : "FAIL"} ${name}`);
  if (failed.length) process.exit(1);
}

await main();
