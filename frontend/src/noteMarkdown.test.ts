import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import { editorToMarkdown, isRecordReferenceHref, markdownToHtml } from "./noteMarkdown.ts";

function editorWith(html: string) {
  return JSDOM.fragment(`<div>${html}</div>`).firstElementChild as HTMLElement;
}

test("round-trips formatting, lists and legacy line breaks", () => {
  const markdown = "# Weekly review\n**Bold and _italic_**\n<u>Underline</u>\n\n- One\n  3. Nested\n- Two\n\n5. Another list\n6. Last\n\n[Link](https://example.test/path)\n```text\n<p>code</p>\n```";
  const html = markdownToHtml(markdown);
  assert.match(html, /<h1>Weekly review<\/h1>/);
  assert.match(html, /<strong>Bold and <em>italic<\/em><\/strong>/);
  assert.match(html, /<u>Underline<\/u>/);
  assert.match(html, /<ul><li>One<ol start="3"><li>Nested<\/li><\/ol><\/li><li>Two<\/li><\/ul>/);
  assert.match(html, /<ol start="5"><li>Another list<\/li><li>Last<\/li><\/ol>/);
  assert.match(html, /<pre data-info="text"><code>&lt;p&gt;code&lt;\/p&gt;<\/code><\/pre>/);
  assert.equal(editorToMarkdown(editorWith(html)), markdown);
});

test("turns browser editing markup into Markdown and preserves literal syntax", () => {
  const markdown = editorToMarkdown(editorWith(
    '<div>First line <b>bold </b> and <span style="text-decoration: underline">underlined</span></div>' +
    "<div><br></div><div># plain pasted heading</div><div>2025. plain text</div>" +
    "<ul><li><i>Item</i></li><li><div>Two</div><div>continued</div></li></ul>",
  ));
  assert.equal(markdown, "First line **bold**  and <u>underlined</u>\n\n\\# plain pasted heading\n2025\\. plain text\n- _Item_\n- Two\n  continued");
  const html = markdownToHtml(markdown);
  assert.match(html, /<li>Two<br>continued<\/li>/);
  assert.match(html, /<p># plain pasted heading<\/p><p>2025\. plain text<\/p>/);
  assert.equal(editorToMarkdown(editorWith("<div><br></div>")), "");
});

test("treats arbitrary HTML and unsafe link targets as text", () => {
  const unsafe = '[x](javascript:alert(1))\n<img src=x onerror=alert(1)>\n<u onclick="alert(1)">x</u>\n<u><img src=x onerror=alert(1)></u>';
  const editor = editorWith(markdownToHtml(unsafe));
  assert.equal(editor.querySelector("img,script,a,[onclick],[onerror]"), null);
  assert.equal(editor.querySelector("u")?.textContent, "<img src=x onerror=alert(1)>");
  assert.equal(editorToMarkdown(editorWith('<a href="javascript:alert(1)">link</a>')), "link");
  assert.equal(markdownToHtml("\\<u>literal\\</u>"), "<p>&lt;u&gt;literal&lt;/u&gt;</p>");
});

test("keeps code ticks and normalizes alternate emphasis markers", () => {
  assert.equal(markdownToHtml("**bold *italic***"), "<p><strong>bold <em>italic</em></strong></p>");
  assert.equal(editorToMarkdown(editorWith(markdownToHtml("Inline `` `a` `` and foo_bar_baz"))), "Inline `` `a` `` and foo\\_bar\\_baz");
});

test("keeps a list the browser inserted inside a paragraph", () => {
  const editor = editorWith("<p></p>");
  const list = editor.ownerDocument.createElement("ol");
  list.innerHTML = "<li><b>Review entry</b></li>";
  editor.firstElementChild!.append(list);
  assert.equal(editorToMarkdown(editor), "1. **Review entry**");
});

test("keeps relative position and order reference links in saved notes", () => {
  const position = "/accounts/abc_123/positions/123456789012345";
  const order = "/accounts/abc_123/orders/42?from=2024-11-01&to=2024-11-30&tz=Africa%2FLagos";
  const markdown = `Review [Position #123456789012345](${position}) and [Order #42](${order}).`;
  const editor = editorWith(markdownToHtml(markdown));
  assert.deepEqual(Array.from(editor.querySelectorAll("a"), (link) => link.getAttribute("href")), [position, order]);
  assert.equal(editor.querySelectorAll('a[tabindex="0"]').length, 2);
  assert.equal(editorToMarkdown(editor), markdown);
});

test("accepts only exact local record links with ordinary date scope", () => {
  for (const href of [
    "//example.test/accounts/abc/positions/123",
    "/\\example.test/accounts/abc/positions/123",
    "/accounts/%2E%2E/positions/123",
    "/accounts/abc%2F..%2F/positions/123",
    "/accounts/abc/positions/%2F..%2F123",
    "/accounts/abc/positions/123/../overview",
    "/accounts/abc/orders/123#fragment",
    "/accounts/abc/deals/123",
    "/accounts/abc/positions/123?redirect=https://example.test/",
    "/accounts/abc/positions/123?from=2024-11-01&from=2024-11-02",
  ]) {
    assert.equal(isRecordReferenceHref(href), false, href);
    assert.equal(editorWith(markdownToHtml(`[Unsafe](<${href}>)`)).querySelector("a"), null, href);
  }
  assert.equal(isRecordReferenceHref("/accounts/abc/orders/123"), true);
  assert.equal(isRecordReferenceHref("/accounts/abc/orders/123?tz=Africa%2FLagos"), true);
});
