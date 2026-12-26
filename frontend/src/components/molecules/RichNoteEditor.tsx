import { Bold, Italic, List, ListOrdered, Underline } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { editorToMarkdown, isRecordReferenceHref, markdownToHtml } from "../../noteMarkdown";
import { Button } from "../atoms/Button";
import "./rich-note-editor.css";

const formats = [
  { command: "bold", label: "Bold", shortcut: "B", Icon: Bold },
  { command: "italic", label: "Italic", shortcut: "I", Icon: Italic },
  { command: "underline", label: "Underline", shortcut: "U", Icon: Underline },
  { command: "insertUnorderedList", label: "Bulleted list", shortcut: undefined, Icon: List },
  { command: "insertOrderedList", label: "Numbered list", shortcut: undefined, Icon: ListOrdered },
] as const;

type FormatCommand = typeof formats[number]["command"];
export type NoteReference = {
  kind: "position" | "order";
  id: string;
  symbol?: string | null;
  openedAt?: string | null;
  closedAt?: string | null;
  pnl?: string | null;
  href: string;
};

type Mention = { node: Text; from: number; through: number; query: string; range: Range };
type ReferenceSearch = { query: string; records: NoteReference[]; failed?: boolean };

function mentionAtCaret(element: HTMLDivElement): Mention | null {
  const selection = element.ownerDocument.getSelection();
  if (!selection?.isCollapsed || selection.anchorNode?.nodeType !== Node.TEXT_NODE) return null;
  const node = selection.anchorNode as Text;
  if (!element.contains(node) || node.parentElement?.closest("a, code, pre")) return null;
  const through = selection.anchorOffset;
  const match = /(^|[\s([{])@([^@\r\n]{0,96})$/.exec(node.data.slice(0, through));
  if (!match) return null;
  const from = match.index + match[1].length;
  const range = element.ownerDocument.createRange();
  range.setStart(node, from);
  range.setEnd(node, through);
  return { node, from, through, query: match[2].trim(), range };
}

function sameMention(left: Mention | null, right: Mention | null) {
  return left === right || Boolean(left && right && left.node === right.node && left.from === right.from &&
    left.through === right.through && left.query === right.query);
}

function referenceTitle(record: NoteReference) {
  return `${record.kind === "order" ? "Order" : "Position"} #${record.id}`;
}

function referenceElement(target: EventTarget | null) {
  const anchor = target instanceof Element ? target.closest<HTMLAnchorElement>("a[href]") : null;
  const href = anchor?.getAttribute("href");
  return href && isRecordReferenceHref(href) ? href : null;
}

type RichNoteEditorProps = {
  value: string;
  onChange: (markdown: string) => void;
  id?: string;
  label?: string;
  labelledBy?: string;
  placeholder?: string;
  disabled?: boolean;
  maxLength?: number;
  searchReferences?: (query: string, signal: AbortSignal) => Promise<NoteReference[]>;
  referenceTimeZone?: string;
  onOpenReference?: (href: string) => void;
};

export function RichNoteEditor({
  value, onChange, id, label = "Note", labelledBy, placeholder = "Write a note…", disabled, maxLength = 16_000,
  searchReferences, referenceTimeZone, onOpenReference,
}: RichNoteEditorProps) {
  const editor = useRef<HTMLDivElement>(null);
  const toolbar = useRef<HTMLDivElement>(null);
  const selectedRange = useRef<Range | null>(null);
  const currentMarkdown = useRef<string | null>(null);
  const composing = useRef(false);
  const referencePanel = useRef<HTMLDivElement>(null);
  const suppressedMention = useRef<Mention | null>(null);
  const searchReference = useRef(searchReferences);
  searchReference.current = searchReferences;
  const mentionEnabled = Boolean(searchReferences && !disabled);
  const listId = useId();
  const [mention, setMention] = useState<Mention | null>(null);
  const [referenceSearch, setReferenceSearch] = useState<ReferenceSearch | null>(null);
  const [activeReference, setActiveReference] = useState(0);
  const [activeFormats, setActiveFormats] = useState("");
  const [tabStop, setTabStop] = useState(0);
  const [atLimit, setAtLimit] = useState(false);
  const referenceQuery = mentionEnabled ? mention?.query : undefined;
  const completedSearch = referenceSearch?.query === referenceQuery ? referenceSearch : null;
  const records = completedSearch?.records ?? [];
  const formatDate = useMemo(() => new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium", timeStyle: "short", timeZone: referenceTimeZone,
  }), [referenceTimeZone]);

  function referenceDate(value?: string | null) {
    if (!value) return "—";
    const date = new Date(value);
    return Number.isFinite(date.getTime()) ? formatDate.format(date) : "—";
  }

  useLayoutEffect(() => {
    const element = editor.current;
    if (!element || currentMarkdown.current === value) return;
    element.innerHTML = markdownToHtml(value);
    currentMarkdown.current = value;
    selectedRange.current = null;
    suppressedMention.current = null;
    setMention(null);
    setActiveFormats("");
    setAtLimit(false);
  }, [value]);

  function trackMention() {
    const element = editor.current;
    if (!element || !mentionEnabled || composing.current || element !== element.ownerDocument.activeElement) {
      setMention(null);
      return;
    }
    const next = mentionAtCaret(element);
    if (!next) suppressedMention.current = null;
    const open = sameMention(next, suppressedMention.current) ? null : next;
    setMention((current) => sameMention(current, open) ? current : open);
  }

  function rememberSelection() {
    const element = editor.current;
    const selection = element?.ownerDocument.getSelection();
    if (!element || !selection?.rangeCount) return;
    const range = selection.getRangeAt(0);
    if (!element.contains(range.commonAncestorContainer)) return;
    selectedRange.current = range.cloneRange();
    setActiveFormats(formats.filter(({ command }) => element.ownerDocument.queryCommandState(command)).map(({ command }) => command).join(" "));
  }

  useLayoutEffect(() => {
    const doc = editor.current?.ownerDocument;
    const selectionChanged = () => {
      rememberSelection();
      trackMention();
    };
    doc?.addEventListener("selectionchange", selectionChanged);
    return () => doc?.removeEventListener("selectionchange", selectionChanged);
  }, [mentionEnabled]);

  useEffect(() => {
    const find = searchReference.current;
    if (referenceQuery === undefined || !find) return;
    const request = new AbortController();
    setReferenceSearch(null);
    setActiveReference(0);
    const timer = window.setTimeout(async () => {
      try {
        const found = await find(referenceQuery, request.signal);
        if (!request.signal.aborted) {
          setReferenceSearch({ query: referenceQuery, records: found.filter(({ href }) => isRecordReferenceHref(href)) });
        }
      } catch {
        if (!request.signal.aborted) setReferenceSearch({ query: referenceQuery, records: [], failed: true });
      }
    }, 140);
    return () => {
      window.clearTimeout(timer);
      request.abort();
    };
  }, [referenceQuery]);

  useLayoutEffect(() => {
    const panel = referencePanel.current;
    const viewport = panel?.ownerDocument.defaultView;
    if (!mention || !panel || !viewport) return;
    const align = () => {
      const caret = mention.range.cloneRange();
      caret.collapse(false);
      const caretBox = caret.getBoundingClientRect();
      const box = caretBox.height ? caretBox : mention.range.getBoundingClientRect();
      const left = caretBox.height ? box.left : box.right;
      const gutter = 12;
      const below = viewport.innerHeight - box.bottom - gutter;
      const above = box.top - gutter;
      const flip = below < 240 && above > below;
      panel.style.visibility = box.height && box.bottom > 0 && box.top < viewport.innerHeight ? "visible" : "hidden";
      panel.style.left = `${Math.max(gutter, Math.min(left, viewport.innerWidth - panel.offsetWidth - gutter))}px`;
      panel.style.maxHeight = `${Math.min(360, Math.max(0, flip ? above : below))}px`;
      panel.style.top = flip ? "auto" : `${box.bottom + 5}px`;
      panel.style.bottom = flip ? `${viewport.innerHeight - box.top + 5}px` : "auto";
    };
    align();
    viewport.addEventListener("scroll", align, true);
    viewport.addEventListener("resize", align);
    return () => {
      viewport.removeEventListener("scroll", align, true);
      viewport.removeEventListener("resize", align);
    };
  }, [mention]);

  function closeMention() {
    suppressedMention.current = mention;
    setMention(null);
  }

  function insertReference(record: NoteReference) {
    const element = editor.current;
    const selection = element?.ownerDocument.getSelection();
    if (!element || !selection || !mention || !isRecordReferenceHref(record.href) || !sameMention(mentionAtCaret(element), mention)) return;
    const link = element.ownerDocument.createElement("a");
    link.href = record.href;
    link.tabIndex = 0;
    link.textContent = `@${referenceTitle(record)}${record.symbol ? ` · ${record.symbol}` : ""}`;
    selection.removeAllRanges();
    selection.addRange(mention.range);
    closeMention();
    element.ownerDocument.execCommand("insertHTML", false, link.outerHTML + "&nbsp;");
    publish();
  }

  function focusEditor(useSavedRange: boolean) {
    const element = editor.current;
    if (!element) return;
    const selection = element.ownerDocument.getSelection();
    const saved = useSavedRange ? selectedRange.current : null;
    if (useSavedRange && element === element.ownerDocument.activeElement && selection?.rangeCount &&
        element.contains(selection.getRangeAt(0).commonAncestorContainer)) return;
    element.focus();
    if (!selection) return;
    const range = saved && element.contains(saved.commonAncestorContainer) ? saved : element.ownerDocument.createRange();
    if (range !== saved) {
      range.selectNodeContents(element);
      range.collapse(false);
    }
    selection.removeAllRanges();
    selection.addRange(range);
  }

  function publish() {
    const element = editor.current;
    if (!element || composing.current) return;
    const markdown = editorToMarkdown(element);
    const previous = currentMarkdown.current ?? "";
    if (markdown.length > maxLength && markdown.length > previous.length) {
      element.innerHTML = markdownToHtml(previous);
      focusEditor(false);
      setAtLimit(true);
    } else {
      setAtLimit(false);
      if (markdown !== previous) {
        currentMarkdown.current = markdown;
        onChange(markdown);
      }
    }
    rememberSelection();
    trackMention();
  }

  function format(command: FormatCommand) {
    const element = editor.current;
    if (!element || disabled) return;
    rememberSelection();
    focusEditor(true);
    // Native editing commands keep selection changes and formatting in the same undo history.
    element.ownerDocument.execCommand(command);
    publish();
  }

  function insertPlainText(text: string) {
    const element = editor.current;
    if (!element || disabled || !text) return;
    const selectedLength = element.ownerDocument.getSelection()?.toString().length ?? 0;
    const available = Math.max(0, maxLength - (currentMarkdown.current?.length ?? 0) + selectedLength);
    if (available) {
      element.ownerDocument.execCommand("insertText", false, text.slice(0, available));
      publish();
    }
    if (text.length > available) setAtLimit(true);
  }

  function navigateToolbar(event: KeyboardEvent<HTMLDivElement>) {
    const count = formats.length;
    const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
    const targets: Record<string, number | undefined> = {
      ArrowRight: (tabStop + (rtl ? -1 : 1) + count) % count,
      ArrowLeft: (tabStop + (rtl ? 1 : -1) + count) % count,
      Home: 0,
      End: count - 1,
    };
    const next = targets[event.key];
    if (next === undefined) return;
    event.preventDefault();
    toolbar.current?.querySelectorAll("button").item(next)?.focus();
  }

  function openReference(href: string, modified: boolean) {
    if (onOpenReference && !modified) onOpenReference(href);
    else window.open(href, "_blank", "noopener");
  }

  function editorKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (disabled || composing.current) return;
    const href = referenceElement(event.target);
    if (event.key === "Enter" && href) {
      event.preventDefault();
      openReference(href, event.ctrlKey || event.metaKey || event.shiftKey || event.altKey);
      return;
    }
    if (mention) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeMention();
        return;
      }
      const modified = event.ctrlKey || event.metaKey || event.shiftKey || event.altKey;
      if (!modified && records.length && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
        event.preventDefault();
        const next = (activeReference + (event.key === "ArrowDown" ? 1 : -1) + records.length) % records.length;
        setActiveReference(next);
        event.currentTarget.ownerDocument.getElementById(`${listId}-${next}`)?.scrollIntoView({ block: "nearest" });
        return;
      }
      if (event.key === "Enter" && !modified && records[activeReference]) {
        event.preventDefault();
        insertReference(records[activeReference]);
        return;
      }
    }
    if (event.altKey || event.shiftKey || !(event.ctrlKey || event.metaKey)) return;
    const shortcut = formats.find((item) => item.shortcut === event.key.toUpperCase());
    if (shortcut) {
      event.preventDefault();
      format(shortcut.command);
    }
  }

  return <div className="ha-rich-note">
    <div ref={toolbar} role="toolbar" aria-label="Note formatting" aria-orientation="horizontal"
      className="ha-rich-note-toolbar" onKeyDown={navigateToolbar}>
      {formats.map(({ command, label: formatLabel, shortcut, Icon }, index) => <Button
        key={command} variant="icon" className={index === 3 ? "ha-rich-note-list-start" : undefined}
        aria-label={formatLabel} title={formatLabel} aria-keyshortcuts={shortcut ? `Control+${shortcut} Meta+${shortcut}` : undefined}
        aria-pressed={activeFormats.split(" ").includes(command)} tabIndex={index === tabStop ? 0 : -1} disabled={disabled}
        onFocus={() => setTabStop(index)} onMouseDown={(event) => { if (!event.button) event.preventDefault(); }}
        onClick={() => format(command)}><Icon size={17} aria-hidden="true" /></Button>)}
    </div>
    <div id={id} ref={editor} role="textbox" aria-multiline="true" aria-readonly={disabled || undefined}
      aria-label={labelledBy ? undefined : label} aria-labelledby={labelledBy} aria-placeholder={placeholder}
      aria-autocomplete={mentionEnabled ? "list" : undefined} aria-controls={mention ? listId : undefined}
      aria-activedescendant={mention && records[activeReference] ? `${listId}-${activeReference}` : undefined}
      contentEditable={!disabled} tabIndex={disabled ? 0 : undefined} data-placeholder={placeholder} data-empty={!value || undefined}
      className="ha-rich-note-content"
      onInput={publish} onCompositionStart={() => { composing.current = true; setMention(null); }}
      onCompositionEnd={() => { composing.current = false; publish(); }}
      onBlur={() => setMention(null)} onKeyDown={editorKeyDown}
      onClick={(event) => {
        const href = referenceElement(event.target);
        if (!href || event.altKey || event.shiftKey) return;
        event.preventDefault();
        const modified = event.ctrlKey || event.metaKey;
        if (modified || event.currentTarget.ownerDocument.getSelection()?.isCollapsed) openReference(href, modified);
      }}
      onPaste={(event) => {
        event.preventDefault();
        insertPlainText(event.clipboardData.getData("text/plain"));
      }}
      onDrop={(event) => {
        event.preventDefault();
        const element = editor.current;
        if (!element || disabled) return;
        const range = element.ownerDocument.caretRangeFromPoint?.(event.clientX, event.clientY);
        if (!range || !element.contains(range.commonAncestorContainer)) return;
        element.focus();
        const selection = element.ownerDocument.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
        insertPlainText(event.dataTransfer.getData("text/plain"));
      }} />
    {mention && editor.current && createPortal(
      <div ref={referencePanel} className="ha-note-reference-popup">
        <p className="ha-note-reference-heading">Find a position or order</p>
        <ul id={listId} role="listbox" aria-label="Positions and orders" className="ha-note-reference-list">
          {records.map((record, index) => <li key={`${record.kind}:${record.id}`} id={`${listId}-${index}`}
            role="option" aria-selected={index === activeReference} className="ha-note-reference-option"
            onMouseDown={(event) => event.preventDefault()} onMouseEnter={() => setActiveReference(index)}
            onClick={() => insertReference(record)}>
            <span className="ha-note-reference-title"><strong>{referenceTitle(record)}</strong><span title={record.symbol ?? undefined}>{record.symbol || "—"}</span></span>
            <span className="ha-note-reference-details">
              <span>{record.kind === "order" ? "Placed" : "Opened"} {referenceDate(record.openedAt)}</span>
              <span>Closed {referenceDate(record.closedAt)}</span>
              <span>P&amp;L {record.closedAt && record.pnl ? record.pnl : "—"}</span>
            </span>
          </li>)}
        </ul>
        {!records.length && <p className="ha-note-reference-empty" role="status">
          {!completedSearch ? "Searching…" : completedSearch.failed ? "Could not load references. Edit the search to try again." : "No matching positions or orders."}
        </p>}
      </div>, editor.current.ownerDocument.body,
    )}
    {atLimit && <p className="ha-rich-note-limit" role="status">Notes can contain up to {maxLength.toLocaleString()} characters.</p>}
  </div>;
}
