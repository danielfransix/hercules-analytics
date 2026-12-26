const htmlEntities: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (character) => htmlEntities[character]);

const referenceScope = new Set(["from", "to", "tz"]);

export function isRecordReferenceHref(value: string): boolean {
  const match = value.match(/^\/accounts\/[A-Za-z0-9_-]+\/(?:positions|orders)\/\d+(?:\?([^#\\\s<>"']+))?$/);
  if (!match) return false;
  const scope = new Set<string>();
  for (const key of new URLSearchParams(match[1]).keys()) {
    if (!referenceScope.has(key) || scope.has(key)) return false;
    scope.add(key);
  }
  return true;
}

function safeHref(value: string) {
  return isRecordReferenceHref(value) || /^(?:https?:\/\/|mailto:)[^\s<>"']+$/i.test(value) ? value : null;
}

function inlineHtml(text: string, depth = 0): string {
  if (depth >= 12) return escapeHtml(text);
  const tokens = /\\(?<literal>[!-/:-@[-`{-~])|(?<!`)(?<ticks>`+)(?!`)(?<code>[^\n]*?)(?<!`)\k<ticks>(?!`)|<u>(?<underline>(?:(?!<u>).)+?)<\/u>|\[(?<label>(?:\\.|[^\[\]\\])+)\]\((?:<(?<angleHref>[^<>\n]+)>|(?<href>[^\s()<>]+))\)|\*\*\*(?<both>\S.*?)(?<!\s)\*\*\*(?!\*)|\*\*(?<bold>\S.*?)(?<!\s)\*\*(?!\*)|__(?<alsoBold>\S.*?)(?<!\s)__(?!_)|(?<!\*)\*(?!\*)(?<italic>\S.*?)(?<!\s)\*(?!\*)|(?<![\w_])_(?!_)(?<alsoItalic>\S.*?)(?<!\s)_(?![\w_])/g;
  const format = (value: string) => inlineHtml(value, depth + 1);
  let result = "";
  let offset = 0;
  for (const match of text.matchAll(tokens)) {
    const { literal, code, underline, label, href, angleHref, both, bold, alsoBold, italic, alsoItalic } = match.groups!;
    result += escapeHtml(text.slice(offset, match.index));
    if (literal) result += escapeHtml(literal);
    else if (code !== undefined) {
      const content = /^ .+ $/.test(code) && /\S/.test(code) ? code.slice(1, -1) : code;
      result += `<code>${escapeHtml(content)}</code>`;
    } else if (underline !== undefined) result += `<u>${format(underline)}</u>`;
    else if (label !== undefined) {
      const url = safeHref(angleHref ?? href ?? "");
      if (url) {
        const keyboard = isRecordReferenceHref(url) ? ' tabindex="0"' : "";
        result += `<a href="${escapeHtml(url)}"${keyboard}>${format(label)}</a>`;
      } else result += escapeHtml(match[0]);
    } else if (both !== undefined) result += `<strong><em>${format(both)}</em></strong>`;
    else if (bold !== undefined || alsoBold !== undefined) result += `<strong>${format(bold ?? alsoBold)}</strong>`;
    else result += `<em>${format(italic ?? alsoItalic)}</em>`;
    offset = match.index + match[0].length;
  }
  return result + escapeHtml(text.slice(offset));
}

function listItem(line: string) {
  const match = line.match(/^([ \t]*)([-+*]|\d{1,9}[.)])([ \t]+)(.*)$/);
  if (!match) return null;
  const indent = match[1].replace(/\t/g, "    ").length;
  return { indent, contentStart: indent + match[2].length + match[3].replace(/\t/g, "    ").length, number: /^\d/.test(match[2]) ? Number.parseInt(match[2], 10) : null, text: match[4] };
}

// Keep the editor's Markdown syntax deliberately limited to safe, editable formatting.
export function markdownToHtml(markdown: string): string {
  if (!markdown) return "";
  const lines = markdown.split(/\r\n?|\n/);
  let index = 0;

  function listHtml(first: NonNullable<ReturnType<typeof listItem>>): string {
    const tag = first.number === null ? "ul" : "ol";
    let html = first.number !== null && first.number !== 1 ? `<ol start="${first.number}">` : `<${tag}>`;
    for (let item = first; item; ) {
      html += `<li>${inlineHtml(item.text) || "<br>"}`;
      index++;
      let next = null;
      while (index < lines.length) {
        next = listItem(lines[index]);
        if (next) {
          if (next.indent <= first.indent) break;
          html += listHtml(next);
        } else {
          const continuation = lines[index].replace(/^[ \t]+/, (prefix) => prefix.replace(/\t/g, "    "));
          if (!continuation.trim() || continuation.length - continuation.trimStart().length < item.contentStart) break;
          html += "<br>" + inlineHtml(continuation.slice(item.contentStart));
          index++;
        }
      }
      html += "</li>";
      if (!next || next.indent !== first.indent || (next.number === null) !== (first.number === null)) break;
      item = next;
    }
    return html + `</${tag}>`;
  }

  let html = "";
  while (index < lines.length) {
    const line = lines[index];
    const fence = line.match(/^(\x60{3,}|~{3,})([^\x60~]*)$/);
    if (fence) {
      let end = index + 1;
      while (end < lines.length) {
        const candidate = lines[end].trimEnd();
        if (candidate.startsWith(fence[1]) && /^(`+|~+)$/.test(candidate)) break;
        end++;
      }
      if (end < lines.length) {
        html += `<pre data-info="${escapeHtml(fence[2].trim())}"><code>${escapeHtml(lines.slice(index + 1, end).join("\n"))}</code></pre>`;
        index = end + 1;
        continue;
      }
    }
    const heading = line.match(/^(#{1,6})[ \t]+(.*)$/);
    const item = listItem(line);
    if (item) {
      html += listHtml(item);
      continue;
    }
    const tag = heading ? `h${heading[1].length}` : "p";
    html += `<${tag}>${inlineHtml(heading?.[2] ?? line) || "<br>"}</${tag}>`;
    index++;
  }
  return html;
}

const blockTags = new Set(["div", "p", "ul", "ol", "pre", "h1", "h2", "h3", "h4", "h5", "h6"]);
const ignoredTags = new Set(["script", "style", "iframe", "object", "template"]);
const escapeMarkdown = (value: string) => value.replace(/[\\*_\x60\[\]<]/g, "\\$&");
const escapeBlock = (value: string) => value.replace(/^(\s*)(?=(?:#{1,6}|[-+*]|\d{1,9}[.)])\s)(\d+[.)]|.)/gm,
  (_, spacing: string, marker: string) => spacing + marker.replace(/[.#)+*-]/g, "\\$&"));

function wrapMarkdown(text: string, start: string, end = start): string {
  return text.replace(/^(\s*)(\S(?:[\s\S]*?\S)?)(\s*)$/, (_, before: string, inside: string, after: string) =>
    before + start + inside + end + after);
}

function backticks(text: string, minimum: number) {
  return "`".repeat(Math.max(minimum, ...Array.from(text.matchAll(/`+/g), ([run]) => run.length + 1)));
}

function inlineMarkdown(node: Node): string {
  if (node.nodeType === 3) return escapeMarkdown((node.textContent ?? "").replace(/\u00a0/g, " "));
  if (node.nodeType !== 1) return "";
  const element = node as HTMLElement;
  const tag = element.localName;
  if (ignoredTags.has(tag)) return "";
  if (tag === "br") return "\n";
  if (tag === "code") {
    const text = element.textContent ?? "";
    if (!text) return "";
    const ticks = backticks(text, 1);
    const padding = /^[` ]|[` ]$/.test(text) && /\S/.test(text) ? " " : "";
    return ticks + padding + text + padding + ticks;
  }
  let content = Array.from(element.childNodes, inlineMarkdown).join("");
  if (tag === "a") {
    const href = safeHref(element.getAttribute("href") ?? "");
    if (href && content.trim()) return `[${content}](${/[()]/.test(href) ? "<" + href + ">" : href})`;
  }
  if (tag === "u" || /\bunderline\b/.test(element.style.textDecoration)) content = wrapMarkdown(content, "<u>", "</u>");
  if (tag === "em" || tag === "i" || element.style.fontStyle === "italic") content = wrapMarkdown(content, "_");
  if (tag === "strong" || tag === "b" || /^(?:bold|[6-9]00)$/.test(element.style.fontWeight)) content = wrapMarkdown(content, "**");
  return content;
}

function inlineChildren(element: HTMLElement): string {
  if (element.childNodes.length === 1 && element.firstElementChild?.localName === "br") return "";
  return Array.from(element.childNodes, inlineMarkdown).join("");
}

function listMarkdown(element: HTMLElement, indent = ""): string {
  const ordered = element.localName === "ol";
  const start = ordered ? (element as HTMLOListElement).start : 1;
  return Array.from(element.children).filter((child) => child.localName === "li").map((child, index) => {
    const marker = ordered ? `${start + index}. ` : "- ";
    const itemIndent = indent + " ".repeat(marker.length);
    const item = [indent + marker];
    let nextIndent = "";
    let pending: Node[] = [];
    const flush = () => {
      const text = contentMarkdown(pending).replace(/^\n/, "");
      if (text) item.push(nextIndent + text.replace(/\n/g, "\n" + itemIndent));
      pending = [];
    };
    for (const node of Array.from(child.childNodes)) {
      if (node.nodeName === "UL" || node.nodeName === "OL") {
        flush();
        item.push("\n" + listMarkdown(node as HTMLElement, itemIndent));
        nextIndent = "\n" + itemIndent;
      } else pending.push(node);
    }
    flush();
    return item.join("");
  }).join("\n");
}

function contentMarkdown(nodes: Node[]): string {
  const lines: string[] = [];
  let inline = "";
  for (const node of nodes) {
    if (node.nodeType !== 1 || !blockTags.has((node as HTMLElement).localName)) {
      inline += inlineMarkdown(node);
      continue;
    }
    if (inline) lines.push(escapeBlock(inline));
    inline = "";
    const element = node as HTMLElement;
    const tag = element.localName;
    if (tag === "ol" || tag === "ul") lines.push(listMarkdown(element));
    else if (tag === "pre") {
      const text = element.textContent ?? "";
      const fence = backticks(text, 3);
      const info = (element.dataset.info ?? "").replace(/[`\r\n]/g, "");
      lines.push(`${fence}${info}\n${text}\n${fence}`);
    } else if (tag === "p" || tag === "div") lines.push(element.childNodes.length === 1 && element.firstElementChild?.localName === "br" ? "" : contentMarkdown(Array.from(element.childNodes)));
    else lines.push(`${"#".repeat(Number(tag[1]))} ${inlineChildren(element)}`);
  }
  if (inline) lines.push(escapeBlock(inline));
  return lines.join("\n");
}

export function editorToMarkdown(editor: HTMLElement): string {
  return editor.childNodes.length === 1 && editor.firstElementChild?.localName === "br" ? "" : contentMarkdown(Array.from(editor.childNodes));
}
