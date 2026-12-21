import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { VERSION } from "../src/args.js";
import { daemonPaths, writeJsonAtomic } from "../src/daemon-config.js";
import { describeState, runDaemonCommand } from "../src/daemon-control.js";

async function capture(fn) {
  const logs = [];
  const errors = [];
  const originalLog = console.log;
  const originalError = console.error;
  console.log = (...args) => logs.push(args.join(" "));
  console.error = (...args) => errors.push(args.join(" "));
  try {
    const code = await fn();
    return { code, logs, errors };
  } finally {
    console.log = originalLog;
    console.error = originalError;
  }
}

test("daemon version flags print the version and do not act", async () => {
  const top = await capture(() => runDaemonCommand(["--version"]));
  assert.equal(top.code, 0);
  assert.equal(top.logs[0], `myna daemon ${VERSION}`);

  for (const command of ["start", "stop", "status", "toggle"]) {
    const sub = await capture(() => runDaemonCommand([command, "--version"]));
    assert.equal(sub.code, 0, command);
    assert.equal(sub.logs[0], `myna daemon ${VERSION}`, command);
  }
});

test("describeState separates headless, host-managed, and stale states", async () => {
  const root = await fs.mkdtemp(join(tmpdir(), "myna-daemon-control-"));
  const paths = { root };
  const deadPid = 99_999_999;
  try {
    let current = await describeState(paths);
    assert.equal(current.running, false);
    assert.equal(current.state, null);

    /* Host-managed state whose daemon is gone while the UI process lives. */
    await writeJsonAtomic(daemonPaths(paths).state, {
      appPid: process.pid,
      daemonPid: deadPid,
      status: "idle",
      mic: "cold",
      hotkey: "⌃⌥Space",
      startedAt: Date.now(),
    });
    current = await describeState(paths);
    assert.equal(current.uiAlive, true);
    assert.equal(current.daemonAlive, false);
    assert.equal(current.running, false);

    const uiOnly = await capture(() => runDaemonCommand(["status", "--home", root]));
    assert.equal(uiOnly.code, 0);
    assert.match(uiOnly.logs.join("\n"), /myna daemon · ui-only/);

    /* Headless state puts the daemon pid in both pid fields. */
    await writeJsonAtomic(daemonPaths(paths).state, {
      appPid: process.pid,
      daemonPid: process.pid,
      headless: true,
      status: "idle",
      mic: "cold",
      startedAt: Date.now(),
    });
    current = await describeState(paths);
    assert.equal(current.headless, true);
    assert.equal(current.uiAlive, false);
    assert.equal(current.daemonAlive, true);
    assert.equal(current.running, true);

    const running = await capture(() => runDaemonCommand(["status", "--home", root]));
    assert.equal(running.code, 0);
    assert.match(running.logs.join("\n"), /myna daemon · running/);
    assert.match(running.logs.join("\n"), /mode\s+headless/);

    /* Older headless state files have no flag; equal PIDs are enough. */
    await writeJsonAtomic(daemonPaths(paths).state, {
      appPid: process.pid,
      daemonPid: process.pid,
      status: "idle",
    });
    current = await describeState(paths);
    assert.equal(current.headless, true);
    assert.equal(current.running, true);

    /* Stale state with no live process is reported as not running. */
    await writeJsonAtomic(daemonPaths(paths).state, {
      appPid: deadPid,
      daemonPid: deadPid,
      status: "idle",
    });
    const stale = await capture(() => runDaemonCommand(["status", "--home", root]));
    assert.equal(stale.code, 0);
    assert.match(stale.logs.join("\n"), /not running/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
