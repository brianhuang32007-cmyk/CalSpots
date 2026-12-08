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
Two appearances: **Light** and **Berkeley** (Settings › Appearance). Berkeley replaced the old neutral dark mode. It is not a dark mode: a Berkeley Blue frame (sidebar, phone top bar and menu, landing and sign-in headers) around a light gray page, with California Gold for the one primary action. Text, inputs, lists and the map stay on neutrals so they are easy to read.

| Token | Light | Berkeley | Use |
|---|---|---|---|
| bg | #FFFFFF | #F3F4F6 | page background (cool light gray, so white inputs and panels separate from it) |
| bg-subtle | #FAFAFA | #E7E9ED | tracks, hovers, quiet sections |
| surface | #FFFFFF | #FFFFFF | cards, inputs, popovers, the sliding highlight |
| border | #EAEAEA | #D5D9E0 | 1px dividers |
| control-border | = border | #A3A9B4 | edge of secondary buttons, pills, icon buttons, segmented controls |
| input-border | = border | #7D8491 | edge of inputs (3.8:1 on white) |
| toggle-off | = border | #7D8491 | switch track when off |
| text | #111111 | #14171C | primary text (16.3:1 on the page) |
| text-secondary | #6B6B6B | #3F4652 | secondary text (8.6:1 on the page, 9.5:1 on white) |
| accent | #FF5A4E | #FDB515 | non-text marks only: unread dots, stars |
| accent-strong | #D63E33 | #FDB515 | primary button fill |
| on-accent | #FFFFFF | #002676 | text on the primary button (Berkeley Blue on gold, 7.7:1) |
| accent-hover | #BF3329 | #F2A900 | primary button hover (#FFC844 on the frame) |
| accent-text | = accent-strong | #1F4AA8 | links, link buttons, accent icons (8.1:1 on white; gold is never text on the light page) |
| accent-line | = accent-strong | #B07508 | selected pill border (dark gold, 3.5:1) |
| accent-tint | #FFEFED | #FFF3D3 | selected pill fill |
| focus-ring | #1F4AA8 at 40% | #1F4AA8 at 45% (gold on the frame) | focus ring |
| focus-border | #1F4AA8 | #1F4AA8 (gold on the frame) | edge of a focused input, select, textarea or editor (never coral: it would read as an error) |
| success / warning | #1F7A4C / #A8690F | same | use rarely |
| danger | #B42318 | #B42318 | destructive actions and errors only |
| blue (Berkeley Blue) | #002676 | #002676 | logo tile, the landing call-to-action band, the frame |
| blue-text | #002676 | #002676 | blue used as text: eyebrow labels, step numbers |
| gold (California Gold) | #FDB515 | #FDB515 | the "C" in the logo, buttons on blue. Never text on white |
| control | #002676 | #002676 | switches and checkboxes when on (gold thumb in Berkeley) |
| pin / pin-icon | #002676 / white | #002676 / #FDB515 | map pins and legend icons; selected pin is gold with a navy icon |
| toast | #111111 | #002676 | toast background |

**The frame (Berkeley only).** Tokens are redefined inside `.sidebar`, `.topbar`, `.landing__header` and `.auth__header` so the components there adapt: background #002676, text #FFFFFF (13.7:1), secondary text #DBE3F3 (10.6:1), hover fill #163F8F, lines #7F9BD4 (4.9:1), links gold. The selected nav item (and the account row on settings pages, and the open bell) is a solid white tab with Berkeley Blue text (13.7:1) and a thin gold bar on its left edge, so where you are is obvious. The logo reverses on the frame: navy C on a gold tile. The notification panel opened from the frame goes back to page colors.

Roles in Light: Berkeley Blue is the brand, coral is the action, gold is a small highlight; coral covers no more than about 10% of a screen and #FF5A4E is never text on white (3.1:1). In Berkeley: blue is the frame, gold is the action (primary buttons, the selected pin, switch thumbs, selected pills), and everything you read or type on stays neutral. The map uses the normal OpenStreetMap colors, only slightly calmed (`.spot-map--berkeley`: saturate 0.8, contrast 0.96), never recolored blue. High contrast in Berkeley darkens secondary text, edges and links and makes the focus ring solid navy (`settings.css`).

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
- Settings that point at features not built yet (feed, accessibility data, structured hours) say so in their description instead of pretending to work.

### Spot categories
Thirteen kinds of spot from the shared list (`shared/taxonomy.js`, used by client and server), each with one Lucide icon (shared by map pins and the landing legend, `client/src/lib/categoryIcons.jsx`): Library (book-open), Cafe (coffee), Boba shop (cup-soda), Lounge (armchair), Cafeteria (utensils), Office space (laptop), Study room (door-open), Residence hall (bed-double), Lab (flask-conical), Classroom (presentation), Courtyard (fence), Outdoor (tree-deciduous), Other (map-pin; the student says what kind of place). Features: Wi-Fi, Outlets, Food allowed, Silent, Talking allowed, Individual desks, Couches, Natural light, Scenic view, Cal ID required (Silent and Talking allowed never together). Open now, Closes soon, Open late and Open 24 hours are computed from structured hours and shown as tags, never tagged by hand; a spot without hours says "Hours not listed".

### Icons
Lucide, 1.5–2px stroke, 14–18px. Used in nav, map controls and a few actions, never next to every label.

### Motion
150–200ms ease-out. One celebration moment allowed (posting a spot), with no emoji.
- Page changes cross-fade with a 6px rise (View Transitions, about 240ms total; set up in `App.jsx`, styles at the end of `app.css`). The sidebar, top bar, settings header and settings list are their own transition layers, so they never fade; only the content does.
- Don't flash loading states on revisits: GET answers are kept in memory (`cached()` in `lib/api.js`) and shown at once while a fresh copy loads. Tabs keep the current list dimmed until the next one arrives.
- One redirect per navigation: auth redirects live in `ProtectedRoute` / `PublicOnlyRoute`, not in page handlers too (two navigations cancel each other's transition).
- Page change timing: old page lifts out (100ms, 4px up), new page settles in from 10px below with a 3px blur clearing (260ms, `--ease-snap`, 70ms delay).
- Selected states slide: the sidebar, settings list and every segmented control use one highlight that slides to the chosen item (`lib/useSlidingIndicator.js` + `.slide-ind` in `app.css`), 260ms `--ease-snap`. Use it for any new nav or segmented control instead of per-item backgrounds.
- Press feedback: buttons, pills, icon buttons and segments squeeze to 0.96–0.97 on press. Switches settle with a slight overshoot. Dialogs rise in (220ms); on phones the sheet slides up.
- Leaflet maps are isolated (`.leaflet-container { isolation: isolate }`) so their z-indexes never cover menus or dialogs.
- Reduced motion (system or Settings › Accessibility) turns page transitions off entirely.

### Featured spots and photo carousel
- Built-in spots are called **Featured** everywhere users see them (pill, tooltip "Featured spot: added and checked by the CalSpots team.", map source control "All / Featured / Community", Filters, chips, Settings). The API keeps `source: 'official'` and `isOfficial`; only labels changed.
- `PhotoCarousel` (`client/src/components/spots/PhotoCarousel.jsx`, styles `photo-carousel.css`) shows every spot photo: Spot details and the map preview card. The frame has a fixed shape from CSS (3:2 desktop, 4:3 phones, 2:1 in the map card), images use `object-fit: cover`, and the credit line has a reserved height, so switching photos never moves the page. Arrows (44 px) fade in over the outer thirds on hover, show on keyboard focus and always on touch screens, and hide at the ends. Slide is 250 ms ease (instant under reduced motion), swipe drags the track, ArrowLeft / ArrowRight work when focused, counter reads "2 / 5".
- Buttons whose label sits beside an icon (Directions, Save, Share) must wrap to a new row rather than squeeze: `white-space: nowrap`, `flex: 1 1 auto`, no fixed-width columns.

### Logo and Berkeley imagery
- Logo: a gold "C" (for Cal) on a rounded Berkeley Blue tile, next to "CalSpots" in Cal Sans. Component: `client/src/components/Logo.jsx`; favicon matches.
- Never use UC Berkeley's official logos, seal or wordmarks. They are trademarks the university licenses only to registered campus groups, and using them would make an unaffiliated site look official. Use the Berkeley colors and our own line drawing of the Campanile (`Campanile.jsx`) instead, and keep the "Not affiliated with UC Berkeley" line in footers.
- Photos: only freely licensed images (Wikimedia Commons, CC0 / CC BY), credited under each photo with author, license and source link. Stored in `client/public/images/spots/`.

### Decisions and judgment calls
- No emoji in the UI, even though the Monzo-style brief allowed them sparingly. The no-emoji rule above wins; delight comes from copy and one small animation.
- The map in mockups is an illustration. In code it is Leaflet with a muted, light basemap so the coral pins stand out.
