import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

const transient = /^npm (?:error|ERR!) code (?:ECONNRESET|ETIMEDOUT|ERR_SOCKET_TIMEOUT|EAI_AGAIN|E502|E503|E504)\s*$/im;

function install() {
  const result = spawnSync("npm", ["ci", "--no-audit", "--no-fund", "--fetch-retries=0", "--fetch-timeout=30000"], { encoding: "utf8" });
  process.stdout.write(result.stdout ?? "");
  process.stderr.write(result.stderr ?? "");
  if (result.error) console.error(result.error.message);
  return result;
}

export async function installLockedDependencies(run = install, wait = delay) {
  const first = run();
  if (first.status === 0) return 0;
  // Each attempt is a clean lockfile install. Retry only a recognized registry failure.
  if (!transient.test(first.stderr ?? "")) return first.status ?? 1;
  console.warn("::warning title=Dependency install retry::Temporary npm registry failure. Retrying the locked install once.");
  await wait(5_000);
  return run().status ?? 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = await installLockedDependencies();
}
