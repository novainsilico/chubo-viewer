# Viewer design contract

## Purpose

Make existing Markdown comfortable to read and safe to edit. Reading is the default task. Edit is the primary action in reading mode; Save becomes primary during editing.

## Reference and assumptions

Docusaurus is the reading reference, and Milkdown the editing reference. Use the documentation-site hierarchy of navigation, document, and outline, with one Milkdown surface in both modes. No existing product design system or inspected reference screenshots are available. Verify these assumptions in the running application rather than claiming a visual match to either product.

## Structure

- Wide screens: folder navigation, a central document capped at a readable measure, and an outline with rendering controls above it.
- Narrow screens: collapse supporting panels behind named disclosures. Keep the document and editing actions reachable at 320 CSS pixels and with enlarged text.
- Reading controls start folded. Persist appearance preferences in the browser, not in the document folder.
- Use quiet neutral surfaces, one restrained accent, semantic color tokens, modest corner radii, and borders where they clarify structure. Avoid promotional cards, gradients, decorative animations, and external font requests.
- Use a system font stack, unitless line heights, logical spacing properties, and a small spacing scale. Allow long paths, headings, tables, and code to wrap or scroll within their own region.

## Interaction and language

Use native buttons, links, disclosures, form labels, and modal dialogs before custom widgets. Provide visible keyboard focus, a skip link, stable live status, and focus restoration. Actions use sentence case and name their outcome.

Represent loading, empty folders, no search results, blocked content, malformed components, save failures, and conflicts explicitly. Errors explain what remains safe and what action to take. Keep drafts until saving or confirmed discarding; never use appearance alone to imply that data reached disk.

## Verification

Before release, inspect the running read/edit/conflict flow, both themes, and widths of 320, 768, 1024, and 1440 pixels. Run automated accessibility checks and measure actual rendered contrast pairs. Record unverified behavior, including screen-reader checks that could not be performed, rather than treating source inspection as runtime proof.
