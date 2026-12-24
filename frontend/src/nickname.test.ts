import assert from "node:assert/strict";
import { test } from "node:test";
import { nicknameFor } from "./nickname.ts";

test("nickname is the server and the last three login digits", () => {
  assert.equal(nicknameFor("Deriv-Demo", "1234567"), "Deriv-Demo 567");
  assert.equal(nicknameFor(" Deriv-Demo ", "42"), "Deriv-Demo 42");
  assert.equal(nicknameFor("Deriv-Demo", ""), "Deriv-Demo");
  assert.equal(nicknameFor("", "1234567"), "");
});
