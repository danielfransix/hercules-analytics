import assert from "node:assert/strict";
import test from "node:test";
import {
  addWorkspaceTab, closeWorkspaceTab, followWorkspaceLocation, readWorkspaceTabs, workspaceHref, workspaceTabTitle,
} from "./workspace-tab-state.ts";

const overview = "/accounts/demo/overview?tz=UTC";
const journal = "/accounts/demo/journal?entry=2026-12-25";
const position = "/accounts/demo/positions/9876543210000000";

test("accepts only local app workspace routes and keeps full report scope", () => {
  assert.equal(workspaceHref(overview), overview);
  assert.equal(workspaceHref(position + "/chart-data"), position + "/chart-data");
  for (const value of ["//outside.test/accounts/demo/journal", "/api/accounts/demo", "/__desktop/quit",
    "/accounts/demo/__proto__", "/accounts/demo/journal#fragment", "/accounts/demo%2Ftest/journal",
    "/accounts/demo/positions/%ZZ", "/accounts/demo/journal/one/two/three"]) {
    assert.equal(workspaceHref(value), null, value);
  }
  assert.deepEqual(workspaceTabTitle(position), { title: "Position #9876543210000000", accountId: "demo" });
});

test("switches history entries between tabs and preserves the other tab's route", () => {
  const initial = readWorkspaceTabs(null, overview, null);
  const both = addWorkspaceTab(initial, position);
  const journalInFirst = followWorkspaceLocation(both, journal, initial.activeId);
  assert.equal(journalInFirst.activeId, initial.activeId);
  assert.deepEqual(journalInFirst.tabs.map(tab => tab.href), [journal, position]);
  assert.deepEqual(readWorkspaceTabs(JSON.stringify(journalInFirst), journal, initial.activeId), journalInFirst);
  assert.deepEqual(followWorkspaceLocation(journalInFirst, position, both.activeId).tabs, journalInFirst.tabs);
});

test("closes to a neighbor and does not reuse IDs or remove the final tab", () => {
  const initial = readWorkspaceTabs(null, overview, null);
  const both = addWorkspaceTab(initial, journal);
  const closed = closeWorkspaceTab(both, both.activeId);
  assert.equal(closed.activeId, initial.activeId);
  assert.equal(closeWorkspaceTab(closed, closed.activeId), closed);
  assert.ok(addWorkspaceTab(closed, position).activeId > both.activeId);
});
