import test from "node:test";
import assert from "node:assert/strict";
import { Recorder } from "../src/recorder.js";

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test("stopping a recorder that is still starting rejects warm promptly", async () => {
  const recorder = new Recorder({ binDir: "/tmp", command: "exec sleep 30" });
  await recorder.init();
  const warming = recorder.warm({ timeoutMs: 10_000 });
  warming.catch(() => {});
  await delay(60);

  const started = Date.now();
  await recorder.stop();
  await assert.rejects(warming, (error) => error.code === "STOPPED");
  assert.ok(Date.now() - started < 3000, "stop should not wait for the warm timeout");
});

test("killNow also settles a pending warm", async () => {
  const recorder = new Recorder({ binDir: "/tmp", command: "exec sleep 30" });
  await recorder.init();
  const warming = recorder.warm({ timeoutMs: 10_000 });
  warming.catch(() => {});
  await delay(60);

  const started = Date.now();
  recorder.killNow();
  await assert.rejects(warming, (error) => error.code === "STOPPED");
  assert.ok(Date.now() - started < 1000, "killNow should reject without waiting for a timeout");
});

test("a recorder can warm again after being stopped", async () => {
  const recorder = new Recorder({ binDir: "/tmp", command: "printf '\\0\\0\\0\\0'; exec sleep 30" });
  await recorder.init();

  for (let round = 0; round < 2; round++) {
    const chunk = new Promise((resolve) => recorder.once("data", resolve));
    await recorder.warm({ timeoutMs: 5_000 });
    assert.equal(recorder.isWarm, true);
    assert.equal((await chunk).length, 2);
    await recorder.stop();
    assert.equal(recorder.isWarm, false);
  }
});
