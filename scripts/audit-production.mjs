import { spawnSync } from "node:child_process";
import console from "node:console";
import process from "node:process";

const allowedAdvisoryUrls = new Set([
  // ExcelJS 4.4.0 reaches this advisory only through its archive-writing
  // dependency chain. The patched brace-expansion 5.x API is incompatible
  // with the minimatch versions in that chain. Remove this exception once
  // ExcelJS publishes a compatible dependency update.
  "https://github.com/advisories/GHSA-mh99-v99m-4gvg",
]);

const npmCliPath = process.env.npm_execpath;
if (!npmCliPath) {
  console.error("Run this audit through `npm run audit:prod`.");
  process.exit(1);
}

const audit = spawnSync(
  process.execPath,
  [npmCliPath, "audit", "--omit=dev", "--json"],
  {
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024,
  },
);

if (audit.error) {
  console.error(`Unable to run npm audit: ${audit.error.message}`);
  process.exit(1);
}

if (!audit.stdout.trim()) {
  console.error("npm audit did not return a JSON report.");
  if (audit.stderr.trim()) {
    console.error(audit.stderr.trim());
  }
  process.exit(1);
}

let report;
try {
  report = JSON.parse(audit.stdout);
} catch (error) {
  console.error(`Unable to parse npm audit output: ${error.message}`);
  console.error(audit.stdout);
  process.exit(1);
}

if (
  report.auditReportVersion !== 2 ||
  !report.vulnerabilities ||
  typeof report.vulnerabilities !== "object"
) {
  console.error("npm audit returned an unsupported report format.");
  console.error(JSON.stringify(report, null, 2));
  process.exit(1);
}

const vulnerabilities = report.vulnerabilities;
const allowanceCache = new Map();

function isAllowedVulnerability(name, visiting = new Set()) {
  if (allowanceCache.has(name)) {
    return allowanceCache.get(name);
  }
  if (visiting.has(name)) {
    return false;
  }

  const vulnerability = vulnerabilities[name];
  if (
    !vulnerability ||
    !Array.isArray(vulnerability.via) ||
    !vulnerability.via.length
  ) {
    return false;
  }

  const nextVisiting = new Set(visiting);
  nextVisiting.add(name);
  const allowed = vulnerability.via.every((cause) => {
    if (typeof cause === "string") {
      return isAllowedVulnerability(cause, nextVisiting);
    }
    return (
      cause &&
      typeof cause === "object" &&
      typeof cause.url === "string" &&
      allowedAdvisoryUrls.has(cause.url)
    );
  });

  allowanceCache.set(name, allowed);
  return allowed;
}

const vulnerabilityNames = Object.keys(vulnerabilities);
const allowedNames = vulnerabilityNames.filter((name) =>
  isAllowedVulnerability(name),
);
const blockingNames = vulnerabilityNames.filter(
  (name) => !isAllowedVulnerability(name),
);

if (blockingNames.length) {
  console.error(
    `Production dependency audit found ${blockingNames.length} blocking vulnerability record(s):`,
  );
  for (const name of blockingNames) {
    const vulnerability = vulnerabilities[name];
    console.error(
      `- ${name} (${vulnerability.severity ?? "unknown severity"})`,
    );
  }
  process.exit(1);
}

if (allowedNames.length) {
  console.warn(
    `Production dependency audit temporarily allowed ${allowedNames.length} record(s) caused only by GHSA-mh99-v99m-4gvg.`,
  );
} else {
  console.log("Production dependency audit found no vulnerabilities.");
}
