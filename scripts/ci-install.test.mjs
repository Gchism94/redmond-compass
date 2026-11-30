import assert from "node:assert/strict";
import { test } from "node:test";
import { installLockedDependencies } from "./ci-install.mjs";

const failure = (code) => ({ status: 1, stderr: `npm error code ${code}\nnpm error Installation failed\n` });
const success = { status: 0, stderr: "" };

const cases = [
  { name: "successful install runs once", attempts: [success], status: 0, waits: 0 },
  { name: "transient npm failure recovers once", attempts: [failure("E503"), success], status: 0, waits: 1 },
  { name: "repeated network failure stays red", attempts: [failure("EAI_AGAIN"), failure("EAI_AGAIN")], status: 1, waits: 1 },
  { name: "lockfile errors stay red without a retry", attempts: [failure("EUSAGE")], status: 1, waits: 0 },
  { name: "integrity errors stay red without a retry", attempts: [failure("EINTEGRITY")], status: 1, waits: 0 },
];

for (const { name, attempts, status, waits } of cases) {
  test(name, async () => {
    let calls = 0;
    let delays = 0;
    const result = await installLockedDependencies(() => attempts[calls++], async (duration) => {
      assert.equal(duration, 5_000);
      delays++;
    });
    assert.equal(result, status);
    assert.equal(calls, attempts.length);
    assert.equal(delays, waits);
  });
}
