# Woodworking CAD — Design Document (draft 1)

A simple 3D design tool for hobby woodworkers. You build with **boards, not solids**,
and you connect them with **joints that know how they change a board's cut length**.
It produces a **cut list** and an **overall drawing** to print for the shop.

---

## 1. Goals and non-goals

**Version 1 goals**
- Place stock from a lumber library (a nominal 1x3 is really ¾" × 2½"); usually you set only the length.
- Connect parts with joints: butt, mortise & tenon, half-lap, miter, dado, rabbet, groove.
- Joints automatically work out each part's **cut length** from the **visible** design.
- Cover both frames/tables (legs, rails, stretchers) and boxes/casework (panels, plywood).
- Output: a printable cut list and a printable overall drawing (3 views + isometric, overall dimensions).
- Save and open project files on disk.

**Not in version 1**
- Dovetails and box/finger joints (planned for later).
- Export (STL/STEP/SketchUp/DXF), CNC output.
- Cut-optimization layout (fitting parts onto boards/sheets). This is a likely version 2 feature.
- Curves, tapers, arbitrary angles beyond miters. Parts are rectangular boards set at 90° angles.
- Wood-movement calculations, hardware libraries.

---

## 2. Platform decision

**Recommendation: write it in web technology (TypeScript + Three.js) and package it as a desktop app with Tauri.**

Why:
- **Printing is the deciding factor.** Your output is paper. Browser engines are very good at
  page layout, SVG line drawings, tables, and print/PDF with proper page sizes. Getting clean prints from
  native desktop toolkits (Qt, Swing, etc.) takes much more work.
- **3D stack:** Three.js is mature for viewing and picking. `manifold-3d` (WebAssembly) handles
  reliable boolean cuts (mortises, dados, laps) when we need real geometry.
- **Desktop feel:** Tauri gives a native window, native open/save dialogs, and a small app (~10 MB).
  It needs a Rust toolchain only to build. Electron is the fallback if Tauri causes trouble.
- **Development speed:** during development it also runs in a normal browser, which makes it quicker to iterate on.

---

## 3. Core concepts (data model)

All internal measurements are in **inches, stored as decimal numbers**. They are shown and entered as
fractions (default precision 1/32", rounded for display). Inputs accept `2-1/2`, `2 1/2`, `2.5`, `30"`, `2'6"`.
Metric is planned for later; the model doesn't depend on units.

### 3.1 Stock (lumber library)
A stock item is a *kind* of material, not a specific board.

| Field | Example |
|---|---|
| `id`, `name` | `pine-1x3`, "1x3 (pine/whitewood)" |
| `category` | `construction` \| `s4s` \| `sheet` |
| `nominal` | "1x3" |
| `thickness`, `width` | 0.75, 2.5 (actual) |
| `lengths` / sheet size | 6', 8', 10' / 48" × 96" |
| `species` (optional) | Pine, Red Oak, Baltic Birch |

Stock is assumed to be bought from a big-box store (Menards, Home Depot, Lowe's). That means fixed
nominal sizes with known actual sizes, never random widths. Sizes always use nominal names ("1x3"), not quarter sizes.

Built-in library to start from (you can edit it and add your own):

- **`construction`:** framing lumber (SPF / pine / fir): 2x2, 2x3, 2x4, 2x6, 2x8, 2x10, 2x12, 4x4.
  Actual: 2x = 1½" thick; widths 1½, 2½, 3½, 5½, 7¼, 9¼, 11¼; 4x4 = 3½ × 3½.
  Lengths 8', 10', 12', 16'.
- **`s4s`:** board shelf stock in species pine, poplar, red oak, maple (species is a property, the sizes are the same):
  1x2, 1x3, 1x4, 1x6, 1x8, 1x10, 1x12 → ¾" thick; widths 1½, 2½, 3½, 5½, 7¼, 9¼, 11¼.
  Also thin hobby boards, named as sold: 1/2x2 … 1/2x6 and 1/4x2 … 1/4x6 (thickness is actual; width follows the usual rule, e.g. 1/2x4 is ½ × 3½).
  Lengths 2', 3', 4', 6', 8'.
- **`sheet`:** plywood ¾" (actual 23/32"), ½" (15/32"), ¼" (7/32"); MDF ¾", ½", ¼".
  Full sheets 4×8, plus 2×4 and 4×4 project panels.

Actual sizes are the industry standard. You can change any entry if your store's stock measures differently.

### 3.2 Part
A single physical piece of wood.

| Field | Notes |
|---|---|
| `name` | "Front apron", "Leg" |
| `stockId` | where thickness and default width come from |
| `width` | defaults to the stock width; can be changed (ripped stock, sheet-goods panels) |
| `length` | **visible length**: the length you see in the assembled piece |
| `transform` | position + rotation in 90° steps |
| `grain` | runs along the length (default); for sheet goods, which direction is "length" |
| `ends` | end A and end B, each with an optional joint reference |

**Cut length is never entered by you; it is calculated:**

```
cutLength = visibleLength + allowance(end A) + allowance(end B)
```

Each joint supplies the allowance (positive = longer, e.g. a tenon; negative = shorter, e.g. a butted part
that sits inside an outer dimension). For panels, the same rule applies to width (e.g. a panel in a groove).

### 3.3 Joint
A joint is a **relationship between two parts**, not a cut in a shape. It stores:
- the two parts and which end/face/edge of each is involved,
- the joint type and its parameters (filled in with sensible defaults, all editable),
- the results it calculates: **length allowances** for each part and **features** (tenon, mortise
  pocket, dado, rabbet, lap cut, miter angle) used for the 3D view, the drawing and cut list notes.

Joints come in three shapes, depending on how the parts meet:

| Arrangement | Example | Joint types |
|---|---|---|
| **End to face** (T) | apron into leg, shelf into side | butt, mortise & tenon, dado, T half-lap |
| **Corner** (L, end to end) | box corner, picture frame | butt (pick which part overlaps), rabbet, miter, corner half-lap, corner bridle (later) |
| **Cross** (X, mid to mid) | crossing stretchers | cross half-lap |
| **Edge into groove** | box bottom, frame-and-panel | groove (panel fits into a slot) |
| **Any two that meet** | top on aprons, glue blocks | other (fastened with no cuts; free-text fastener, no size change) |
| **Door or lid on a case** | cabinet door, box lid, drop leaf | hinge (see section 10) |

### 3.4 Project
`{ format: "woodcad-project", version: 1, name, units, stockLibrary overrides, parts[], joints[], settings }`,
saved as a plain `.json` file (e.g. `side-table.json`). The `format` and `version` fields identify the file and
allow the format to change later without breaking old projects. It's plain text, easy to read, and can be tracked with git.

---

## 4. How joints change lengths (version 1 rules)

Definitions: **T_host / W_host** = the thickness/width of the receiving part in the direction the joining part enters.
**T** = thickness of the part being joined.

| Joint | Joining part | Host part | Defaults |
|---|---|---|---|
| **Butt (T)** | allowance 0 | — | optional fastener note (screws, pocket screws, dowels) |
| **Butt (corner)** | overlapping part: 0; captured part: −T_overlap | — | you choose which part overlaps |
| **Mortise & tenon (blind)** | +tenon length | mortise pocket, depth = tenon length + 1/16" | tenon thickness ≈ T/3, rounded to the nearest chisel size (¼, 5/16, ⅜, ½); tenon length ≈ ⅔ of host depth, max 1¼"; shoulders ¼" at top/bottom |
| **Mortise & tenon (through)** | +host depth (+ optional proud amount) | through mortise | same as above |
| **Dado** | +dado depth | dado slot, width = T | depth = ⅓ of T_host (¼" in ¾" stock) |
| **Rabbet (corner)** | captured part: −(T_host − rabbet depth) | rabbet on host end, width = T | depth = ½ of T_host |
| **Miter (corner)** | 0 (cut length measured long point to long point = outside dimension) | same | 45°; cut list notes "miter both ends" |
| **Half-lap (corner / T / cross)** | corner: 0 (runs to the outside); T: 0 (visible length already runs across the host to its far edge); cross: 0 | each part loses ½ thickness over the width of the other | lap depth = ½ of the thinner part |
| **Groove (panel)** | panel width/length + groove depth − 1/16" clearance on each captured edge | groove along the host's inside face | groove ¼" deep, as wide as the panel rounded up to 1/16" (¼" for ¼" plywood), set ¼" from the edge |

**Key behavior:** if you change the visible size (e.g. make the table 2" wider), every apron's visible
length updates and the joint allowances are added back on. Cut lengths are always correct and never edited by hand.

---

## 5. Placement and resizing (how you build things)

Keep it simple and predictable, Tinkercad-style, instead of a full constraint solver.

1. **Add part:** choose stock → it appears; you type a length (and width for panels/ripped stock).
2. **Move/rotate:** drag on the grid with snapping to faces, edges and ends of other parts; rotate in 90° steps.
   Numeric entry always available.
3. **Connect:** select two touching parts → the app suggests valid joints for how they meet (T / L / X / edge)
   → pick one → defaults applied, parameters editable in a side panel.
4. **Attached ends:** when a part's end is joined to another part's face, that end is **anchored** to the face.
   If both ends are anchored, the visible length is **calculated** from the gap between the two faces (move a leg and the apron stretches).
   This one-way "spans between" rule covers most furniture without a general solver.
5. **Templates (milestone 4):** "Table base" (4 legs + aprons, overall L×W×H, choice of joint) and
   "Box/carcase" (W×H×D, material, corner joint, back/bottom in groove/rabbet). These are just generators that
   create ordinary parts and joints, which you can then edit freely.

---

## 6. Outputs

### Cut list (printable)
- Grouped by stock, with identical parts merged: **Qty · Part · Stock · T × W × L (cut) · Notes**.
- Notes come from joints: "tenon 1" both ends", "dado ¼" deep 3" from end", "miter 45° both ends".
- Totals: linear feet per board size (big-box stores sell boards by the piece, not the board foot), and a sheet estimate for sheet goods (by simple area — real layout comes in version 2).
- Fractions rounded to the nearest 1/32" (configurable 1/16").

### Overall drawing (printable)
- Front, side, top orthographic views + one isometric view on one sheet (US Letter, landscape).
- Overall dimensions (width, depth, height) plus a few key dimensions you choose.
- Hidden joinery shown as dashed lines (optional toggle).
- Title block: project name, date, scale.
- Made as SVG from the model (projection of box edges + joint features) → crisp lines on paper.

Per-part shop drawings (one page per part, with mortise/tenon locations) are a natural next step but **not in version 1**.

---

## 7. Architecture

```
src/
  core/          pure TypeScript, no UI — the heart of the app; unit-tested
    units.ts       fraction parsing/formatting
    stock.ts       library + lookup
    model.ts       Project / Part / Joint types
    joints/        one module per joint type: validate(), defaults(), allowances(), features()
    solve.ts       anchored-end resolution → visible lengths → cut lengths
    cutlist.ts     grouping, linear feet / sheet totals, notes
  geometry/      part + features → meshes (Three.js; manifold-3d for boolean cuts)
  drawing/       orthographic projection → SVG sheets
  ui/            app shell, 3D viewport, part/joint inspector, stock picker (React)
  print/         print layouts for cut list + drawing
src-tauri/     desktop wrapper (file dialogs, window)
```

Principles:
- **The core is the source of truth** and has no dependencies on rendering. Joints are pure functions of
  (part A, part B, parameters) → (allowances, features). This makes them easy to test with real furniture examples.
- 3D view and drawings are **calculated from** the core model and never edited directly.
- Undo/redo by keeping snapshots of the project state (projects are small).

Tooling: Vite, TypeScript, React, Three.js (+ `@react-three/fiber`), Vitest for unit tests, Tauri 2.

---

## 8. Milestones

1. ✅ **Core model + cut list (no 3D).** Units, stock library, parts, all version 1 joints' length math, cut list output.
   Checked with test fixtures: a simple M&T side table and a dadoed plywood bookcase.
   Done: `npm test` runs the checks; `npm run cutlist -- fixtures/side-table.json` prints a cut list.
2. ✅ **3D viewport.** Add/move/rotate parts, snapping, select two parts → create joint, inspector panel. Save/open.
   Done: `npm run dev` opens it at http://localhost:5173. Saving writes the file directly in Chrome/Edge;
   Safari and Firefox download it instead (native dialogs come with the desktop build). The open file is
   remembered across reloads (its handle is kept in IndexedDB). Mouse, as in Tinkercad: left-drag a part to slide it
   across the floor plane, left-drag empty space to box-select, right-drag orbits, middle-drag pans, the wheel zooms. Joints don't yet follow
   when a part is moved away; that's the "anchored ends" work in milestone 3.
   Hiding: a part or assembly can be hidden from the 3D view (`hidden` in the file; Hide/Show in its panel, or H).
   Everything in a hidden assembly is hidden with it. Hidden parts aren't drawn, picked, box-selected, snapped to or
   fitted in view, but stay in the cut list, drawings and joints. The Project page lists them above the joints, each
   with Show. A pasted copy is always shown.
3. ✅ **Joint geometry + anchored ends.** Tenons, mortises, dados, laps, miters shown in 3D; moving a leg resizes its aprons.
   Also: warn when two tenons meet inside a leg (e.g. 1" tenons from two sides of a 1½" leg), and suggest mitering their ends.
   Done: part shapes are built in `src/core/shapes.ts` (boxes and prisms) and turned into solids with manifold-3d;
   the 3D view shows them, with an X-ray mode (X) to see the joinery inside. A joined end follows its host when the
   host moves (cascading), and a joint's location along its host is worked out from where the parts sit, so it no
   longer needs typing. Warnings for tenons that collide and for joined parts that no longer meet.
   Limits for now: a host moved sideways (not along the joined part) doesn't drag the part along; the "no longer
   meet" warning covers it. Joined parts update when you release the drag, not during it. Miters are drawn at 45°
   whatever the angle setting. Grooves are cut only as long as the panel is.
4. ✅ **Drawing + print.** 3-view + isometric SVG sheet, printable cut list. Templates (table base, box).
   Done: **Print…** (⌘P) opens a preview with the drawing sheet and the cut list as Letter landscape pages; print at
   100% so the scale is true. The sheet has front, top and right side views (third-angle) at the largest ruler scale
   that fits (1:1, 1:2, 1:4, 1:6, 1:8, 1:12, …), an isometric view, overall width/depth/height, hidden edges dashed
   (can be turned off) and a title block. Edges come from the real part shapes, so tenons, mortises, dados and grooves
   show up; hidden lines are found by sampling each edge against the faces in front of it (`src/drawing/`).
   `npm run drawing -- <file> > out.svg` writes the sheet from the command line.
   **Template…** builds a table (legs, four aprons, mortise & tenon or pocket-screwed butt joints, optional glued-up
   or sheet top) or a box (butt, rabbet or miter corners, optional bottom in a groove) from overall sizes. Table
   tenons are kept short enough not to meet inside the legs.
   Not yet: dimensions you pick yourself (only overall sizes are dimensioned), per-part shop drawings, and the 1/16"
   rounding option.
5. ✅ **Assemblies.** Group parts into a named assembly ("Top", "Base") that you select, move, rotate, copy, paste
   and join as one piece, like a Tinkercad group. See section 9.
   Done: ⌘G / ⇧⌘G group and ungroup; clicking picks the outermost assembly, double-click goes one level in, Esc
   comes back out (the rest of the model fades while you're inside). The move/rotate handles now work on any
   selection, so several parts or assemblies move and turn together. ⌘C / ⌘V / ⌘D copy with the joints inside.
   Selecting an assembly and another item lists every pair of parts that touch, with "apply to all pairs" buttons.
   New **Other** joint (free-text fastener, no cuts, no size change). The table template makes Base and Top, with the
   top held by Other joints ("tabletop fasteners"). The cut list shows each part's assembly.
6. ✅ **Hinges.** A hinge joint between a door or lid and its case, so the cut list sizes the door from the opening,
   and the 3D view can swing it open. See section 10.
   Done: select door and case → "Door swings on Side" picks the hinged side and the mounting (inset, overlay or
   lid). **Fit to opening** sizes the door from the opening. Butt hinge mortises (door and case) and 35 mm cup bores
   are cut in 3D and noted in the cut list; a Hardware list adds up the hinges. An **Open** slider swings the door
   in 3D; a warning says when it would hit something; the drawing shows the swing as a dashed arc. A door hinged to
   a case moves with it. New example: wall cabinet.
7. ✅ **AI assistant.** Describe a project or a change in plain words ("a 24" tall side table with 2x2 legs and
   mortise-and-tenon aprons", "make it 2" wider and add a lower shelf") and an AI model (Claude) builds or edits the
   model. The result is an ordinary project you keep editing by hand. See section 11.
   Done: an **Assistant** tab beside the Inspector. Paste a Claude API key once (kept in this browser), then type a
   request. Claude edits a copy of the project through named edit operations (`src/core/edits.ts`), sees the solver's
   problems after each batch and fixes them, then replies in a few words; the change lands as one undo step with a
   short "what changed" list and an **Undo this change** button. Steps it took are listed under the reply.
   `npm run assistant -- <file|new> "request" [--out result.json]` does the same from the command line.
   Not yet tried against the live API with a real key (the request shape is checked by tests with a stand-in
   client); expect to tune the instructions after the first real runs.
8. **Desktop package.** Tauri build for macOS, native file dialogs, recent files.

---

## 9. Assemblies (milestone 5)

An **assembly** is a named group of parts that you handle as one piece: the two boards of a table top become
"Top", the legs and aprons become "Base". It's the same idea as a Tinkercad group, with woodworking names.

**Data model.** A project gets an optional list of assemblies (older files simply have none):

| Field | Notes |
|---|---|
| `id`, `name` | `top`, "Top" |
| `members` | part ids and assembly ids (assemblies can nest: "Base" can hold "Left leg pair"...) |

A part or assembly belongs to at most one assembly. Parts keep their own world positions; an assembly has no
position of its own (its box is the box around its members). The cut list, joints and solver work on parts exactly as
before, so nothing about lengths changes.

**Working with assemblies**
- **Group / ungroup:** select parts (and/or assemblies) → Group (⌘G), give it a name. Ungroup (⇧⌘G) dissolves
  one level and leaves the parts where they are.
- **Selecting:** clicking any part of an assembly selects the whole (outermost) assembly. **Double-click** goes
  inside it to select and edit one part (e.g. to change the top boards' length); Esc or clicking outside comes back
  out. The inspector lists the members; clicking one selects it.
- **Move / rotate:** the move and rotate handles sit at the center of the assembly's box and move every member
  together, rigidly. Snapping uses the assembly's box. Parts outside the assembly that are joined to a member
  follow, as with a single part (anchored ends).
- **Copy / paste / duplicate:** ⌘C / ⌘V (and ⌘D) copy the assembly with new ids, including the joints *inside* it
  (both parts in the copy). Joints to parts outside are not copied: the copy is placed beside the original (as ⌘D
  does today), so it wouldn't touch those parts anyway. Copy and paste also work for single parts and mixed selections.
- **Joining:** select an assembly and another part or assembly → the connect panel looks for the members that
  actually touch and suggests joints for each touching pair (e.g. Base + Top: each apron meets the top boards). One
  joint type can be applied to all pairs at once; each joint is still stored between two real parts.
- **No resizing an assembly as a whole** (Tinkercad's group scaling would change board thicknesses, which makes no
  sense for lumber). Resize the parts inside it.

**Elsewhere**
- Templates make assemblies: the table template gives "Base" and "Top".
- The cut list can show which assembly a part belongs to (useful when the same board size appears in two places).
- Saved in the project file, so the AI assistant (milestone 7) can also refer to assemblies by name ("make the top
  2" wider").

**Decided:** a top sitting on its aprons (and anything else held together without cuts) uses a joint simply called
**Other**, with the same free-text fastener as butt joints ("figure-8 fasteners", "4 screws"). It changes no sizes and
shows up in the cut list notes of both parts.

**As built, also:** the move/rotate handles work on any selection, not just one assembly. A door hinged to a case is
carried along when the case moves or turns. Pasting while inside an assembly puts the copy in that assembly.

---

## 10. Hinges (milestone 6)

A hinge is a joint between a **moving part** (door, lid, drop-front) and a **fixed part** (case side, box back,
face frame). Unlike other joints it doesn't connect wood to wood, so it mostly changes **sizes and gaps** and adds
**hardware and mortises**, not tenons.

**What it does**
- **Sizes the door/lid from the opening.** You set the opening (or the case's outside); the hinge type decides the
  door size:
  - *Inset* (butt hinges): door = opening − a reveal on each side (default 1/16").
  - *Full / half overlay* (European cup hinges): door = opening + overlay on the hinge side (e.g. 1/2" full, 1/4" half).
  - *Lid on a box* (butt, piano/continuous or barrel hinges): lid = box outside, or + an overhang.
- **Cuts on the parts**, shown in the cut list notes: butt-hinge leaf mortises (leaf size × leaf thickness deep,
  on both parts, at set distances from the ends); a 35 mm cup bore for European hinges, with its distance from the edge;
  nothing for no-mortise or surface hinges.
- **Hardware list:** number of hinges (default rule by door height: 2 up to 40", 3 up to 60", 4 above), hinge type
  and size, so the cut list can carry a small shopping list.
- **Swing in 3D:** the moving part turns about the hinge axis, with a slider to open it, and a warning if it
  hits something on the way (e.g. a lid hitting a wall behind, or a door hitting the next door).

**Joint parameters:** hinge kind (butt, European cup, piano, barrel, no-mortise; default butt, or European for
overlay doors), mounting (inset / overlay / lid / drop leaf), which side of the door carries the hinges, count, hinge length,
distance from the ends (3" on sides 18" and longer), reveal (inset, 1/16") or overlay (1/2"; for lids the overhang, 0),
opening angle limit (105°, lids 95°, leaves 90°).

**As built:**
- The door is sized by a **Fit to opening** button rather than continuously, so a door you size by hand stays as
  you left it. Press it again after changing the case.
- Inset: the opening is found by looking out from the door's center, in the door's own thickness, for the nearest
  part on each side. Overlay: the same, just behind the door. Lid: the outside of the walls under it.
- Pivot: butt-type hinges pivot 1/8" in front of the door face at the case's edge; European hinges at the door's
  front corner; lids at the joint line at the back. That's close enough to check clearances, not a model of the
  hinge's real linkage.
- **Drop leaf:** a leaf level with a top and alongside one of its parts swings down from the top's edge. It's
  treated as one flat panel, the box of everything that swings with it, so a leaf built from on-edge strips works;
  the hinged side comes from where it sits. Pivot at the joint line on the underside (hinges mortised under the leaf
  and the top), so it hangs just outside the top's edge. No rule joint is modelled, and there's no Fit to opening.
- Hinges between two assemblies (or a part and an assembly): both ways round are offered, the likelier first (the
  single part, else the smaller assembly), each hinged at its part nearest the other. "Opens the other way" (`flip`)
  makes an inset or overlay door open toward its other face, e.g. a gate leg swinging out from beside a leg.
- Not yet: mortises for overlay butt hinges, barrel hinge bores, and a mounting plate position on the case for
  European hinges. Half overlay is an overlay of 1/4".

**Builds on:** milestone 3 (joint geometry and parts that resize from their surroundings) and milestone 4 (the
drawing, which shows the swing as a dashed arc).

---

## 11. AI assistant (milestone 7)

**Principle: the AI edits the design, the core does the woodworking math.** The AI only ever sets what a person
would set (parts, stock, visible sizes, where parts sit, joints, joint parameters). Cut lengths, tenon sizes and notes
are still worked out by the core, so the AI can't make the arithmetic wrong.

**How it works (as built)**
- The right-hand column has two tabs, Inspector and Assistant. Each request sends Claude the request, a description
  of the current project (every part's id, stock, visible size, which way it runs and its bounding box; joints;
  assemblies; problems) and the current selection, so "make this 2" longer" works.
- The instructions Claude gets once (coordinate system, how parts are placed, the stock library, every joint type and
  its options, the templates) are in `src/ai/prompt.ts` and stay the same between requests, so they are cached.
- Claude answers with tool calls, one per **edit operation** (`src/core/edits.ts`, `ProjectEditor`):
  `add_part`, `update_part`, `move_items`, `turn_items`, `remove_items`, `join_parts`, `update_joint`,
  `remove_joint`, `fit_door`, `group_items`, `ungroup`, `rename_assembly`, `set_project`, `start_from_template`,
  plus `describe_project` and `cut_list` to look. Parts are placed by their bounding box's minimum corner and two
  directions (`length_along`, `thickness_along`), which is easier to get right than quarter turns. `join_parts` takes
  only the two parts and a joint type: which ends and faces are joined comes from where the parts sit, as when a
  person clicks two parts. A bad edit changes nothing and returns a message saying why (e.g. which joints would fit).
- Each edit is applied to a copy and kept only if the project still loads. After each batch the solver's problems go
  back to Claude so it can fix them before replying.
- The finished change is applied as **one undo step**, with a short list of what changed and an Undo button. (This
  replaced the planned preview/accept step: the 3D view and cut list already show the result, and Undo is the same
  as Reject.) While Claude is working, editing is paused (you can still look around and select), so its change always applies cleanly.
- The conversation continues across requests (New conversation starts over); a failed or stopped request is left
  out of it.
- Model: Claude Opus 5.5 by default, Claude Sonnet 5.5 as the faster, cheaper choice, high effort, streaming, with
  the API's server-side fallback if a request is declined. Calls go straight from the app to the Claude API.
- The API key is kept in the browser's local storage for now; the desktop build (milestone 8) should move it to
  the macOS Keychain.

**MCP server** (`src/mcp/server.ts`, `npm run mcp`, stdio): lets Claude Desktop or Claude Code edit a project with
the same edit operations, billed to the Claude plan instead of an API key. Its tools are `open_project`,
`new_project`, `close_project` and `undo`, plus every assistant tool; its instructions share the modelling guide
(`MODEL_GUIDE` in `src/ai/prompt.ts`).
- **Live link** (`src/mcp/protocol.ts`, `src/ui/live.ts`): the server also listens on 127.0.0.1:47323 and accepts
  only pages served from this computer. An open WoodCAD page connects (Server-Sent Events for the server's messages,
  POSTs for its project and selection after each change), so the tools work on the project on screen and
  `describe_project` says what's selected. Claude's changes come back as they're made; hand edits pause until it has
  been quiet for 4 seconds, and that burst is one undo step. Each change Claude sends carries a version number, and the page says
  which version it had applied when it posts; a post that hasn't caught up keeps its selection but not its project,
  so a late post can't make Claude's next edit start from a project missing its last change (that dropped joints
  and reused their ids). Claude's `undo` takes back only its own last burst, and
  is refused if you've changed something by hand since. With several windows open only the one used last (focused)
  is linked; only one server can hold the port, so with both Claude apps running the first one started gets the
  link. The page retries every 3 seconds while no server is running. The Assistant tab shows the link's state above
  the API-key chat, which stays as the other way to ask.
- **A file** (`open_project` / `new_project`, until `close_project`): each change is written to the file straight
  away, through a temporary file so a reader never sees half of it. Before each edit the server reloads the file if
  it was saved from somewhere else.
- The server exits when the Claude app closes its connection, freeing the port. `.mcp.json` registers it for Claude Code in this folder. WoodCAD checks the
open file every second (Chrome and Edge, which keep a handle to it) and brings outside changes in as one undo step;
if you have unsaved changes it keeps them and says once that the file changed. `npm run assistant` runs the in-app
assistant from the command line.

**Decided:** the assistant's replies stay as short as they are now (what changed and any choice it made), with no
longer explanations. Through the MCP live link the project does change live while Claude works; the in-app API
chat still applies its change at the end.

---

## 12. Decisions

1. Fractions are shown to the nearest 1/32".
2. Default tenon rules as in section 4 (⅓ thickness rounded to a chisel size, ⅔ host depth, max 1¼").
3. Printing is US Letter only.
4. Project files are plain `.json`, identified by the `format` / `version` fields inside.
5. Stock categories: `construction`, `s4s`, `sheet`, bought from big-box stores at nominal sizes.
6. Parts held together with no cuts use the **Other** joint, with a free-text fastener.
7. The AI assistant changes the project only through the named edit operations, and its whole change is one undo step.
8. The assistant explains no more than it does now: a short reply saying what changed and any choice it made.
