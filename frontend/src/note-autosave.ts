import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ApiError, get, write } from "./api";

export type Entry = { markdown: string; mood: string; ruleAdherence: boolean | null; tags: string[]; rating: number | null };
export type Note = { entryKind: string; entryKey: string; content: string | null; draft: string | null; revision: number; draftRevision: number; updatedAt: string | null };
type Shadow = { entry: Entry; revision: number; draftRevision: number };
type State = { entry: Entry; phase: "idle" | "saving" | "saved" | "error" | "conflict"; error?: string };

const blank: Entry = { markdown: "", mood: "", ruleAdherence: null, tags: [], rating: null };
const queues = new Map<string, ReturnType<typeof createNoteAutosave>>();

function content(text: string | null): Entry {
  if (!text) return blank;
  try {
    const value = JSON.parse(text) as Partial<Entry> | null;
    if (value && typeof value.markdown === "string") return {
      markdown: value.markdown,
      mood: typeof value.mood === "string" ? value.mood : "",
      ruleAdherence: value.ruleAdherence === true || String(value.ruleAdherence) === "yes" ? true : value.ruleAdherence === false || String(value.ruleAdherence) === "no" ? false : null,
      tags: Array.isArray(value.tags) ? value.tags.filter(item => typeof item === "string") : [],
      rating: typeof value.rating === "number" ? value.rating : null,
    };
  } catch { /* Older plain text notes also load. */ }
  return { ...blank, markdown: text };
}

function documentFor(entry: Entry) {
  const tags = entry.tags.map(tag => tag.trim()).filter(Boolean);
  const ruleAdherence = entry.ruleAdherence === null ? null : entry.ruleAdherence ? "yes" : "no";
  if (!entry.markdown && !entry.mood && ruleAdherence === null && !tags.length && entry.rating === null) return null;
  return { markdown: entry.markdown, mood: entry.mood, ruleAdherence, tags, rating: entry.rating };
}

function sameDocument(entry: Entry, text: string | null) {
  return JSON.stringify(documentFor(entry)) === JSON.stringify(documentFor(content(text)));
}

const message = (reason: unknown) => reason instanceof Error ? reason.message : "The local workspace did not respond.";

export function createNoteAutosave(path: string, initial: Note, idle = () => {}) {
  const key = "hercules-analytics:journal:" + path;
  let raw: string | null = null;
  let recovery: Shadow | null = null;
  try {
    const stored = localStorage.getItem(key);
    const candidate = JSON.parse(stored ?? "null") as Shadow | null;
    if (candidate && typeof candidate.entry?.markdown === "string" &&
        Number.isSafeInteger(candidate.revision) && Number.isSafeInteger(candidate.draftRevision)) {
      recovery = { ...candidate, entry: content(JSON.stringify(candidate.entry)) };
      raw = stored;
    }
  } catch { /* Local storage is optional. */ }

  let base = initial;
  let entry = recovery?.entry ?? content(base.draft ?? base.content);
  const wasSaved = recovery && base.draft === null && sameDocument(entry, base.content);
  const conflict = recovery && !wasSaved && (recovery.revision !== base.revision || recovery.draftRevision !== base.draftRevision);
  if (conflict && recovery) base = { ...base, revision: recovery.revision, draftRevision: recovery.draftRevision };
  let state: State = { entry, phase: conflict ? "conflict" : wasSaved ? "saved" : base.draft !== null || recovery ? "saving" : "idle" };
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running = false;
  let eviction: ReturnType<typeof setTimeout> | undefined;
  const subscribers = new Set<() => void>();
  let onSaved: (() => void) | undefined;

  function update(phase: State["phase"], error?: string) {
    state = { entry, phase, error };
    subscribers.forEach(listener => listener());
  }

  function persist() {
    try {
      raw = JSON.stringify({ entry, revision: base.revision, draftRevision: base.draftRevision } satisfies Shadow);
      localStorage.setItem(key, raw);
    } catch { /* Autosave still works when local storage is disabled. */ }
  }

  function clearShadow() {
    try {
      // An independent browser window may already have written a newer recovery copy.
      if (raw && localStorage.getItem(key) === raw) localStorage.removeItem(key);
      raw = null;
    } catch { /* Local storage is optional. */ }
  }

  function release() {
    if (subscribers.size || running || timer !== undefined) return;
    // A tab may reopen before an earlier note GET finishes, so keep the confirmed revision briefly.
    clearTimeout(eviction);
    eviction = setTimeout(() => {
      if (!subscribers.size && !running && timer === undefined) idle();
    }, 30_000);
  }

  function schedule() {
    clearTimeout(timer);
    if (running) return;
    timer = setTimeout(() => {
      timer = undefined;
      void save();
    }, 600);
  }

  function accept(result: Note) {
    base = result;
    if (sameDocument(entry, result.content) && result.draft === null) {
      clearShadow();
      update("saved");
    } else {
      persist();
      update("saving");
    }
    const notify = onSaved;
    if (state.phase === "saved") onSaved = undefined;
    notify?.();
  }

  async function save() {
    if (running || state.phase !== "saving") return;
    if (base.draft === null && sameDocument(entry, base.content)) {
      clearShadow();
      update("saved");
      release();
      return;
    }
    const submitted = entry;
    running = true;
    try {
      accept(await write<Note>("PUT", path, {
        content: documentFor(submitted), revision: base.revision, draftRevision: base.draftRevision,
      }));
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 409) {
        // Recover a successful write whose response was lost without replaying it.
        const latest = await get<Note>(path).catch(() => null);
        if (latest?.draft === null && sameDocument(submitted, latest.content)) accept(latest);
        else update("conflict");
      } else if (entry === submitted) {
        update("error", message(reason));
      }
    } finally {
      running = false;
      if (state.phase === "saving") schedule();
      release();
    }
  }

  return {
    snapshot: () => state,
    subscribe(listener: () => void) {
      clearTimeout(eviction);
      subscribers.add(listener);
      if (wasSaved && state.phase === "saved") clearShadow();
      if (state.phase === "saving" && timer === undefined) schedule();
      return () => {
        subscribers.delete(listener);
        release();
      };
    },
    receive(note: Note) {
      if (running || note.revision < base.revision || note.draftRevision < base.draftRevision ||
          (note.revision === base.revision && note.draftRevision === base.draftRevision)) return;
      if (state.phase === "conflict") return;
      if (state.phase === "error" || state.phase === "saving") {
        if (note.draft === null && sameDocument(entry, note.content)) {
          base = note;
          clearTimeout(timer);
          timer = undefined;
          clearShadow();
          update("saved");
        } else {
          clearTimeout(timer);
          timer = undefined;
          update("conflict");
        }
        return;
      }
      base = note;
      entry = content(note.draft ?? note.content);
      update(note.draft === null ? "idle" : "saving");
      if (note.draft !== null) schedule();
    },
    edit(patch: Partial<Entry>, notify?: () => void) {
      entry = { ...entry, ...patch };
      onSaved = notify;
      persist();
      if (state.phase === "conflict") update("conflict");
      else {
        update("saving");
        schedule();
      }
    },
    retry() {
      if (state.phase !== "error") return;
      update("saving");
      schedule();
    },
    async keepEdits() {
      if (state.phase !== "conflict" || running) return;
      running = true;
      let shouldSave = false;
      update("saving");
      try {
        base = await get<Note>(path);
        persist();
        shouldSave = true;
      } catch (reason) {
        update("conflict", message(reason));
      } finally {
        running = false;
        if (shouldSave) schedule();
        release();
      }
    },
  };
}

export function useJournalAutosave(path: string, saved: Note, onChange?: () => void) {
  const [queue] = useState(() => {
    const existing = queues.get(path);
    if (existing) return existing;
    const created = createNoteAutosave(path, saved, () => {
      if (queues.get(path) === created) queues.delete(path);
    });
    queues.set(path, created);
    return created;
  });
  const state = useSyncExternalStore(queue.subscribe, queue.snapshot);
  const changed = useRef(onChange);
  changed.current = onChange;
  useEffect(() => queue.receive(saved), [queue, saved]);

  return { ...state, edit: (patch: Partial<Entry>) => queue.edit(patch, () => changed.current?.()), retry: queue.retry, keepEdits: queue.keepEdits };
}
