import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import {
    type ChangeSpec,
    EditorSelection,
    EditorState,
    type SelectionRange,
} from "@codemirror/state";
import { EditorView } from "@codemirror/view";

import { eachPart, type Part } from "./markdown-blocks.js";
import {
    charAfter,
    charAt,
    charBefore,
    hasWordCharacter,
    isMarkdownMarker,
    isMarkerCharacter,
    isMirrored,
    isSpace,
    type Pair,
    type Span,
    stylePair,
    type Tree,
} from "./markdown-inline.js";
import { findTarget, type Wrap, wrapTarget } from "./pair-target.js";

export interface BlockMatch {
    from: number;
    to: number;
    content: string;
}

/** What toggling does to one part: remove the pair it sits in, keep it, or add a pair. */
interface Step {
    part: Part;
    /** Where a new pair would go, for a part outside the style. */
    target: Span | null;
    remove: Pair | null;
    keep: Pair | null;
    add: Wrap | null;
}

/**
 * Checks whether the selection matches a formatted block of text. A selection across several
 * blocks matches when every block's part of it does; reading costs time linear in the number of
 * parts, and stops at the first part outside the style.
 */
export const checkBlock = (editor: EditorView, characters: string): BlockMatch | null => {
    const { state } = editor;
    const range = state.selection.main;
    // Reads whatever part of the document is parsed: this runs on every update, and the parser
    // sends another update when it gets further.
    const tree = syntaxTree(state);
    const read = readParts(state, tree, range, characters, false);
    const pair = read[0]?.pair;
    if (!pair || read.some((part) => !part.pair)) return null;
    return {
        from: pair.open.from,
        to: pair.close.to,
        content: state.sliceDoc(pair.open.to, pair.close.from),
    };
};

/**
 * Toggles a block of text to be formatted. Every selection range is toggled on its own, but
 * ranges that land on the same pair or text change it once.
 */
export const toggleBlock = (editor: EditorView, characters: string) => {
    const { state } = editor;
    const { ranges } = state.selection;
    const end = state.doc.lineAt(ranges.at(-1)?.to ?? 0).to;
    const tree = ensureSyntaxTree(state, end, 200) ?? syntaxTree(state);
    const reads = ranges.map((range) => readParts(state, tree, range, characters, true));
    const plans = planRanges(state, tree, reads);
    const changes = state.changes(planChanges(state, tree, plans.flat(), characters));
    const map: PositionMap = (position, assoc = -1) => changes.mapPos(position, assoc);
    const selection = EditorSelection.create(
        ranges.map((range, index) =>
            plannedRange(state, range, plans[index] ?? [], map, characters),
        ),
        state.selection.mainIndex,
    );
    editor.dispatch({ changes, selection });
    editor.focus();
};

/**
 * Plans the ranges. Ranges whose pairs or targets overlap or touch in one block form a group
 * (R2o), which toggles like the parts of one range: when every part sits in a pair, all of them come off; otherwise the parts
 * without one get a new pair and the others stay. Code blocks give no parts, so such a range is
 * left alone.
 */
const planRanges = (
    state: EditorState,
    tree: Tree,
    reads: { part: Part; pair: Pair | null }[][],
): Step[][] => {
    const plans = reads.map((read) =>
        read.map(({ part, pair }) => ({
            part,
            target: pair ? null : findTarget(state, tree, part),
            remove: pair,
            keep: null as Pair | null,
            add: null,
        })),
    );
    const group = plans.map((_, index) => index);
    const root = (index: number): number => {
        while (group[index] !== index) index = group[index] ?? index;
        return index;
    };
    const spans = plans.flatMap((steps, index) =>
        steps.map((step) => {
            const span = step.remove
                ? { from: step.remove.open.from, to: step.remove.close.to }
                : (step.target ?? step.part);
            return { index, key: step.part.block?.from ?? -1, ...span };
        }),
    );
    spans.sort((a, b) => a.key - b.key || a.from - b.from);
    let last: (typeof spans)[number] | undefined;
    for (const span of spans) {
        if (last && last.key === span.key && span.from <= last.to) {
            group[root(span.index)] = root(last.index);
            if (span.to > last.to) last = { ...last, to: span.to };
        } else {
            last = span;
        }
    }
    const off = new Set(
        plans.flatMap((steps, index) => (steps.some((step) => !step.remove) ? [root(index)] : [])),
    );
    for (const [index, steps] of plans.entries()) {
        if (!off.has(root(index))) continue;
        for (const step of steps) {
            step.keep = step.remove;
            step.remove = null;
        }
    }
    return plans;
};

/** The pair each part of a range sits in; stops at the first part in none unless `all` is set. */
const readParts = (
    state: EditorState,
    tree: Tree,
    range: Span,
    characters: string,
    all: boolean,
): { part: Part; pair: Pair | null }[] => {
    const read: { part: Part; pair: Pair | null }[] = [];
    eachPart(state, tree, range, characters, (part) => {
        const pair = findPair(state, tree, part, characters);
        read.push({ part, pair });
        return all || pair !== null;
    });
    return read;
};

/**
 * The changes of every step. Pairs that several ranges remove go once, and targets in one block
 * that overlap or touch get one pair around their union, so ranges never double the markers.
 */
const planChanges = (
    state: EditorState,
    tree: Tree,
    steps: Step[],
    characters: string,
): ChangeSpec[] => {
    let adds = steps
        .filter((step) => !step.remove && !step.keep)
        .map((step) => ({
            steps: [step],
            target: step.target ?? findTarget(state, tree, step.part),
        }));
    for (let round = 0; round < 4; round++) {
        adds = joinTargets(adds);
        for (const add of adds) {
            const { block } = add.steps[0]?.part ?? { block: null };
            // Outside a block, or empty, a target keeps its text as it is.
            const wrap =
                block && add.target.from < add.target.to
                    ? wrapTarget(state, tree, block, add.target, characters)
                    : { ...add.target, merged: [] };
            for (const step of add.steps) step.add = wrap;
        }
        const wraps = adds.map((add) => ({
            steps: add.steps,
            target: add.steps[0]?.add ?? add.target,
        }));
        if (joinTargets(wraps).length === wraps.length) break;
        adds = wraps;
    }

    // Markers the parser doesn't know have no parse to nest by: a pair that one range of a group
    // keeps inside another range's new pair merges into it, like rule 9's parts (R3d).
    if (!isMarkdownMarker(characters)) {
        for (const step of steps) {
            const pair = step.keep;
            const wrap = steps.find(
                (other) =>
                    pair &&
                    other.add &&
                    other.add.from <= pair.open.from &&
                    pair.close.to <= other.add.to,
            )?.add;
            if (pair && wrap && !wrap.merged.includes(pair)) wrap.merged.push(pair);
        }
    }
    const specs = new Map<string, ChangeSpec>();
    const remove = ({ from, to }: Span) => specs.set(`${from}-${to}`, { from, to });
    for (const step of steps) {
        if (step.remove) {
            remove(step.remove.open);
            remove(step.remove.close);
        }
    }
    const inserts: ChangeSpec[] = [];
    const seen = new Set<Wrap>();
    for (const step of steps) {
        const wrap = step.add;
        if (!wrap || seen.has(wrap)) continue;
        seen.add(wrap);
        if (wrap.from === wrap.to) {
            inserts.push({ from: wrap.from, insert: characters + characters });
            continue;
        }
        inserts.push(
            { from: wrap.from, insert: characters },
            { from: wrap.to, insert: characters },
        );
        for (const pair of wrap.merged) {
            remove(pair.open);
            remove(pair.close);
        }
    }
    return [...specs.values(), ...inserts];
};

/**
 * Joins the targets of one block that overlap or touch. An empty target (a cursor where a pair
 * goes in empty) joins an equal one, or a target it lies inside or at the edge of.
 */
const joinTargets = (adds: { steps: Step[]; target: Span }[]) => {
    const key = (add: { steps: Step[] }) => add.steps[0]?.part.block?.from ?? -1;
    const sorted = [...adds].sort(
        (a, b) => key(a) - key(b) || a.target.from - b.target.from || b.target.to - a.target.to,
    );
    const joined: { steps: Step[]; target: Span }[] = [];
    for (const add of sorted) {
        const last = joined.at(-1);
        const { from, to } = add.target;
        const joins =
            last &&
            key(last) === key(add) &&
            (last.target.from === last.target.to
                ? last.target.from === from && last.target.to === to
                : from === to
                  ? last.target.from <= from && from <= last.target.to
                  : from <= last.target.to);
        if (last && joins) {
            last.target = { from: last.target.from, to: Math.max(last.target.to, add.target.to) };
            last.steps.push(...add.steps);
        } else {
            joined.push({ steps: [...add.steps], target: add.target });
        }
    }
    return joined;
};

/** Maps a position through changes like `ChangeSet.mapPos`. */
type PositionMap = (position: number, assoc?: number) => number;

/** The range a toggled selection range becomes: from its first part's result to its last's. */
const plannedRange = (
    state: EditorState,
    range: SelectionRange,
    steps: Step[],
    map: PositionMap,
    characters: string,
): SelectionRange => {
    const spans = steps.map((step) => stepResult(state, step, map, characters));
    const first = spans[0];
    const last = spans.at(-1);
    if (!first || !last) return EditorSelection.range(map(range.anchor, -1), map(range.head, -1));
    return EditorSelection.range(first.from, last.to);
};

/** Where a part of a range ends up. */
const stepResult = (state: EditorState, step: Step, map: PositionMap, characters: string): Span => {
    const { part, remove, keep, add } = step;
    if (remove) {
        // An empty pair (or one holding only other markers) keeps the cursor where it was, so
        // typing continues inside the remaining markers instead of replacing them.
        if (
            part.from === part.to &&
            !hasWordCharacter(state.sliceDoc(remove.open.to, remove.close.from))
        ) {
            const cursor = map(part.from, -1);
            return { from: cursor, to: cursor };
        }
        return { from: map(remove.open.to, 1), to: map(remove.close.from, -1) };
    }
    if (keep) return { from: map(keep.open.from, -1), to: map(keep.close.to, 1) };
    if (add && add.from === add.to) {
        const cursor = map(add.from, -1) + characters.length;
        return { from: cursor, to: cursor };
    }
    if (add) return { from: map(add.from, -1), to: map(add.to, 1) };
    return { from: map(part.from), to: map(part.to) };
};

const findPair = (state: EditorState, tree: Tree, part: Part, characters: string): Pair | null =>
    (part.from === part.to ? findEmptyPair(state, tree, part.from, characters) : null) ??
    (isMarkdownMarker(characters)
        ? findSyntaxPair(state, tree, part, characters)
        : findTextPair(state, part, characters));

/**
 * Reads the run of marker characters around a collapsed cursor as nested empty pairs, as the
 * toolbar leaves them (`**~~|~~**`). The run must mirror itself around the cursor, and what lies
 * just outside it must mirror too, so a cursor between the stars of a closing marker
 * (`**foo*|*`) doesn't count.
 */
const findEmptyPair = (
    state: EditorState,
    tree: Tree,
    cursor: number,
    characters: string,
): Pair | null => {
    if (!isMarkdownMarker(characters)) return null;
    let size = 0;
    while (
        isMarkerCharacter(charAt(state, cursor - size - 1)) &&
        charAt(state, cursor - size - 1) === charAt(state, cursor + size)
    ) {
        size++;
    }
    if (size === 0) return null;
    const outsideBefore = charAt(state, cursor - size - 1);
    const outsideAfter = charAt(state, cursor + size);
    if (isMarkerCharacter(outsideBefore) || isMarkerCharacter(outsideAfter)) return null;
    if (!isMirrored(charBefore(state, cursor - size), charAfter(state, cursor + size))) {
        if (!atContentEdge(state, cursor - size, -1) || !atContentEdge(state, cursor + size, 1)) {
            return null;
        }
    }

    // Walk the layers from the cursor outwards; a run of three stars holds bold and italic.
    let inner = cursor;
    while (inner > cursor - size) {
        const char = charAt(state, inner - 1);
        let group = 0;
        while (inner - group > cursor - size && charAt(state, inner - group - 1) === char) group++;
        const lengths =
            char === "*" || char === "_" ? ({ 1: [1], 2: [2], 3: [1, 2] }[group] ?? []) : [group];
        for (const length of lengths) {
            if (char.repeat(length) === characters) {
                const mirror = cursor + (cursor - inner);
                return {
                    open: { from: inner - length, to: inner },
                    close: { from: mirror, to: mirror + length },
                };
            }
        }
        inner -= group;
    }
    return null;
};

/**
 * A side of an empty pair that ends its block's content: whitespace or the line's edge, a table
 * pipe, or (before it) nothing but block markers on the line (`>**|**`, `-**|**`). The toolbar's
 * pair there reads as one (R3h), though the characters around it don't mirror.
 */
const atContentEdge = (state: EditorState, position: number, side: -1 | 1): boolean => {
    const char = side < 0 ? charBefore(state, position) : charAfter(state, position);
    if (isSpace(char) || char === "|") return true;
    if (side > 0) return false;
    const line = state.doc.lineAt(position);
    return /^(?:[ \t]*(?:>|[-+*]|\d{1,9}[.)]))*[ \t]*$/.test(state.sliceDoc(line.from, position));
};

/**
 * Finds the parsed span styled with these markers that holds the part: the innermost one that
 * holds it as it is, else the innermost one that holds it moved past edge markers. A selection
 * of a whole span then reads that span and not one nested just inside its markers.
 */
const findSyntaxPair = (
    state: EditorState,
    tree: Tree,
    part: Part,
    characters: string,
): Pair | null => {
    const positions = selectionVariants(state, part);
    const found: { pair: Pair; rank: number; size: number }[] = [];
    tree.iterate({
        from: Math.min(...positions.map(([from]) => from)),
        to: Math.max(...positions.map(([, to]) => to)),
        enter: (ref) => {
            const pair = stylePair(state, ref.node, characters);
            if (!pair) return;
            const rank = positions.findIndex(([from, to]) => ref.from <= from && to <= ref.to);
            if (rank !== -1) found.push({ pair, rank: Math.min(rank, 1), size: ref.to - ref.from });
        },
    });
    found.sort((a, b) => a.rank - b.rank || a.size - b.size);
    return found[0]?.pair ?? null;
};

/**
 * The selection, plus the selection moved past the marker characters at its edges. A cursor in
 * front of `***foo***` stands in both the italic and the bold span.
 */
const selectionVariants = (state: EditorState, range: Span): [number, number][] => {
    const variants: [number, number][] = [[range.from, range.to]];
    let { from, to } = range;
    if (from === to) {
        while (isMarkerCharacter(charAt(state, to))) to++;
        variants.push([to, to]);
        while (from > 0 && isMarkerCharacter(charAt(state, from - 1))) from--;
        variants.push([from, from]);
        return variants;
    }
    while (from < to && isMarkerCharacter(charAt(state, from))) from++;
    while (to > from && isMarkerCharacter(charAt(state, to - 1))) to--;
    if (from < to) variants.push([from, to]);
    return variants;
};

/**
 * Matches markers the parser doesn't know (`==`) as the nearest pair around the part on its
 * line. The markers themselves count as inside, so `|==a==` reads as marked.
 */
const findTextPair = (state: EditorState, part: Part, characters: string): Pair | null => {
    const line = state.doc.lineAt(part.from);
    if (part.to > line.to) return null;
    const text = line.text;
    const length = characters.length;
    const from = part.from - line.from;
    const to = part.to - line.from;
    let open = text.lastIndexOf(characters, from);
    while (open !== -1) {
        const close = text.indexOf(characters, Math.max(open + length, to - length));
        const content = close === -1 ? "" : text.slice(open + length, close);
        if (content !== "" && !/^\s|\s$/.test(content)) {
            return {
                open: { from: line.from + open, to: line.from + open + length },
                close: { from: line.from + close, to: line.from + close + length },
            };
        }
        open = open > 0 ? text.lastIndexOf(characters, open - 1) : -1;
    }
    return null;
};
