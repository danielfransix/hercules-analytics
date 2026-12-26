import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ApiError, get, write } from "./api";
import { createNoteAutosave, type Note } from "./note-autosave";

vi.mock("./api", () => ({
  get: vi.fn(),
  write: vi.fn(),
  ApiError: class extends Error {
    constructor(public status: number, message: string) { super(message); }
  },
}));

const path = "/api/accounts/test/notes/day/2026-12-25%40UTC";
const key = "hercules-analytics:journal:" + path;
const initial: Note = { entryKind: "day", entryKey: "2026-12-25@UTC", content: null, draft: null, revision: 0, draftRevision: 0, updatedAt: null };

beforeEach(() => {
  vi.useFakeTimers();
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

it("commits after leaving the note and serializes the next edit behind its first write", async () => {
  const queue = createNoteAutosave(path, initial);
  let complete!: (note: Note) => void;
  vi.mocked(write).mockImplementationOnce(() => new Promise<Note>(resolve => { complete = resolve; }))
    .mockResolvedValueOnce({ ...initial, content: "Second", revision: 2, draftRevision: 2 });
  const leave = queue.subscribe(() => {});
  queue.edit({ markdown: "First" });
  leave();
  await vi.advanceTimersByTimeAsync(600);
  queue.edit({ markdown: "Second" });
  await vi.advanceTimersByTimeAsync(600);
  expect(write).toHaveBeenCalledTimes(1);

  complete({ ...initial, content: "First", revision: 1, draftRevision: 1 });
  await vi.advanceTimersByTimeAsync(600);
  expect(write).toHaveBeenLastCalledWith("PUT", path, expect.objectContaining({
    content: expect.objectContaining({ markdown: "Second" }), revision: 1, draftRevision: 1,
  }));
  expect(queue.snapshot()).toMatchObject({ entry: { markdown: "Second" }, phase: "saved" });
  expect(localStorage.getItem(key)).toBeNull();
});

it("clears an emptied note but retains mood and tags when set", async () => {
  vi.mocked(write).mockResolvedValue({ ...initial, revision: 1, draftRevision: 1 });
  const empty = createNoteAutosave(path, { ...initial, content: "Erase me" });
  empty.edit({ markdown: "" });
  await vi.advanceTimersByTimeAsync(600);
  expect(write).toHaveBeenLastCalledWith("PUT", path, expect.objectContaining({ content: null }));

  const metadata = { markdown: "", mood: "calm", tags: ["London"], ruleAdherence: null, rating: null };
  const rated = createNoteAutosave(path, { ...initial, content: JSON.stringify({ ...metadata, markdown: "Erase only the text" }) });
  rated.edit({ markdown: "" });
  await vi.advanceTimersByTimeAsync(600);
  expect(write).toHaveBeenLastCalledWith("PUT", path, expect.objectContaining({ content: metadata }));
});

it("preserves the local editor on a conflict and saves against the latest revision only after explicitly opting in", async () => {
  const queue = createNoteAutosave(path, initial);
  const latest = { ...initial, content: "Another window", revision: 1, draftRevision: 1 };
  vi.mocked(get).mockResolvedValue(latest);
  vi.mocked(write)
    .mockRejectedValueOnce(new ApiError(409, "The note changed"))
    .mockResolvedValueOnce({ ...initial, content: "My text", revision: 2, draftRevision: 2 });
  queue.edit({ markdown: "My text" });
  await vi.advanceTimersByTimeAsync(600);
  expect(queue.snapshot()).toMatchObject({ phase: "conflict", entry: { markdown: "My text" } });
  expect(localStorage.getItem(key)).toContain("My text");

  await queue.keepEdits();
  await vi.advanceTimersByTimeAsync(600);
  expect(write).toHaveBeenLastCalledWith("PUT", path, expect.objectContaining({ revision: 1, draftRevision: 1 }));
  expect(queue.snapshot().phase).toBe("saved");
});

it("promotes an existing server draft automatically and recovers a lost save response without replay", async () => {
  const queue = createNoteAutosave(path, { ...initial, draft: "Previously drafted", draftRevision: 2 });
  const leave = queue.subscribe(() => {});
  await vi.advanceTimersByTimeAsync(0);
  vi.mocked(write).mockRejectedValueOnce(new ApiError(409, "The note changed"));
  vi.mocked(get).mockResolvedValueOnce({ ...initial, content: "Previously drafted", revision: 1, draftRevision: 3 });
  await vi.advanceTimersByTimeAsync(600);

  expect(write).toHaveBeenCalledTimes(1);
  expect(write).toHaveBeenCalledWith("PUT", path, expect.objectContaining({ draftRevision: 2 }));
  expect(queue.snapshot().phase).toBe("saved");
  leave();
});
