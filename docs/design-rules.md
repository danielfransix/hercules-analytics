# Hercules Analytics design rules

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
| 48px | `--space-page-top` | Top bar to the page title block |
| 64px | `--space-page` | Page title block to the first section |

When a divider separates major sections, use `--space-section-half` on each side. Count that padding toward the total gap. Keep dividers between items and omit the trailing divider, including in a one-item list.

## Sections

Start collapsible sections closed. Remember the user's choices by page type so records with the same layout open the same sections. Show secondary header text only while the section is expanded.

Keep a horizontal divider between neighboring collapsible sections in both states. Use the section stack on detail pages to place one divider in each gap.

## Tables

Use the shared gray header fill across all header cells. Keep dividers between body rows.

Text buttons inside tables use the standard foreground color and turn blue on hover. Standalone text buttons use blue at rest. This keeps rows easy to scan while showing which values can be opened.

Put Settings actions that add a row below the table, aligned to its left edge.

## Action rows

Vertically center bordered and filled buttons with the neighboring controls, labels and status text on their row. When fields have labels above them, align the button with the field controls. Let the row wrap on narrow screens.
