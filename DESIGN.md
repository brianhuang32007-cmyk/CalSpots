# CalSpots design guide

CalSpots should look like a real product team designed it, not like it was generated in one shot. Every screen follows these rules.

## Make it look hand-designed

- **No emojis** anywhere in the UI: headings, buttons, empty states, toasts or copy.
- **One icon set**, used only where an icon actually helps. Don't put an icon next to every label or list item.
- **No decoration tells:** no purple, indigo or blue gradients, gradient text, glowing blobs, glassmorphism (frosted blur panels), sparkle icons, "New" badges or "AI-powered" styling.
- **Cards only where grouping matters.** Plain rows, dividers and whitespace are often better than wrapping everything in the same rounded, shadowed box.
- **No template layouts:** no three feature cards in a row, no four identical stat tiles with sparklines, no centered hero with "Supercharge your workflow" copy.
- **Left-align** most text and content. Don't center everything.
- **Vary the rhythm.** Sections don't all get the same padding, heading size and layout. Important things get more space.
- **Type:** at most 2 fonts and about 3 weights.
- **Corner radius:** 2 to 3 values, used consistently.
- **Copy:** plain and specific, the way a person writes. No hype words (seamless, effortless, supercharge, unlock, elevate).
- **Sample data:** realistic and varied, with names of different lengths and uneven numbers (4.7 from 83 ratings, 0.4 mi), not round placeholders.

## Layout and edge cases

- **Overlap:** sticky headers, footers and floating buttons never cover content, inputs or other buttons. Pad pages so the last item clears any sticky bar.
- **Layering:** base content < sticky header < dropdowns and popovers < modals < toasts.
- **Clipping:** dropdowns, tooltips and popovers are never cut off by a parent with `overflow: hidden`, and they flip or shift to stay on screen near edges. Focus rings are fully visible.
- **Long content:** long names, emails, titles and big numbers truncate with an ellipsis or wrap cleanly. They never spill out of their container or push the layout apart.
- **Responsive:** check every screen at 320, 375, 768, 1024 and 1440 px wide, with no horizontal overflow or overlap at any size.
- **Mobile:** tap targets are at least 44 px. The on-screen keyboard never hides the input being typed into or the submit button.
- **Modals:** content scrolls inside the modal, background scroll is locked, and the close button stays visible.
- **States:** every list and data view has designed empty, loading and error states, not just the version with data.
- **Media:** images and avatars keep their aspect ratio.

## Self-review before calling a screen done

1. Is anything overlapping, clipped or overflowing at any screen width?
2. Does anything look like a generic AI template? If so, redesign it.
3. Are any emojis, gradients or repeated card patterns left? Remove them.
4. Are spacing, radius and type consistent across all screens?

Write down the issues found and how they were fixed.

## Visual system

Direction: Cal.com's structure and restraint, plus Monzo's warmth and one bold coral accent. Mockups: Figma file "CalSpots mockups" (screenshots in `design/mockups/`). Stylesheet with every token and component below: `client/src/styles/calspots.css`.

### Color
| Token | Light | Dark | Use |
|---|---|---|---|
| bg | #FFFFFF | #0F0F0F | page background |
| bg-subtle | #FAFAFA | #141414 | sidebar, subtle sections, tracks |
| surface | #FFFFFF | #1A1A1A | cards, inputs, popovers |
| border | #EAEAEA | #2A2A2A | 1px borders and dividers |
| text | #111111 | #F2F2F2 | primary text |
| text-secondary | #6B6B6B | #9A9A9A | secondary text (5.3:1 / 6.2:1) |
| accent | #FF5A4E | #FF5A4E | non-text marks only: pins, stars, logo, focus ring |
| accent-strong | #D63E33 | #FF5A4E | primary buttons, coral text and links (4.6:1 on white) |
| on-accent | #FFFFFF | #111111 | text on accent-strong |
| accent-hover | #BF3329 | #FF7A70 | primary button hover |
| accent-tint | #FFEFED | #2A1715 | backgrounds behind accent elements |
| success / warning | #1F7A4C / #A8690F | #4CC38A / #E0A645 | use rarely (success darkened to pass 4.5:1) |
| danger | #B42318 (text #B42318) | #B42318 fill, #FDA29B text | destructive actions only: delete, clear history, sign out everywhere. Never coral for these |
| blue (Berkeley Blue) | #002676 | #0B2F7A | brand color: logo tile, the landing call-to-action band |
| blue-text | #002676 | #9DB8EA | blue used as text: eyebrow labels, step numbers, campanile marks |
| blue-mid (Founders Rock) | #3B7EA1 | #6AA6C8 | accents only, never body text |
| blue-tint | #E9EEF7 | #121A2B | light blue backgrounds |
| gold (California Gold) | #FDB515 | #FDB515 | small highlights: the "C" in the logo, the button on the blue band. Never text on white |

Roles: Berkeley Blue is the brand (who we are), coral is the action (what to click), gold is a small highlight. Coral covers no more than about 10% of any screen. #FF5A4E is only 3.1:1 on white, so it is never used for text in light mode.

### Type
- Headings: Cal Sans (one weight; it is a bold display face), tight tracking. Display 40 / 28 / 20.
- Body: Inter Regular 16 / 14, line height 1.5. Inter Medium for names and labels; Inter Semi Bold only on buttons.
- Numbers: Cal Sans 56 / 32 for key numbers (ratings, counts), tabular figures in code (`font-variant-numeric: tabular-nums`).

### Shape and space
- Radius: 8 (inputs, nav items, small controls), 14 (cards, panels, popovers, toasts), pill (buttons, tags, segmented control, pins).
- Spacing on an 8px scale (4 allowed inside tight controls).
- Shadow: one soft shadow (0 4 16 / 6% + 0 1 2 / 4%) for floating things only (map pins, popovers, toasts, selected segment).
- Max content width about 1100px; left sidebar (232px) on desktop, top bar on mobile.

### Components
Button (primary coral pill, secondary white with border; default, hover, focus ring, disabled at 40%), filter pill (selected = tint fill, coral border, check icon, text stays near-black), input (default, focus, error), segmented control, spot row (plain row with divider, name truncates), map pin (round Berkeley Blue marker with an icon for the kind of spot: book, cup, tree or armchair; selected = coral; no ratings shown), avatar (initials on tint), toast (near-black), empty state (left-aligned title, one line, one action).

### Settings patterns
- One `Avatar` component everywhere (`client/src/components/Avatar.jsx`), sizes 24, 32, 40, 96: photo, or initials on one of 8 preset colors.
- Setting rows: label (and short description) left, control right; stacked rows for wide controls. Groups get a small uppercase subheading.
- Toggles, segmented controls, chips and selects save immediately with a short toast. Text fields and passwords have an explicit Save, and leaving with unsaved edits asks first.
- Destructive actions confirm in a dialog and use the red `btn--danger` / `btn--danger-outline`, never coral.
- Appearance and accessibility settings apply app-wide through attributes on `<html>`: `data-text-size`, `data-compact`, `data-high-contrast`, `data-underline-links`, `data-reduce-motion` (styles in `settings.css`). Font sizes use `calc(Npx * var(--text-scale))`.
- Settings that point at features not built yet (check-ins, feed, crowd alerts, accessibility data, structured hours) say so in their description instead of pretending to work.

### Spot categories
Seven kinds of spot, each with one Lucide icon (shared by map pins and the landing legend, `client/src/lib/categoryIcons.jsx`): Library (book-open), Café (coffee), Tea & boba (cup-soda), Study lounge (armchair), Outdoor (tree-deciduous), Student center (building-complex), Coworking (laptop).

### Icons
Lucide, 1.5–2px stroke, 14–18px. Used in nav, map controls and a few actions, never next to every label.

### Motion
150–200ms ease-out. One celebration moment allowed (posting a spot), with no emoji.

### Logo and Berkeley imagery
- Logo: a gold "C" (for Cal) on a rounded Berkeley Blue tile, next to "CalSpots" in Cal Sans. Component: `client/src/components/Logo.jsx`; favicon matches.
- Never use UC Berkeley's official logos, seal or wordmarks. They are trademarks the university licenses only to registered campus groups, and using them would make an unaffiliated site look official. Use the Berkeley colors and our own line drawing of the Campanile (`Campanile.jsx`) instead, and keep the "Not affiliated with UC Berkeley" line in footers.
- Photos: only freely licensed images (Wikimedia Commons, CC0 / CC BY), credited under each photo with author, license and source link. Stored in `client/public/images/spots/`.

### Decisions and judgment calls
- No emoji in the UI, even though the Monzo-style brief allowed them sparingly. The no-emoji rule above wins; delight comes from copy and one small animation.
- The map in mockups is an illustration. In code it is Leaflet with a muted, light basemap so the coral pins stand out.
