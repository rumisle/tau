# The desktop client's design system

What the Mac client is made of: lengths, corners, lines, states. The values are in `desktop/src/look.ts`; this says how to
choose among them. `node desktop/check-look.ts` finds what stands outside it.

The window itself (glass, panes, tabs, sidebar, header) has numbers of its own, and a chat's text follows iOS's typography
(docs/typography.md). Everything else takes a value below. When none fits, the thing is probably one that exists already
under another name; look for that before adding a value.

## Room: `SPACE`

The nearer two things are, the more they are one. So a distance says what they are to each other, and is picked by that.

| | pt | between |
|---|---|---|
| `line` | 2 | two lines of one thing: a name and what it is |
| `group` | 4 | small things of one group: keys, icon buttons |
| `near` | 6 | a small icon and its words, a chip's parts |
| `part` | 8 | an icon and its words in a row; buttons side by side; a popup's row and its own sides |
| `row` | 10 | a settings card's rows and its sides; what is in a card |
| `text` | 14 | words and the edge of the ground they stand on: bubble, composer, well, file, page field |
| `page` | 20 | a page and its sides |
| `section` | 30 | two sections of a page |

An icon at the start stands two points further out than words would (`text - 2`): its drawing has that much air of its
own, and the two then look the same distance from the edge.

In a chat every length goes through `z()` or is one of `CHAT`'s, which grow with Zoom In. A bare number there is a bug.

## Corners: `RADIUS`

- **Pressed or typed in, on one line: a capsule**, half its height. Icon buttons are round. There is no number to choose,
  and nothing to press has the corners of a card. (A popup's own field is one of its rows, and has a row's; what is
  pressed on a box or a card's row has theirs.)
- **What holds other things** has one of these:

| | pt | |
|---|---|---|
| `popup` | 14 | menus, palettes, the cards over the composer |
| `card` | 12 | wells, code, files, a failure, a subagent, settings cards |
| `pane` | 10 | a pane |
| `row` | 9 | a row's ground: the popup's less its padding of 5, and the same everywhere |
| `box` | 6 | a box to type in among a card's rows, a key, a quote |
| `mark` | 4 | code and quoted words in a line, a key's name |

- **Within another's corner**, the outer radius less the gap (`within`), so both have one centre. The composer (20) has
  its round buttons (28) 6 from its edges; the find bar (34) and a page's field (40) their buttons 5.
- The composer's is 20 and a bubble's 18, a capsule while it is one line.

## Lines: `EDGE`, `RULE`, or none

- **`EDGE`**: half a point (one pixel), shade 12 %, *round* what stands on the ground: a popup, a field, a key, a card
  that can be pressed.
- **`RULE`**: one point, shade 8 %, *between* things: rows, a menu's groups, a table's lines, a run's thread. Twice the
  width and two thirds of the strength, so that the two look alike.
- **None** round what is sunk into the ground: a well, code, a bubble, a settings card. Its ground already says where it
  ends; a line would say it twice.

An edge is always a border. NSH 0.11 on macOS does not draw it as a shadow without blur (`0 0 0 0.5px`), and draws no
shadow at all round a ground that is quite solid (both seen in pictures of a window that is not shown), so `RAISED`
lets one hundredth through.

What stands up is `RAISED.low` on the page (a field, a key) and `RAISED.high` over it (what is dragged, a tooltip, the
way down, Quote); a popup has the menus' own glass.

## States

A thing to press takes three grounds from one of four sets, as `hoverStyle` and `activeStyle`:

| | rest | hover | held | for |
|---|---|---|---|---|
| `QUIET` | none | 5 % | 9 % | rows, icons, words beside other things |
| `BUTTON` | 7 % | 11 % | 15 % | a button on its own; a card that is one |
| `PRIMARY` | the accent | darker | | the one thing to do |
| `DANGER` | red 13 % | 20 % | 26 % | what takes something away |

- **Held** answers at the press, not when what it does is done. Everything pressed on a ground has it; a tab, a switch
  and a choice of a few answer by moving at once.
- **Open or shown** (a menu's button while its menu is open, the page picked at a side): the held ground stays, as if
  it were still pressed.
- **Picked by the keyboard** in a list one types in: the accent (`MENU.highlight`), the same in every popup and page. The
  pointer moves that highlight and has none of its own.
- **One of a few that are always there** (a page picked at a side, a tab): no look while held. It moves at once, and
  NSH leaves the held ground on a thing whose own ground changes meanwhile.
- **Cannot be done now**: `disabled` with `disabledStyle={OFF}` (40 %). A disabled view takes no other state. What never
  can be done here is not there at all.
- **At work**: words with the glint, or three dots in the accent that light up in turn. One dot is something unread. No spinner. What moves without end goes by one clock (`src/beat.ts`): several animations of the system's own redraw the window at every refresh of the screen.
- **Nothing there**: one line in the middle, and under it the button for what to do about it (`Empty`), if there is any.
- **Has the keyboard**: the caret, in the accent. A box among a card's rows looks like a value, so it has the accent's
  ring besides (`Focus`).
- **Where a drag would land**: `LANDING`, on the very room it would take.

A signifier shows before the pointer comes: a field has a ground and an edge, a button that stands alone a ground. Only
where the place says so already (a header, the line under a message, a row) may a button be a bare icon.

## Heights: `CONTROL`

| | height | icon | |
|---|---|---|---|
| `small` | 24 | 13 | in a row, a header, a bar; the least that is pressed |
| `medium` | 28 | 16 | on its own, in the composer; a menu's row, a search |
| `bar` | 30 | 17 | the title bar, the sidebar |
| `large` | 34 | 16 | a page's button, the find bar, over a photo |
| `field` | 40 | | a page's field |

A row of one line is 28, of two 42 (`MENU`); a settings row at least 38. In rows an icon before the words is 15, a
chevron after them 13, a check 14 (`ICON`), as its drawing is smaller. What is drawn smaller than 24 (Clear, a switch)
has a `hitSlop` that makes it that. In a chat the heights follow its zoom, and stop at 24 (`pressed`).

An icon's lines are one point at every size (`lineOf`), so that a small one is no fainter than the large one beside it;
only the arrow of Send, white on the accent, is heavier. They are Lucide's, in `src/ui/icons.ts`; one means one thing:
two sheets is Copy, a pane over another is Float Pane, the tray is Activity.

A heading over rows in a popup is 11 semibold (`MENU.heading`), as a session's name in the sidebar: a row's own size
would make it look like one more of them.

## What stands on one line

- **In a popup**: the field's icon, the rows' icons, the headings, the rules' ends; and at the right the keys, times,
  counts and a heading's button (its ground reaches past the line, its words do not).
- **In a chat**: at the left the answer, code, the composer, the marks of steps; at the right the bubbles, the times of
  steps, code. What a step holds stands under the step's words. Under the pointer a row's ground reaches 8 past both.
- **In the settings**: headings, labels, pictures and the notes under a card, 10 in from the card's edge.
- **In a pane**: the find bar ends under the header's last button.

Where arithmetic and the eye disagree the eye is right: an icon sits half a point
under its row's middle in a header (`DROP`), a tab's title one above (`LIFT`).

## On Windows

The same design, with what the system does itself left to it: the window's edge and its buttons, Mica behind the window
(`backdrop: "sidebar"`), Segoe UI. Popups are opaque, as Windows blurs nothing within a window. The window's buttons are on
the right, where panes have theirs, so without a title bar the panes start below a strip (`STRIP`). There is no menu bar:
the command palette has every command.
