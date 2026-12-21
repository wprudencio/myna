import test from "node:test";
import assert from "node:assert/strict";
import { formatClock, formatDuration } from "../src/util.js";

test("formatDuration carries rounded seconds into the next minute", () => {
  assert.equal(formatDuration(0), "0.0s");
  assert.equal(formatDuration(7.4), "7.4s");
  assert.equal(formatDuration(59.94), "59.9s");
  assert.equal(formatDuration(59.95), "1m 0s");
  assert.equal(formatDuration(60), "1m 0s");
  assert.equal(formatDuration(119.6), "2m 0s");
  assert.equal(formatDuration(125.2), "2m 5s");
  assert.equal(formatDuration(NaN), "0s");
  assert.equal(formatDuration(-1), "0s");
});

test("formatClock never shows 60.0 seconds", () => {
  assert.equal(formatClock(0), "0:00.0");
  assert.equal(formatClock(3_200), "0:03.2");
  assert.equal(formatClock(59_960), "0:59.9");
  assert.equal(formatClock(60_000), "1:00.0");
  assert.equal(formatClock(119_999), "1:59.9");
  assert.equal(formatClock(-5), "0:00.0");
});
