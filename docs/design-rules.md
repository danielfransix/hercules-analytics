# Hercules Analytics design rules

## Dark neutral colors

Use 8% white for decorative dividers, including the line beneath the workspace tabs. Use the shared 5% white tint for insets, neutral control fills and outlines, table headers, and hovered table rows. Apply the table tint once to avoid stacking it. Light mode uses 3% black for neutral fills. The workspace tab strip follows the panel background. Dark active tabs and selected segments use a 22% white outline and a 5% white fill.

Keep text legible and use the established accent colors for keyboard focus, meaningful selections, and outcomes. Use a stronger boundary where an outline is the only cue that an element is interactive.

Keep equal space above and below workspace tabs. Put the display theme control in Settings under Preferences.

## Journal notes

Save ordinary edits automatically. Show **Saving** during the request and **Changes saved** when it finishes. Leave the save timestamp out of the editor.

## Vertical spacing

Use the shared spacing properties from [styles.css](../frontend/src/styles.css). Apply the gap to the group so it stays consistent when its contents wrap or change.

| Gap | Property | Use |
| --- | --- | --- |
| 8px | `--space-tight` | Field label to control, or a value to its caption |
| 12px | `--space-title-caption` | Heading to its caption |
| 16px | `--space-sub-heading` | Subheading to its content |
| 24px | `--space-item` | Items inside a section |
| 24px | `--space-heading-content` | Section heading to its content |
| 48px | `--space-section` | Between major sections |
| 24px | `--space-page-title` | Above and below the page title block |
| 64px | `--space-page-end` | After the last page section |

When a divider separates major sections, use `--space-section-half` on each side. Count that padding toward the total gap. Keep dividers between items and omit the trailing divider, including in a one-item list.

## Sections

Start collapsible sections closed. Remember the user's choices by page type so records with the same layout open the same sections. Show secondary header text only while the section is expanded.

Keep a horizontal divider between neighboring collapsible sections in both states. Use the section stack on detail pages to place one divider in each gap.

## Tables

Use the shared gray header fill across all header cells. Keep dividers between body rows. When a table overflows horizontally, put synced scrollbars just above the header and just below the last row. Table header and body text are both 12px. In the Lunagraph designs a table is columns side by side, each a stack of cells, never a row of cells.

Text buttons inside tables use the standard foreground color and turn blue on hover. Standalone text buttons use blue at rest. This keeps rows easy to scan while showing which values can be opened.

Put Settings actions that add a row below the table, aligned to its left edge.

## Action rows

Vertically center bordered and filled buttons with the neighboring controls, labels and status text on their row. When fields have labels above them, align the button with the field controls. Let the row wrap on narrow screens.
