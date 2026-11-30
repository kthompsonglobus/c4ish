# Sequence Diagrams & C4 Flow Animation — Implementation Plan

**Branch:** `t3/sequence-diagram-support`
**Scope:** Phases 1–3 end-to-end (additive; preserves all existing views, tours, and `schemaVersion: 1`).

---

## Settled Decisions

1. **Top-level `sequences[]` on `Model`** (backward-compatible on `schemaVersion: 1`).
2. **Optional but first-class relationship linking**:
   - A message may reference `relationship: "<id>"` from `model.relationships[]`, inheriting `from`, `to`, `kind`, `enforcement`, `contract`, `change`, and fallback `label`.
   - `style: "return"` flips `from`/`to` when linked to a `relationship`.
   - Unlinked cross-element, non-return messages emit a **lint warning** (`unlinked-sequence-message`, configurable under `profile.rules.unlinkedSequenceMessage`, default `'warning'`).
3. **Scenarios remain tour-only**: `Sequence` does *not* carry `scenarios[]` and does not alter `scenario-coverage` (tours own approval traceability; sequences own technical data flow).
4. **Viewer navigation (Option A)**:
   - Top bar shows structural view tabs, a subtle divider, and sequence tabs whenever `views.length + sequences.length > 1`.
   - Sequence tab renders an interactive sequence diagram (same pan/zoom/pinch camera, click-to-inspect in `Panel.svelte`, legend filters, `Export SVG`, plus a quick `▶ Animate on <view>` button).
   - C4 view tabs show a `▶ Flow` control beside `▶ Tour` (additive, mutually exclusive with active tour playback) to animate any sequence onto the C4 view.
5. **Custom pure-TS SVG renderer (no Mermaid, no DOM)**: deterministic 2-pass geometry using `src/lib/text/measure.ts` and c4ish's visual spec (pattern-coloured lifeline cards, container grouping bands, enforcement-coloured data arrows, hue-free change badges).
6. **Prototype example**: Add `write-path` (with `alt` draft/released branching) and `read-path` sequences to `examples/versioned-wiring/model.c4ish.json`.

---

## Schema Contract

### `Model.sequences?: Sequence[]`

```ts
export interface Sequence {
  id: string;
  title: string;
  subtitle?: string;
  /** Review focus bullets shown in the focus card above the sequence diagram. */
  focus?: string[];
  /** Optional default C4 view id to animate this sequence onto (defaults to first engineering view or first view). */
  view?: string;
  /** Explicit lifeline order (element ids). Inferred in order of first appearance if omitted. */
  participants?: (string | { element: string; label?: string })[];
  /** Ordered sequence items (messages, control-flow blocks, inline notes). */
  steps: SequenceItem[];
}

export type SequenceItem = SequenceMessage | SequenceBlock | SequenceNote;

export interface SequenceMessage {
  id?: string;
  type?: 'message'; // optional when authoring messages
  /** Links to model.relationships[]. Inherits from/to/kind/enforcement/contract/change. */
  relationship?: string;
  /** Required when relationship is omitted; validated against relationship when both exist. */
  from?: string;
  to?: string;
  /** 'call' (default, filled arrow), 'async' (open arrow), 'return' (dashed arrow, flips linked relationship). */
  style?: 'call' | 'async' | 'return';
  /** Short action label (<= labelMaxChars; falls back to linked relationship.label or kind). */
  label?: string;
  /** Compact data payload summary (e.g. "{ serviceVersionId, contractVersionId }") shown on arrow & HUD. */
  data?: string;
  details?: string | string[];
  /** Used when relationship is not linked (or for data arrows). */
  enforcement?: string;
  contract?: string;
  change?: string;
}

export interface SequenceBlock {
  id?: string;
  type: 'alt' | 'opt' | 'loop' | 'par';
  /** Guard condition or loop/parallel label. */
  label: string;
  /** Primary branch / body steps. */
  steps: SequenceItem[];
  /** Additional branches for `alt` (else / else-if) or `par` (concurrent lanes). */
  branches?: SequenceBranch[];
}

export interface SequenceBranch {
  label?: string;
  steps: SequenceItem[];
}

export interface SequenceNote {
  id?: string;
  type: 'note';
  /** Lifeline element id(s) to span; omit for full-width note. */
  on?: string | string[];
  kind?: 'focus' | 'risk' | 'note' | 'question';
  text: string;
}
```

### `Profile.rules` addition
- `unlinkedSequenceMessage?: Severity` (default `'warning'`).

---

## Validation & Lint (`src/lib/model/sequences.ts`, wired into `validate.ts`)

- **Errors**:
  - Duplicate sequence `id` (shared or sequence namespace; also avoid colliding with view ids? Keep sequence ids unique within `sequences[]` and globally unique in `ids` map if appropriate, or `sequence:<id>` like `view:<id>`). Let's check unique within `sequences[]` (`sequence:<id>`) and unique message/block/note `id` within a sequence.
  - Unknown `view` ref on `Sequence.view`.
  - Unknown `element` ref in `participants`, message `from`/`to`, or note `on`. Library elements cannot be participants (`library-endpoint`).
  - Unknown `relationship`, `contract`, `enforcement`, or `change` ref.
  - Message missing both `relationship` and `from`/`to`.
  - Message specifies both `relationship` and `from`/`to` that contradict the relationship (accounting for `style: 'return'` reversing direction).
  - `branches` used on `opt` or `loop` (only valid on `alt` and `par`).
  - Empty `steps` on a sequence or block/branch (schema `minItems: 1`).
- **Lint warnings**:
  - `unlinked-sequence-message`: Cross-element (`from !== to`), non-return (`style !== 'return'`) message with no `relationship` link. (Controlled by `rules.unlinkedSequenceMessage`.)
  - `text-budget`: Message `label` > `labelMaxChars` (40) or containing line breaks; sequence `title` / `subtitle` over budget.

---

## Diff Integration (`src/lib/model/diff.ts`, `diff-tour.ts`, `diff.test.ts`)

- Add `'sequence'` to `ItemKind` and `ASPECTS.sequence`:
  - `title: T`, `subtitle: T`, `focus: T`, `view: P`, `participants: S`, `steps: S`.
- Update `diffModels()` to diff `model.sequences` by `id`.
- Update `diff-tour.ts` (`KIND_LABEL`, `was`, and overview / step description) so `c4ish diff --out` handles sequence changes cleanly.
- Ensure `diff.test.ts` schema-property exhaustiveness test passes.

---

## Pure-TS Sequence Renderer (`src/lib/render/sequence.ts`)

### Intermediate representation (`SequenceDiagram`)
```ts
export interface SequenceParticipant {
  id: string; // element id
  el: Element;
  label: string;
  parentId?: string;
  x: number; // lifeline center X
  headerRect: Rect;
  lifelineY1: number;
  lifelineY2: number;
  headerSvg: string;
  lifelineSvg: string;
}

export interface SequenceGroupBand {
  parentId: string;
  el: Element;
  rect: Rect;
  svg: string;
}

export interface SequenceRenderedMessage {
  key: string; // message id or deterministic index key `msg:<n>`
  stepIndex: number; // sequential display number (1-based)
  message: SequenceMessage;
  rel?: Relationship;
  from: string;
  to: string;
  style: 'call' | 'async' | 'return';
  edgeStyle: EdgeStyle;
  y: number;
  rect: Rect; // bounding box for click hit-testing and camera framing
  svg: string;
}

export interface SequenceRenderedBlock {
  key: string;
  block: SequenceBlock;
  rect: Rect;
  svg: string;
}

export interface SequenceRenderedNote {
  key: string;
  note: SequenceNote;
  rect: Rect;
  svg: string;
}

export interface SequenceDiagram {
  model: Model;
  profile: Profile;
  sequence: Sequence;
  prefix: string;
  width: number;
  height: number;
  participants: SequenceParticipant[];
  groups: SequenceGroupBand[];
  messages: SequenceRenderedMessage[];
  blocks: SequenceRenderedBlock[];
  notes: SequenceRenderedNote[];
  legend: Legend;
  defs: string;
  contractTags: Map<string, string>;
  patterns: Map<string, PatternDef>;
  elementsById: Map<string, Element>;
}
```

### Layout rules
1. **Participants**: Explicit `sequence.participants` if given, otherwise unique element ids collected in DFS order across `steps` (`from`, `to`, note `on`).
2. **Container group bands**: Maximal contiguous runs of participants that share the same immediate `parent` element (when that parent exists in `model.elements`). Drawn above lifeline headers as subtle titled frames.
3. **Header cards**: Compact c4ish cards (`minW: 140`, `maxW: 200`), coloured by primary pattern (7px left band, 15% header tint, pattern icon + caps label, title, change badge, reused opacity 0.5, hatched if proposed, bespoke styling).
4. **Column spacing (horizontal pass)**:
   - Start with `minGap = 40` between adjacent header cards.
   - Measure every message's label + optional `data` pill + contract tag + divergence badge; expand gaps between spanned columns so labels never clip or crowd.
   - Reserve extra right margin if the rightmost participant has a self-call.
5. **Vertical pass**:
   - Walk `steps` recursively tracking block nesting depth (`paddingX = 14`, `headerH = 24`, `dividerH = 22`).
   - Message row height adapts to wrapped label + optional `data` line (self-calls get a tidy 36px loop).
   - Activation bars computed per participant for sync call/return spans (light tint bars on lifelines).
   - Draw footer mirror cards at bottom if diagram height > 520px for readability.
6. **Page wrapper (`renderSequencePage`)**:
   - Same header anatomy as `renderView`: title, subtitle, `SEQUENCE VIEW` badge, review focus card, diagram body, right/bottom KEY column, optional `--appendix` markdown (message details + contracts + participant details).

---

## CLI Support (`src/lib/cli/main.ts` & `scripts/render-examples.ts`)

- `c4ish render <model> --sequence <id> [--out file.svg] [--png] [--appendix]`
- `c4ish render <model> --all`: renders every view `<view>.svg` AND every sequence `seq-<id>.svg` (or `<id>.svg` if distinct? Let's use `seq-<id>.svg` or `<id>.svg` — check collision with view ids; using `seq-<id>.svg` avoids ever clashing with a view id like `engineering`, and is unambiguous in file listings).
- Update `scripts/render-examples.ts` to also render sequences for examples.

---

## Viewer Integration (Phase 2 — Interactive Sequence Tab)

- **Active tab state in `Viewer.svelte`**:
  - Either viewing a structural `viewId` (`mode = 'view'`) or a sequence `sequenceId` (`mode = 'sequence'`).
  - Top bar renders view tabs + thin divider + sequence tabs (`⇅ <title or id>`) whenever `views.length + sequences.length > 1`.
  - Deep link: `?sequence=<id>` (and `?flow=<id>` when animating on a C4 view).
- **`SequenceCanvas.svelte`**:
  - Reuses `camera.ts` and `gesture.ts` (identical pan, wheel zoom, pinch zoom, `fit()`, `zoomBy()`, `focusOn()`).
  - Clickable participant headers (selects element in `Panel.svelte`) and clickable messages (selects message in `Panel.svelte` showing from → to, action, data payload, enforcement, contract clauses, details, and linked relationship info).
  - Legend filter support (highlight matching pattern/change/enforcement lifelines & messages).
  - Toolbar action when on a sequence tab: **`▶ Animate on C4`** switches to `sequence.view` (or first engineering view) and starts flow playback for that sequence.
  - `Export SVG` exports the current sequence page SVG when on a sequence tab.

---

## C4 Flow Animation (Phase 3 — `sequence-player.ts` + `DiagramCanvas.svelte` + `FlowPlayer.svelte`)

### Pure Execution Engine (`src/lib/viewer/sequence-player.ts`)
- **Branch selection**: Maps block key → chosen branch index (`0` = primary `steps`, `1..n` = `branches[i-1]`). Defaults to `0` for `alt` blocks.
- **Compilation (`compilePlayback`)**:
  - Flattens `Sequence.steps` into an ordered list of `PlaybackFrame[]` given `branchChoices` and target `Diagram`:
    - Each normal `SequenceMessage` → 1 frame with 1 `PlaybackHop`.
    - `par` block → zips or interleaves concurrent branch steps into frames with *N* simultaneous `PlaybackHop`s.
    - `alt` block → includes only the selected branch, attaching `branchContext` metadata (block key, branch labels, selected index) so the player UI shows branch switcher pills.
    - `opt` block → included with condition badge (`opt: <label>`).
    - `loop` block → plays 1 iteration with badge (`↻ loop: <label>`).
    - `SequenceNote` → attached to the nearest frame or rendered as a standalone pause/callout frame.
  - **Target projection (`resolveHopGeometry`)**:
    1. Resolve `from` and `to` against `diagram` (visible nodes + frames):
       - Direct match on a visible node/frame.
       - Ancestor roll-up along `element.parent` to the nearest visible frame/node.
       - Off-view participant (e.g. `person` not in engineering view) → `offView: 'from' | 'to'` with an anchor point outside the visible endpoint card and a subtle pill (`User →`).
    2. Resolve polyline path:
       - If both roll up to the **same** visible node/frame (or explicit self-call): internal self-loop pulse path at top-right of that rect.
       - If linked `relationship` exists in `diagram.edges`: use `edge.points` (reversed if `style === 'return'`).
       - Else if an edge in `diagram.edges` connects the resolved `(from, to)` directly (or reversed for `return`): use its `points`.
       - Else: synthesize a smooth curved arc (sampled polyline) between the boundary points of `fromRect` and `toRect` (slightly bowed to stay visually distinct from orthogonal edges).
- **Playback State**: `{ sequenceId, frameIndex, playing, speed (0.5 | 1 | 2), branchChoices, followCamera }`.

### Canvas Overlay (`DiagramCanvas.svelte`)
- Optional `flowOverlay` prop carrying `{ activeFrame, visitedEdges, visitedHops, progress (0..1), reducedMotion }`.
- Renders inside `<svg>`:
  - Visited trail glow (faint tour-blue/slate trace on edges already traversed).
  - Active hop(s): animated glowing path stroke + moving packet circle (`r=6`, white core + `#2563eb` ring) positioned via `pointAt(points, progress)` + floating compact payload pill (`label` / `data`) near midpoint + active sender/receiver card highlight rings.
  - Off-view participant anchor pill when `offView` is set.
  - Respects `prefers-reduced-motion`: skips packet flight and shows full active hop highlight cleanly.
- Integrates with `FilterState`: when a flow is playing, non-participating nodes/edges dim softly (`spotlight` = active endpoints + visited participants), without breaking Tour Mode (starting Flow exits Tour; starting Tour stops Flow).

### Playback Bar (`FlowPlayer.svelte`)
- Docked cleanly at the bottom of the canvas (adapts to compact/phone sheet layout).
- Controls: Sequence picker (if >1), `◀ Prev`, `▶ Play / ⏸ Pause`, `Next ▶`, clickable step dots/scrubber, speed cycle (`1×`), `Follow` camera toggle, `View sequence` jump button, `×` close.
- Displays current step number, `From → To`, action `label`, monospace `data` payload badge, enforcement/contract chip, active `opt`/`loop` guard pill, and clickable `alt` branch tabs when the sequence contains `alt` blocks.
- Keyboard shortcuts when Flow is active (and not in Tour): `Space` play/pause, `←`/`→` prev/next frame, `Esc` close flow.

---

## Verification Checklist
- [ ] `pnpm gen:schema` updates `schema/model.schema.json` and `schema/profile.schema.json` cleanly.
- [ ] Unit tests for sequence validation & lint (`src/lib/model/sequences.test.ts`).
- [ ] Unit tests for sequence diffing (`src/lib/model/diff.test.ts` exhaustiveness + sequence diff cases).
- [ ] Unit tests for sequence rendering (`src/lib/render/sequence.test.ts`: valid XML/SVG, deterministic output, container bands, `alt`/`opt`/`loop`/`par`, self-calls, return arrows, enforcement colours, data labels).
- [ ] Unit tests for playback compilation & projection (`src/lib/viewer/sequence-player.test.ts`: roll-up, reversed returns, synthetic arcs, off-view anchors, `alt` branch switching, `par` concurrency).
- [ ] CLI tests (`src/lib/cli/main.test.ts`) for `render --sequence` and `render --all`.
- [ ] `examples/versioned-wiring/model.c4ish.json` validates with 0 errors and 0 warnings (`--strict`), and `pnpm render:examples` outputs clean SVGs.
- [ ] `pnpm check`, `pnpm test`, and `pnpm build` all pass.
