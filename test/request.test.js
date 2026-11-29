import assert from "node:assert/strict";
import test from "node:test";
import { errors } from "undici";
import { errorType } from "../src/request.js";

/**
 * @param {string} code
 * @returns {Error}
 */
function withCode(code) {
  return Object.assign(new Error(code), { code });
}

test("errorType recognizes timeouts", () => {
  assert.equal(errorType(AbortSignal.timeout(1).reason ?? new DOMException("timed out", "TimeoutError")), "timeout");
  assert.equal(errorType(Object.assign(new Error("timed out"), { name: "TimeoutError" })), "timeout");
  assert.equal(errorType(new errors.HeadersTimeoutError()), "timeout");
  assert.equal(errorType(new errors.BodyTimeoutError()), "timeout");
  assert.equal(errorType(new errors.ConnectTimeoutError()), "timeout");
  assert.equal(errorType(withCode("ETIMEDOUT")), "timeout");
});

test("errorType recognizes connection errors, including causes", () => {
  assert.equal(errorType(withCode("ECONNREFUSED")), "connection");
  assert.equal(errorType(new errors.SocketError("closed")), "connection");
  assert.equal(errorType(new TypeError("fetch failed", { cause: withCode("ENOTFOUND") })), "connection");
});

test("errorType reports other errors and non-errors as other", () => {
  assert.equal(errorType(new errors.InvalidArgumentError("bad")), "other");
  assert.equal(errorType(withCode("EACCES")), "other");
  assert.equal(errorType("ECONNREFUSED"), "other");
  assert.equal(errorType(undefined), "other");
});
