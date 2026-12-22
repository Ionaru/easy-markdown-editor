import { isolateHistory } from "@codemirror/commands";
import { markdownLanguage } from "@codemirror/lang-markdown";
import {
    type ChangeSet,
    type ChangeSpec,
    EditorSelection,
    EditorState,
    type SelectionRange,
    type Text,
} from "@codemirror/state";
import { EditorView } from "@codemirror/view";

import {
    contentAround,
    contentLead,
    continuationLead,
    eachPart,
    indentedPast,
    isBlockPrefix,
    isLazyUnderline,
    isStarRule,
    lineContentStart,
    parseStart,
    type Part,
    readFromInsideLine,
    readingTreeFor,
    treeFor,
    underlineAfter,
} from "./markdown-blocks.js";
import {
    atomAround,
    backslashesBefore,
    cached,
    charAfter,
    charAt,
    charBefore,
    hasWordCharacter,
    isMarkdownMarker,
    isMarkerCharacter,
    isMarkerText,
    isMarkNode,
    isMirrored,
    isSpace,
    LITERAL_NODES,
    nestableContent,
    NODE_STYLES,
    type Pair,
    parsedVariant,
    type Span,
    STYLE_NODES,
    styleOf,
    stylePair,
    type SyntaxNode,
    TEXT_PAIR_REACH,
    textPairs,
    type Tree,
} from "./markdown-inline.js";
import {
    emptyCodePair,
    emptyRun,
    findTarget,
    keepsStrays,
    mirroredRun,
    onceTyped,
    opensFence,
    planWrap,
    surroundsEmpty,
    type Wrap,
    wrapsRender,
    wrapTarget,
} from "./pair-target.js";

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
    /** Whether the part can't take a pair, so that it changes nothing. */
    bare: boolean;
}

/**
 * Checks whether the selection matches a formatted block of text. A selection across several
 * blocks matches when every block's part of it does, leaving out parts that can't take the style
 * (a paragraph of one backslash); reading costs time linear in the number of parts, and stops at
 * the first part outside the style.
 */
export const checkBlock = (editor: EditorView, characters: string): BlockMatch | null => {
    const { state } = editor;
    const range = madeStart(state, characters) ?? state.selection.main;
    const tree = readingTreeFor(state, range);
    if (!tree) return null;
    let solo: SoloWraps | null = null;
    let pair: Pair | null = null;
    let outside = false as boolean;
    eachPart(state, tree, range, characters, (part) => {
        const own = findPair(state, tree, part, characters);
        pair ??= own;
        if (own) return true;
        solo ??= soloWraps(state, tree, characters);
        outside = !isBarePart(state, tree, range, part, characters, solo);
        return !outside;
    });
    if (!pair || outside) return null;
    const { open, close } = pair as Pair;
    return {
        from: open.from,
        to: close.to,
        content: state.sliceDoc(open.to, close.from),
    };
};

/** A selection or block longer than this isn't checked for parts that can't take the style. */
const BARE_READ = 4000;

/**
 * Whether a part outside the style, of a selection across several blocks, can't take the style.
 * Such a part doesn't keep the rest of the selection from reading active. Finding out costs a few
 * parses of its block, so a long selection or block isn't checked and reads as outside the style.
 */
const isBarePart = (
    state: EditorState,
    tree: Tree,
    range: Span,
    part: Part,
    characters: string,
    solo: SoloWraps,
): boolean => {
    const { block } = part;
    if (!block || (block.from <= range.from && range.to <= block.to)) return false;
    if (range.to - range.from > BARE_READ || block.to - block.from > BARE_READ) return false;
    const target = pairTarget(state, tree, part, characters, solo);
    return target.from === target.to || solo.wrapOf(block, target).unread === true;
};

/**
 * The selections toggles left active, by document, with the markers they toggled and a point in
 * the content of the main range's first pair: until the document or the selection changes,
 * the main range reads as the toggle left it. The parser may never get to the end of a large
 * selection (CodeMirror parses up to 100000 characters past the viewport), and reading every part
 * of one costs too much for every update even where it has.
 */
const made = new WeakMap<Text, { selection: EditorSelection; characters: string; at: number }>();

/** A main range longer than this that a toggle left active reads its first pair only. */
const MADE_READ = 2000;

/**
 * Where to read a large main range a toggle left active, still as it left it (`made`): its first
 * pair, which every part being in one or unable to take one makes the range's, read at a point
 * in it.
 */
const madeStart = (state: EditorState, characters: string): Span | null => {
    const range = state.selection.main;
    const toggled = made.get(state.doc);
    if (range.to - range.from <= MADE_READ || toggled?.characters !== characters) return null;
    if (!toggled.selection.eq(state.selection)) return null;
    return { from: toggled.at, to: toggled.at };
};

/**
 * Toggles a block of text to be formatted. Every selection range is toggled on its own, but
 * ranges that land on the same pair or text change it once.
 */
export const toggleBlock = (editor: EditorView, characters: string) => {
    const { changes, selection, active } = planToggle(editor.state, characters, true);
    // Its own undo step, never joined with typing or another command just before it.
    editor.dispatch({ changes, selection, annotations: isolateHistory.of("full") });
    const { doc } = editor.state;
    if (active === null) made.delete(doc);
    else made.set(doc, { selection: editor.state.selection, characters, at: active });
    editor.focus();
};

/**
 * A toggle's changes, the selection after them, the markers of pairs its new pairs merge, and
 * where every part of the main range that can take a pair ends up in one, some of them new ones,
 * a point in the content of the first one's (`made`); else null.
 */
interface Toggle {
    changes: ChangeSet;
    selection: EditorSelection;
    merged: Span[];
    active: number | null;
}

/**
 * Plans a toggle of the state's selection. With `whole`, a group of ranges whose results merge
 * into one selection range, where a range gets no pair and another a new one, changes
 * nothing unless toggling the group's ranges alone gives a result that reads at every range and
 * a second toggle restores (the merged range reads by the group). Such a group is dropped
 * whole: its ranges get no new pair, keep their pairs and their selections. Dropping a
 * group changes the other ranges' plans, which can merge other results, so the groups are checked
 * again until none is dropped; a new group holding a dropped range is dropped too, since that
 * range changes nothing and the check alone doesn't speak for it.
 */
const planToggle = (state: EditorState, characters: string, whole: boolean): Toggle => {
    const { ranges } = state.selection;
    const tree = treeFor(state, ranges, 20);
    const reads = ranges.map((range) => readParts(state, tree, range, characters, true));
    const solo = soloWraps(state, tree, characters);
    const plan = (dropped: Set<number>) => {
        // Pairs whose removal breaks a new pair stay, with their ranges' groups; each round
        // keeps more pairs, so the rounds end.
        const kept = new Set<string>();
        for (;;) {
            const plans = planRanges(state, tree, reads, kept, solo, characters, dropped);
            const steps = plans.flatMap((range, index) =>
                range.filter(
                    (step) => step.remove || step.keep || !(step.bare || dropped.has(index)),
                ),
            );
            const planned = planChanges(state, tree, steps, characters, solo);
            const more = planned.breaking.filter((key) => !kept.has(key));
            if (!more.length) {
                const changes = state.changes(planned.specs);
                const map = positionMap(changes);
                // A dropped range keeps its selection, mapped.
                const results = ranges.map((range, index) =>
                    plannedRange(range, dropped.has(index) ? [] : (plans[index] ?? []), map),
                );
                const merged = steps.flatMap((step) =>
                    (step.add?.merged ?? []).flatMap(({ open, close }) => [open, close]),
                );
                return { plans, changes, results, merged, map };
            }
            for (const key of more) kept.add(key);
        }
    };
    const dropped = new Set<number>();
    let planned = plan(dropped);
    // Groups that passed the check, by their ranges: the check reads the state alone, so it
    // gives the same answer again.
    const passed = new Set<string>();
    while (whole && ranges.length > 1) {
        // Each round drops at least one more range, so the rounds end.
        let more = false;
        for (const group of mergedGroups(planned.results)) {
            if (group.every((index) => dropped.has(index))) continue;
            const bare = group.some((index) =>
                planned.plans[index]?.some((step) => !step.remove && !step.keep && !step.add),
            );
            const adds = group.some((index) => planned.plans[index]?.some((step) => step.add));
            if (!bare || !adds) continue;
            const key = group.join(",");
            if (!group.some((index) => dropped.has(index))) {
                if (passed.has(key)) continue;
                const alone = state.update({
                    selection: EditorSelection.create(
                        group.map((index) => ranges[index] as SelectionRange),
                    ),
                }).state;
                if (groupRoundTrips(alone, characters)) {
                    passed.add(key);
                    continue;
                }
            }
            for (const index of group) dropped.add(index);
            more = true;
        }
        if (!more) break;
        planned = plan(dropped);
    }
    const main = planned.plans[state.selection.mainIndex] ?? [];
    const first = main.find((step) => step.add || step.keep);
    let active: number | null = null;
    if (first && main.some((step) => step.add) && main.every((step) => !step.remove)) {
        // Past the new opener (and an escape put in with it), or the kept one.
        const at = first.keep?.open.to ?? first.add?.from ?? first.part.from;
        active = planned.map(at, first.keep ? -1 : 1);
    }
    return {
        changes: planned.changes,
        selection: EditorSelection.create(planned.results, state.selection.mainIndex),
        merged: planned.merged,
        active,
    };
};

/**
 * The indexes of the ranges whose results a selection merges into one range (as
 * `EditorSelection.normalized` does: overlapping, or a cursor at the end of a range), for each
 * merged range of two or more.
 */
const mergedGroups = (results: readonly SelectionRange[]): number[][] => {
    const order = results.map((_, index) => index);
    order.sort((a, b) => (results[a]?.from ?? 0) - (results[b]?.from ?? 0));
    const groups: number[][] = [];
    let group: number[] = [];
    let end = -1;
    for (const index of order) {
        const range = results[index];
        if (!range) continue;
        const merges = group.length > 0 && (range.empty ? range.from <= end : range.from < end);
        if (!merges) {
            if (group.length > 1) groups.push(group);
            group = [];
        }
        group.push(index);
        end = merges ? Math.max(end, range.to) : range.to;
    }
    if (group.length > 1) groups.push(group);
    return groups;
};

/**
 * Whether toggling a state's selection gives a result that reads at every range, and toggling
 * that again gives the document back, but for escapes and merged pairs.
 */
const groupRoundTrips = (state: EditorState, characters: string): boolean => {
    const first = planToggle(state, characters, false);
    const toggled = state.update({ changes: first.changes, selection: first.selection }).state;
    const reads = toggled.selection.ranges.every((range) => {
        const tree = readingTreeFor(toggled, range);
        if (!tree) return false;
        const read = readParts(toggled, tree, range, characters, false);
        return read.length > 0 && read.every((part) => part.pair);
    });
    if (!reads) return false;
    // Back to the document, but for the backslashes the new pairs left and the
    // markers of the pairs they merged.
    const second = planToggle(toggled, characters, false);
    const merged = (from: number, to: number) => {
        for (let at = from; at < to; at++) {
            if (!first.merged.some((mark) => mark.from <= at && at < mark.to)) return false;
        }
        return true;
    };
    let restores = true;
    first.changes.compose(second.changes).iterChanges((fromA, toA, _fromB, _toB, inserted) => {
        restores &&= merged(fromA, toA) && /^\\*$/.test(inserted.toString());
    });
    return restores;
};

/** At most this many new pairs in one block are each checked on their own; more share a parse. */
const SOLO_CHECKS = 8;

/** At most this many new pairs of one block go through the last check one by one (`finalPairs`). */
const FINAL_CHECKS = 32;

/** The new pairs a toggle's ranges would get on their own, each checked with one parse. */
interface SoloWraps {
    /** The pair a target gets when its range toggles alone. */
    wrapOf: (block: Span, target: Span) => Wrap;
    /** Whether a pair parses with no other new pair in its block. */
    rendersAlone: (block: Span, wrap: Wrap) => boolean;
}

/**
 * Plans each target's pair as a toggle of its range alone would: the plain wrap when it parses on
 * its own and leaves the stray markers touching it text (`keepsStrays`), else the wider or escaped
 * one `wrapTarget` picks. A cache keeps each target to one plan.
 */
const soloWraps = (state: EditorState, tree: Tree, characters: string): SoloWraps => {
    const wraps = new Map<string, Wrap>();
    const holds = new Map<Wrap, boolean>();
    const rendersAlone = (block: Span, wrap: Wrap): boolean => {
        let alone = holds.get(wrap);
        if (alone === undefined) {
            alone =
                wrap.from === wrap.to ||
                (wrapsRender(state, block, [wrap], characters)[0] ?? false);
            holds.set(wrap, alone);
        }
        return alone;
    };
    const wrapOf = (block: Span, target: Span): Wrap => {
        const key = `${block.from}:${target.from}-${target.to}`;
        let wrap = wraps.get(key);
        if (!wrap) {
            const plain = planWrap(state, tree, block, target, characters);
            wrap =
                rendersAlone(block, plain) && keepsStrays(state, tree, block, plain, characters)
                    ? plain
                    : wrapTarget(state, tree, block, target, characters);
            wraps.set(key, wrap);
        }
        return wrap;
    };
    return { wrapOf, rendersAlone };
};

/** The changes of a toggle, and the pairs whose removal breaks one of its new pairs. */
interface Planned {
    specs: ChangeSpec[];
    breaking: string[];
}

const pairKey = (pair: Pair): string => `${pair.open.from}-${pair.close.to}`;

/** The text a new pair's insertions reach: its markers and its escapes. */
const wrapSpan = (wrap: Wrap): Span => ({
    from: Math.min(wrap.from, ...wrap.escapes),
    to: Math.max(wrap.to, ...wrap.escapes),
});

/**
 * Plans the ranges. Ranges whose changes on their own (the pair a range removes, or the new pair
 * it would get) overlap or touch in one block form a group, which toggles like the
 * parts of one range: when every part sits in a pair, all of them come off; otherwise the parts
 * without one get a new pair and the others stay. A group holding a pair in `kept` (one whose
 * removal would break another range's new pair) keeps its pairs too. Code blocks give no parts,
 * so such a range is left alone. With many new pairs in a block, their targets stand in for the
 * pairs. A range in `dropped` changes nothing: it gets no new pair, so its targets join
 * no group, and its group keeps its pairs.
 */
const planRanges = (
    state: EditorState,
    tree: Tree,
    reads: { part: Part; pair: Pair | null }[][],
    kept: Set<string>,
    solo: SoloWraps,
    characters: string,
    dropped: Set<number>,
): Step[][] => {
    const plans = reads.map((read) =>
        read.map(({ part, pair }) => ({
            part,
            target: pair ? null : pairTarget(state, tree, part, characters, solo),
            remove: pair,
            keep: null as Pair | null,
            add: null,
            bare: false,
        })),
    );
    const group = plans.map((_, index) => index);
    const root = (index: number): number => {
        while (group[index] !== index) index = group[index] ?? index;
        return index;
    };
    // The number of new pairs per block, by the block's start.
    const addsIn = new Map<number, number>();
    for (const step of plans.flat()) {
        const key = step.part.block?.from ?? -1;
        if (!step.remove) addsIn.set(key, (addsIn.get(key) ?? 0) + 1);
    }
    // A part that gets no pair changes nothing, so it joins no group: it doesn't keep
    // another range's pair from coming off. With many new pairs in a block, only the targets
    // that touch a pair coming off are planned to find out.
    const removals = plans.flat().flatMap(({ part, remove }) => {
        if (!remove) return [];
        return [{ key: part.block?.from ?? -1, from: remove.open.from, to: remove.close.to }];
    });
    const getsNothing = (step: Step): boolean => {
        const block = step.part.block;
        const target = step.target;
        if (step.bare) return true;
        if (step.remove || !block || !target) return false;
        if (
            (addsIn.get(block.from) ?? 0) > SOLO_CHECKS &&
            !removals.some((span) => span.key === block.from && gap(span, target) === 0)
        ) {
            return false;
        }
        const wrap = solo.wrapOf(block, target);
        if (wrap.unread) return true;
        return wrap.from === wrap.to && !emptyPairReads(state, tree, block, wrap.from, wrap.marker);
    };
    // In a selection across several blocks, a part with nothing to wrap (a lone backslash) gets no
    // empty pair, and one that can't take a pair doesn't keep the others from coming off.
    for (const steps of plans) {
        if (steps.length < 2) continue;
        for (const step of steps) {
            const { target } = step;
            step.bare = !!target && (target.from === target.to || getsNothing(step));
        }
    }
    const spans = plans.flatMap((steps, index) =>
        steps.flatMap((step) => {
            if (getsNothing(step) || (dropped.has(index) && !step.remove)) return [];
            const block = step.part.block;
            const span = step.remove
                ? { from: step.remove.open.from, to: step.remove.close.to }
                : block && step.target && (addsIn.get(block.from) ?? 0) <= SOLO_CHECKS
                  ? wrapSpan(solo.wrapOf(block, step.target))
                  : (step.target ?? step.part);
            return [{ index, key: step.part.block?.from ?? -1, ...span }];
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
    // A group that adds, holds a dropped range's pair, or holds a pair whose removal would break
    // another range's new pair, keeps its pairs.
    const off = new Set(
        plans.flatMap((steps, index) =>
            steps.some((step) =>
                step.remove
                    ? dropped.has(index) || kept.has(pairKey(step.remove))
                    : !step.bare && !dropped.has(index),
            )
                ? [root(index)]
                : [],
        ),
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

/**
 * The target of a part's new pair. Where the toolbar's empty pair would open a fence
 * (before a lone backslash at a line's start: `~~~~\\ a`), which never reads, the pair goes where
 * the widening of a target that doesn't parse puts it instead, when one parses around the cursor
 * (no pair only when none can). So it does where a lone backslash token left the target
 * empty and the empty pair there doesn't read.
 */
const pairTarget = (
    state: EditorState,
    tree: Tree,
    part: Part,
    characters: string,
    solo: SoloWraps,
): Span => {
    const target = findTarget(state, tree, part);
    const block = part.block;
    if (!block || target.from < target.to) return target;
    const marker = solo.wrapOf(block, target).marker;
    if (!opensFence(state, block, target.from, marker)) {
        const point = isMirrored(charBefore(state, target.from), charAfter(state, target.from));
        if (point || emptyPairReads(state, tree, block, target.from, marker)) return target;
    }
    const wide = wrapTarget(state, tree, block, target, characters);
    const holds = !wide.unread && wide.from <= target.from && target.to <= wide.to;
    return holds && wide.from < wide.to ? { from: wide.from, to: wide.to } : target;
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
 * Each target gets the pair its range would get alone; then each block is parsed once
 * with every new pair in place, and a pair that holds alone but not next to another range's pair
 * joins that range's target. A joined target is widened like a selection's, and
 * the rounds go on until no pair joins. With many new pairs in a block, one parse with the plain
 * pairs in place stands in for the checks alone, and only the pairs that fail there widen. Also
 * returns the removed pairs that would break a new pair.
 */
const planChanges = (
    state: EditorState,
    tree: Tree,
    steps: Step[],
    characters: string,
    solo: SoloWraps,
): Planned => {
    // The number of new pairs per block, by the block's start.
    const addsIn = new Map<number, number>();
    for (const step of steps) {
        if (step.remove || step.keep) continue;
        const key = step.part.block?.from ?? -1;
        addsIn.set(key, (addsIn.get(key) ?? 0) + 1);
    }
    let adds = steps
        .filter((step) => !step.remove && !step.keep)
        .map((step) => ({
            steps: [step],
            target: step.target ?? findTarget(state, tree, step.part),
        }))
        // No pair rather than one that never reads: an empty one, or one no wrap of the
        // target lets parse. Dropped first, so they never join another range's target.
        .filter(({ steps: [step], target }) => {
            const block = step?.part.block ?? null;
            if (target.from === target.to) {
                const wrap = block ? solo.wrapOf(block, target) : null;
                if (wrap?.unread) return false;
                const marker = wrap?.marker ?? outsideMarker(state, tree, target.from, characters);
                return marker !== null && emptyPairReads(state, tree, block, target.from, marker);
            }
            const many = (addsIn.get(block?.from ?? -1) ?? 0) > SOLO_CHECKS;
            return !block || many || !solo.wrapOf(block, target).unread;
        });
    // Every round that goes on joins two targets or more, so the rounds end with every new pair
    // checked; should they not, the last round joins each block's targets into one.
    const rounds = adds.length;
    for (let round = 0; ; round++) {
        adds = joinTargets(round < rounds ? adds : joinBlocks(state, tree, adds));
        // Outside a block, a target keeps its text as it is (an empty code pair takes the run
        // `outsideMarker` picks).
        const wraps: Wrap[] = adds.map((add) => ({
            ...add.target,
            marker:
                add.target.from === add.target.to && !add.steps[0]?.part.block
                    ? (outsideMarker(state, tree, add.target.from, characters) ?? characters)
                    : characters,
            pad: false,
            merged: [],
            escapes: [],
        }));
        let joined = false;
        for (const [key, indexes] of groupByBlock(adds)) {
            const block = adds[indexes[0] ?? 0]?.steps[0]?.part.block;
            if (!block || key < 0) continue;
            const targetOf = (index: number): Span => adds[index]?.target ?? { from: 0, to: 0 };
            let checked = indexes.length === 1;
            if (indexes.length <= SOLO_CHECKS) {
                for (const index of indexes) wraps[index] = solo.wrapOf(block, targetOf(index));
            } else {
                for (const index of indexes) {
                    wraps[index] = planWrap(state, tree, block, targetOf(index), characters);
                }
                const plain = indexes.map((index) => wraps[index] as Wrap);
                const holds = wrapsRender(state, block, plain, characters).map(
                    (holds, at) =>
                        holds && keepsStrays(state, tree, block, plain[at] as Wrap, characters),
                );
                checked = holds.every(Boolean);
                indexes.forEach((index, at) => {
                    if (holds[at] || wraps[index]?.from === wraps[index]?.to) return;
                    wraps[index] = wrapTarget(state, tree, block, targetOf(index), characters);
                });
            }
            if (checked) continue;
            const check = () =>
                wrapsRender(
                    state,
                    block,
                    indexes.map((index) => wraps[index] as Wrap),
                    characters,
                );
            let together = check();
            // A plain pair the shared parse let through only because another pair broke it gets
            // the pair its range would get alone, once.
            const replanned = new Set<number>();
            for (let again = true; again;) {
                again = false;
                indexes.forEach((index, at) => {
                    const wrap = wraps[index];
                    if (together[at] || !wrap || wrap.from === wrap.to || replanned.has(index)) {
                        return;
                    }
                    replanned.add(index);
                    if (solo.rendersAlone(block, wrap)) return;
                    const own = solo.wrapOf(block, targetOf(index));
                    if (own === wrap) return;
                    wraps[index] = own;
                    again = true;
                });
                if (again) together = check();
            }
            indexes.forEach((index, at) => {
                const wrap = wraps[index];
                if (together[at] || !wrap || wrap.from === wrap.to) return;
                if (!solo.rendersAlone(block, wrap)) return;
                // It holds alone, so another range's pair interferes: join the nearest one.
                const others = indexes.filter((other) => other !== index);
                const near = others.sort(
                    (a, b) => gap(adds[a]?.target, wrap) - gap(adds[b]?.target, wrap),
                )[0];
                const add = adds[index];
                const other = near === undefined ? undefined : adds[near];
                if (!add || !other) return;
                // The union is a target like a selection's, so it takes in what it cuts.
                add.target = findTarget(state, tree, {
                    from: Math.min(add.target.from, wrap.from, other.target.from),
                    to: Math.max(add.target.to, wrap.to, other.target.to),
                    block,
                });
                other.target = add.target;
                joined = true;
            });
        }
        adds.forEach((add, index) => {
            for (const step of add.steps) step.add = wraps[index] ?? null;
        });
        const spans = adds.map((add, index) => ({
            steps: add.steps,
            target: wraps[index] ?? add.target,
        }));
        const merged = joinTargets(spans);
        if (!joined && merged.length === spans.length) {
            // A range's own target that no pair can wrap so that it parses stays as it is.
            for (const add of adds) {
                const [step] = add.steps;
                if (add.steps.length === 1 && step?.add?.unread) step.add = null;
            }
            adds = finalPairs(state, tree, adds, characters, solo, steps);
            outsidePairs(state, tree, adds);
            break;
        }
        if (!joined) {
            // Pairs that overlap get one pair around their union, taken as one selection's
            // target.
            const starts = new Set(spans.map(({ steps }) => steps[0]));
            adds = merged.map(({ steps, target }) => {
                const block = steps[0]?.part.block;
                const span = { from: target.from, to: target.to };
                const several = steps.filter((step) => starts.has(step)).length > 1;
                return {
                    steps,
                    target: several && block ? findTarget(state, tree, { ...span, block }) : span,
                };
            });
        }
    }

    const specs = new Map<string, ChangeSpec>();
    const remove = ({ from, to }: Span) => specs.set(`${from}-${to}`, { from, to });
    // The pairs removed, each with the text its removal deletes.
    const cuts = new Map<string, { span: Span; marks: Span[] }>();
    // The markers removed from pairs with text, by block.
    const removed: { mark: Span; block: Span }[] = [];
    for (const step of steps) {
        if (!step.remove || cuts.has(pairKey(step.remove))) continue;
        const block = step.part.block;
        const marks: Span[] = [];
        for (const pair of [step.remove, ...redundantPairs(state, tree, block, step.remove)]) {
            const [open, close] = removalSpans(state, pair);
            remove(open);
            remove(close);
            marks.push(open, close);
            if (block && !emptyLayers(state.sliceDoc(pair.open.to, pair.close.from), characters)) {
                removed.push({ mark: open, block }, { mark: close, block });
            }
        }
        const { open, close } = step.remove;
        cuts.set(pairKey(step.remove), { span: { from: open.from, to: close.to }, marks });
    }
    const inserts: ChangeSpec[] = [];
    // Escapes go last, right before the character they escape (after an empty pair another
    // range puts there), and once when two pairs escape the same character.
    const escapes = new Set<number>();
    const seen = new Set<Wrap>();
    for (const step of steps) {
        const wrap = step.add;
        if (!wrap || seen.has(wrap)) continue;
        seen.add(wrap);
        if (wrap.from === wrap.to) {
            inserts.push({ from: wrap.from, insert: wrap.marker + wrap.marker });
            continue;
        }
        const space = wrap.pad ? " " : "";
        // The markers first: an escape at the same place goes after them.
        inserts.push(
            { from: wrap.from, insert: wrap.marker + space },
            { from: wrap.to, insert: space + wrap.marker },
        );
        for (const at of wrap.escapes) escapes.add(at);
        for (const pair of wrap.merged) {
            remove(pair.open);
            remove(pair.close);
        }
    }
    // The escapes that keep the blocks as the removals leave them.
    let keeping: number[] = [];
    if (removed.length) {
        const edits: Edit[] = [
            ...[...specs.values()].map((spec) => ({ ...(spec as Span), insert: "" })),
            ...inserts.map((spec) => {
                const { from, insert } = spec as { from: number; insert: string };
                return { from, to: from, insert };
            }),
            ...[...escapes].map((at) => ({ from: at, to: at, insert: "\\" })),
        ];
        const kept = blockEscapes(state, tree, removed, edits);
        keeping = kept.escapes;
        for (const at of keeping) escapes.add(at);
        for (const span of kept.indents) remove(span);
    }
    for (const at of escapes) inserts.push({ from: at, insert: "\\" });
    return {
        specs: [...specs.values(), ...inserts],
        breaking: breaking(state, tree, adds, cuts, characters, keeping),
    };
};

/**
 * The last check of a toggle's new pairs, block by block, when they don't all hold together: an
 * empty pair another pair breaks (two empty code pairs of one length pair with each other), or a
 * joined target that no pair can wrap so that it parses, which goes back to its parts' own
 * targets. Left to right, each target then gets its pair (one around the union with the kept
 * pairs it would touch) when that pair holds with the pairs kept so far and breaks none of them;
 * the targets left out get another pass while one adds a pair, and none in the end. An empty
 * code pair takes a length the pairs kept so far don't use. A pair that doesn't fit goes in
 * when it fits with the markers of the pairs other ranges remove (`steps`) gone, as they will be.
 */
const finalPairs = (
    state: EditorState,
    tree: Tree,
    adds: { steps: Step[]; target: Span }[],
    characters: string,
    solo: SoloWraps,
    steps: Step[],
): { steps: Step[]; target: Span }[] => {
    const result: { steps: Step[]; target: Span }[] = [];
    // The text the removals delete, found once.
    let removed: Span[] | null = null;
    const removedIn = (block: Span): Span[] => {
        if (!removed) {
            const pairs = new Map<string, Pair>();
            for (const step of steps) {
                const pair = step.remove;
                if (!pair) continue;
                const redundant = redundantPairs(state, tree, step.part.block, pair);
                for (const each of [pair, ...redundant]) pairs.set(pairKey(each), each);
            }
            removed = [...pairs.values()].flatMap((pair) => removalSpans(state, pair));
        }
        return removed.filter((span) => block.from <= span.from && span.to <= block.to);
    };
    const wrapOf = (add: { steps: Step[] }) => add.steps[0]?.add ?? null;
    for (const [key, indexes] of groupByBlock(adds)) {
        const group = indexes.flatMap((index) => adds[index] ?? []);
        const block = group[0]?.steps[0]?.part.block;
        const unread = group.some((add) => add.steps.length > 1 && wrapOf(add)?.unread);
        if (!block || key < 0 || (!unread && holdTogether(state, block, group, characters))) {
            result.push(...group);
            continue;
        }
        // Each candidate costs two parses of the block: past a limit, a joined target that no
        // pair can wrap gets none and the other pairs stay as they are.
        if (group.length > FINAL_CHECKS) {
            for (const add of group) {
                if (add.steps.length > 1 && wrapOf(add)?.unread) {
                    for (const step of add.steps) step.add = null;
                }
            }
            result.push(...group);
            continue;
        }
        // The parts of a joined target, each with the pair its own target gets, those with the
        // same pair together.
        const split = (add: { steps: Step[] }) => {
            const parts = new Map<string, { entry: { steps: Step[]; target: Span }; wrap: Wrap }>();
            for (const step of add.steps) {
                const wrap = solo.wrapOf(block, step.target ?? findTarget(state, tree, step.part));
                const key = `${wrap.from}-${wrap.to}`;
                const target = { from: wrap.from, to: wrap.to };
                const part = parts.get(key) ?? { entry: { steps: [], target }, wrap };
                part.entry.steps.push(step);
                parts.set(key, part);
            }
            return [...parts.values()];
        };
        // A joined target that no pair can wrap goes back to its parts' own targets.
        const items = group.flatMap((add) => {
            const wrap = wrapOf(add);
            for (const step of add.steps) step.add = null;
            if (add.steps.length > 1 && wrap?.unread) return split(add);
            return wrap ? [{ entry: add, wrap }] : [];
        });
        const entries = [
            ...group.filter((add) => !items.some((item) => item.entry === add)),
            ...items.map((item) => item.entry),
        ];
        const kept: { wrap: Wrap; entries: { steps: Step[]; target: Span }[] }[] = [];
        const keep = (entry: { steps: Step[]; target: Span }, planned: Wrap): boolean => {
            let wrap = planned;
            let members = [entry];
            const touches = (other: { wrap: Wrap }) =>
                gap(wrapSpan(other.wrap), wrapSpan(wrap)) === 0;
            const touching = kept.filter(touches);
            if (touching.length) {
                // Pairs that would touch get one pair around their union.
                members = [entry, ...touching.flatMap((other) => other.entries)];
                const spans = [wrap, ...members.map((member) => member.target)];
                wrap = solo.wrapOf(
                    block,
                    findTarget(state, tree, {
                        from: Math.min(...spans.map((span) => span.from)),
                        to: Math.max(...spans.map((span) => span.to)),
                        block,
                    }),
                );
                if (wrap.unread) return false;
            }
            const rest = kept.filter((other) => !touching.includes(other));
            if (rest.some(touches)) return false;
            const others = rest.map((other) => other.wrap);
            const fitsWith = (candidate: Wrap, strict: boolean, cuts: Span[]): boolean => {
                const before = wrapsRender(state, block, others, characters, false, cuts);
                const after = wrapsRender(
                    state,
                    block,
                    [...others, candidate],
                    characters,
                    false,
                    cuts,
                );
                // An empty pair `emptyPairReads` let in may not hold on its own; it only must
                // not break, nor be broken by, the others.
                if (!after[others.length]) {
                    if (strict) return false;
                    if (wrapsRender(state, block, [candidate], characters, false, cuts)[0]) {
                        return false;
                    }
                }
                return !before.some((holds, index) => holds && !after[index]);
            };
            // A pair that only fits once the other ranges' removals are done goes in too.
            const fits = (candidate: Wrap, strict: boolean): boolean => {
                if (fitsWith(candidate, strict, [])) return true;
                const cuts = removedIn(block);
                return cuts.length > 0 && fitsWith(candidate, strict, cuts);
            };
            if (wrap.from === wrap.to && styleOf(characters) === "code") {
                // An empty code pair takes a run no new pair's marker has; another empty pair
                // may share it (they pair harmlessly around plain text, `emptyHolds`), and when
                // that doesn't hold, a run no other empty pair has either.
                const empties = others.flatMap((other) =>
                    other.from === other.to ? [2 * other.marker.length] : [],
                );
                const plain = others.flatMap((other) =>
                    other.from < other.to ? [other.marker.length] : [],
                );
                const options = [new Set(plain), new Set([...plain, ...empties])];
                const found = options
                    .map((taken) => emptyCodePair(state, tree, block, wrap.from, characters, taken))
                    .find((option) => {
                        const strict = option.marker !== planned.marker;
                        return !option.unread && fits(option, strict);
                    });
                if (!found) return false;
                wrap = found;
            } else if (!fits(wrap, wrap.from < wrap.to)) {
                return false;
            }
            kept.splice(0, kept.length, ...rest, { wrap, entries: members });
            for (const member of members) for (const step of member.steps) step.add = wrap;
            return true;
        };
        // A pair left out may fit once the pairs after it are in, and a joined target that
        // doesn't fit goes back to its parts' own targets, so the passes go on until none adds
        // a pair or splits a target.
        let left = items
            .filter((item) => !item.wrap.unread)
            .sort((a, b) => a.wrap.from - b.wrap.from);
        for (let changed = true; changed;) {
            changed = false;
            const next: typeof left = [];
            for (const item of left) {
                if (keep(item.entry, item.wrap)) {
                    changed = true;
                    continue;
                }
                const parts = item.entry.steps.length > 1 ? split(item.entry) : [];
                if (parts.length < 2) {
                    next.push(item);
                    continue;
                }
                changed = true;
                entries.splice(entries.indexOf(item.entry), 1, ...parts.map((part) => part.entry));
                next.push(...parts.filter((part) => !part.wrap.unread));
            }
            left = next;
        }
        result.push(...entries);
    }
    return result;
};

/** Whether a block's new pairs hold together, each empty one as well as it does on its own. */
const holdTogether = (
    state: EditorState,
    block: Span,
    group: { steps: Step[] }[],
    characters: string,
): boolean => {
    const wraps = [...new Set(group.flatMap((add) => add.steps[0]?.add ?? []))];
    if (wraps.length < 2) return true;
    const holds = wrapsRender(state, block, wraps, characters);
    return wraps.every(
        (wrap, index) =>
            holds[index] ||
            (wrap.from === wrap.to && !wrapsRender(state, block, [wrap], characters)[0]),
    );
};

/**
 * For each new pair that holds without the removals but not with them (a backtick a removed code
 * span leaves closes new code, or a line that the escapes keeping the blocks join to it:
 * `` ` `` above a line that would otherwise start a list item), the removed pair nearest it.
 * Ranges whose changes interact form one group, so those pairs stay. An empty pair outside
 * any block is read with the paragraph its line joins (`` `a`` b` `` above a blank line: without
 * its marks, the freed ```` `` ```` closes the new pair into code).
 */
const breaking = (
    state: EditorState,
    tree: Tree,
    adds: { steps: Step[]; target: Span }[],
    cuts: Map<string, { span: Span; marks: Span[] }>,
    characters: string,
    escapes: number[],
): string[] => {
    const found: string[] = [];
    if (!cuts.size) return found;
    for (const indexes of groupByBlock(adds).values()) {
        const block = adds[indexes[0] ?? 0]?.steps[0]?.part.block;
        if (!block) {
            const marks = [...cuts.values()].flatMap(({ marks }) => marks);
            for (const index of indexes) {
                const wrap = adds[index]?.steps[0]?.add;
                if (!wrap || wrap.from !== wrap.to) continue;
                const cut = marks.map((mark) => ({ ...mark, insert: "" }));
                if (readsOutside(state, tree, wrap.from, wrap.marker, cut)) continue;
                const near = [...cuts].sort(
                    ([, a], [, b]) => gap(a.span, wrap) - gap(b.span, wrap),
                )[0];
                if (near) found.push(near[0]);
            }
            continue;
        }
        const near = [...cuts].filter(
            ([, { span }]) => block.from <= span.from && span.to <= block.to,
        );
        // Targets that share a pair (joined at the last check) count it once.
        const wraps = [...new Set(indexes.flatMap((index) => adds[index]?.steps[0]?.add ?? []))];
        if (!near.length || !wraps.length) continue;
        const before = wrapsRender(state, block, wraps, characters);
        const marks = [
            ...near.flatMap(([, { marks }]) => marks),
            ...escapes
                .filter((at) => block.from <= at && at <= block.to)
                .map((at) => ({ from: at, to: at, insert: "\\" })),
        ];
        const after = wrapsRender(state, block, wraps, characters, false, marks);
        wraps.forEach((wrap, at) => {
            if (!before[at] || after[at]) return;
            near.sort(([, a], [, b]) => gap(a.span, wrap) - gap(b.span, wrap));
            if (near[0]) found.push(near[0][0]);
        });
    }
    return found;
};

/**
 * Whether the toolbar's empty pair at a point reads as one. New star or underscore markers
 * that join a mirrored run of their character must leave a group of at most three, and tildes one
 * of two: a cursor in the middle of `********` gets no italic pair, since 5 + 5 stars never read.
 * Stars after a bare bullet's star must not make the line a thematic break (`*` + `**` gives
 * `*****`), which reads as one, nor may the markers make one with the line's own run of
 * their character, spaces between (`** ` + `*` gives `** **`): only a line that holds nothing but
 * block markers and the pair reads as the pair. Configured marker text must not touch its
 * own characters, which would make a longer run, literal text (`=` + `==` gives `=====`).
 * Nor may the new markers pair with a stray run elsewhere in the block into a span with text,
 * whose marker the cursor then sits in (`__f`=|=` + `_` gives `__f`=__=`, bold), or land in
 * a code span, as an empty pair on a blank line can and configured marker text in a run of
 * backticks can (`` `|` `` + `==`). `marker` is the pair's marker: the configured one, or for
 * code the run `planWrap` picks.
 */
const emptyPairReads = (
    state: EditorState,
    tree: Tree,
    block: Span | null,
    at: number,
    marker: string,
): boolean => {
    if (!block && !readsOutside(state, tree, at, marker)) return false;
    if (!isMarkdownMarker(marker)) {
        const own = (char: string) => char !== "" && marker.includes(char);
        if (own(charBefore(state, at)) || own(charAfter(state, at))) return false;
        // Configured `~`'s pair is a `~~` run, which can close a strikethrough with a stray `~~`
        // (a configured `~` reads that span instead).
        if (parsedVariant(marker) && block && joinsSpan(state, block, at, 0, marker)) return false;
        // Splitting a run of backticks makes code around the pair (`` `==|==` ``).
        const splits = charAt(state, at - 1) === "`" && charAt(state, at) === "`";
        return !splits || !joinsCode(state, at, marker);
    }
    const char = marker[0] ?? "";
    let run = 0;
    while (charAt(state, at - run - 1) === char && charAt(state, at + run) === char) run++;
    if (block && joinsSpan(state, block, at, run, marker)) return false;
    const line = state.doc.lineAt(at);
    if (block && !run && opensFence(state, block, at, marker)) return false;
    if (!/^[*_~]$/.test(char)) return true;
    const text = state.sliceDoc(line.from, at) + marker + marker + state.sliceDoc(at, line.to);
    if (charAt(state, at - run - 1) === "*" && isStarRule(text)) return false;
    if (char !== "~" && block && makesRule(state, block, at, marker)) {
        const before = state.sliceDoc(line.from, at - run);
        if (!isBlockPrefix(before) || state.sliceDoc(at + run, line.to).trim()) return false;
    }
    return run + marker.length <= (char === "~" ? 2 : 3);
};

/**
 * Whether an empty pair at a point makes its line a thematic break of stars or underscores in the
 * block: after the block markers on the block's first line. On a continuation line its text
 * on its own (a list marker there is text, `a\n2. ** **`), when not indented past the block's
 * (`indentedPast`).
 */
const makesRule = (state: EditorState, block: Span, at: number, marker: string): boolean => {
    const line = state.doc.lineAt(at);
    const pair = (start: number) =>
        state.sliceDoc(start, at) + marker + marker + state.sliceDoc(at, line.to);
    if (line.from <= block.from) return RULE_LINE.test(pair(line.from));
    const start = Math.min(at, lineContentStart(state, block, line));
    return !indentedPast(state, block, line, start) && RULE.test(pair(start));
};

/** A thematic break of stars or underscores, after its indentation. */
const RULE = /^(?:(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/;

/** A thematic break of stars or underscores after quote and list markers (`- ** **`, `> __ __`). */
const RULE_LINE =
    /^(?:[ \t]*(?:>|(?:[-+*]|\d{1,9}[.)])(?=[ \t]|$)))*[ \t]*(?:(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/;

/**
 * Whether an empty pair at a point, in the middle of a mirrored run of its character `run` long
 * on each side, parses as a marker of a span with text around the point. Only the block
 * within `PARTNER_REACH` of the point is parsed, and only when it holds the character outside
 * that run, which the new markers could pair with.
 */
const joinsSpan = (
    state: EditorState,
    block: Span,
    at: number,
    run: number,
    marker: string,
): boolean => {
    const char = marker[0] ?? "";
    let start = Math.max(block.from, at - PARTNER_REACH);
    // On a continuation line, the scope starts after the line's prefix.
    if (start > block.from) {
        start = Math.max(start, lineContentStart(state, block, state.doc.lineAt(start)));
    }
    const end = Math.min(block.to, at + PARTNER_REACH);
    if (!state.sliceDoc(start, Math.max(start, at - run)).includes(char)) {
        if (!state.sliceDoc(Math.min(end, at + run), end).includes(char)) return false;
    }
    // The pair goes in the scope's text, whose lines keep the leads they have in the block (and
    // which runs on to the pair after the block's trailing whitespace).
    const scope = { from: start, to: Math.max(end, at) };
    const whole = blockText(state, scope, []);
    const before = blockText(state, scope, [], at).length;
    const text = whole.slice(0, before) + marker + marker + whole.slice(before);
    const parsed = markdownLanguage.parser.parse(text);
    const cursor = before + marker.length;
    return markerAround(EditorState.create({ doc: text }), parsed, cursor);
};

/** Code blocks a blank line under them can continue. */
const CODE_BLOCKS = new Set(["CodeBlock", "FencedCode"]);

/** How many backtick run lengths `outsideMarker` tries past the configured one. */
const OUTSIDE_CODE_TRIES = 4;

/**
 * The marker of the toolbar's empty pair at a point outside any block's content (a blank line, a
 * blank quote line, a bare list marker): the configured one, or for code the shortest run that
 * reads there, since the line may join a paragraph next to it whose runs the pair could
 * close (`a ``b` above a blank line gets ```` ```` ````). Null when none of a few does.
 */
const outsideMarker = (
    state: EditorState,
    tree: Tree,
    at: number,
    characters: string,
): string | null => {
    if (styleOf(characters) !== "code") return characters;
    for (
        let length = characters.length;
        length <= characters.length + OUTSIDE_CODE_TRIES;
        length++
    ) {
        const marker = "`".repeat(length);
        if (readsOutside(state, tree, at, marker)) return marker;
    }
    return null;
};

/**
 * Whether the toolbar's empty pair at a point outside any block's content reads there once it is
 * in place. The line may join a paragraph next to it (a blank line, or a blank quote line
 * under a list item, takes text as a lazy continuation), where the pair could land in a code span
 * or pair with a stray run into a span with text whose marker the cursor sits in, or go on
 * an indented code block above. Joining an HTML block above, or making an indented line
 * code, is the toolbar's empty pair still. The blocks around the line are parsed with the
 * pair in place, within `PARTNER_REACH` of it, and with `edits` (other ranges' changes).
 */
const readsOutside = (
    state: EditorState,
    tree: Tree,
    at: number,
    marker: string,
    edits: Edit[] = [],
): boolean => {
    const line = state.doc.lineAt(at);
    // From where the tree shows a parse reads the line as the document does (the block above it,
    // or past a fence that starts further back), else from `PARTNER_REACH` above it, down to
    // the next blank line: the lines below may all join the paragraph (empty list items under it
    // are lazy text).
    const reach = Math.max(0, line.from - PARTNER_REACH);
    const begin = parseStart(state, tree, line.from, reach);
    const from = begin?.from ?? state.doc.lineAt(reach).from;
    // A list item's marker carried into the parse's first line, then the other ranges' changes.
    const changes = [...(begin?.carried ?? []), ...edits];
    let last = line;
    while (last.number < state.doc.lines && last.to < line.to + PARTNER_REACH) {
        const next = state.doc.line(last.number + 1);
        if (isBlank(next.text)) break;
        last = next;
    }
    const to = last.to;
    const before = sliceEdited(state, from, at, changes);
    const text = before + marker + marker + sliceEdited(state, at, to, changes);
    const parsed = markdownLanguage.parser.parse(text);
    const cursor = before.length + marker.length;
    const start = sliceEdited(state, from, line.from, changes).length;
    for (let node: SyntaxNode | null = parsed.resolveInner(cursor, 1); node; node = node.parent) {
        if (node.name === "InlineCode") return false;
        if (CODE_BLOCKS.has(node.name) && node.from < start) return false;
    }
    return !markerAround(EditorState.create({ doc: text }), parsed, cursor);
};

/** A blank line: only spaces and tabs (a no-break space is text, and its line joins a paragraph). */
const isBlank = (text: string): boolean => /^[ \t]*$/.test(text);

/** A change to the document: `from`..`to` replaced with `insert`. */
type Edit = Span & { insert: string };

/** The document's text from `from` to `to` with the edits in it made, in order of position. */
const sliceEdited = (state: EditorState, from: number, to: number, edits: Edit[]): string => {
    let text = "";
    let at = from;
    for (const edit of [...edits].sort((a, b) => a.from - b.from)) {
        if (edit.from < at || edit.from >= to) continue;
        text += state.sliceDoc(at, edit.from) + edit.insert;
        at = Math.min(to, edit.to);
    }
    return text + state.sliceDoc(at, to);
};

/** The edits a new pair makes: its markers, its escapes and the merged pairs' markers going. */
const wrapEdits = (wrap: Wrap): Edit[] => {
    const space = wrap.pad ? " " : "";
    return [
        { from: wrap.from, to: wrap.from, insert: wrap.marker + space },
        { from: wrap.to, to: wrap.to, insert: space + wrap.marker },
        ...wrap.escapes.map((at) => ({ from: at, to: at, insert: "\\" })),
        ...wrap.merged.flatMap(({ open, close }) => [
            { ...open, insert: "" },
            { ...close, insert: "" },
        ]),
    ];
};

/**
 * Drops the empty pairs outside any block (a blank line's) that don't read once the other ranges'
 * new pairs are in: the line joins the paragraph next to it, where the pair can land in a code
 * span a new pair makes of stray backticks. Empty pairs in a block don't count here:
 * two empty pairs around plain text pair with each other, as the toolbar always left them.
 */
const outsidePairs = (state: EditorState, tree: Tree, adds: { steps: Step[] }[]) => {
    const wraps = new Set<Wrap>();
    for (const { steps } of adds) {
        const wrap = steps[0]?.add;
        if (wrap && steps[0]?.part.block && wrap.from < wrap.to) wraps.add(wrap);
    }
    if (!wraps.size) return;
    const edits = [...wraps].flatMap(wrapEdits);
    for (const { steps } of adds) {
        const wrap = steps[0]?.add;
        if (!wrap || steps[0]?.part.block || wrap.from !== wrap.to) continue;
        if (readsOutside(state, tree, wrap.from, wrap.marker, edits)) continue;
        for (const step of steps) step.add = null;
    }
};

/**
 * Whether an empty pair ends up inside a code span of its paragraph (the lines around it up to a
 * blank line), where it never reads: on a blank line it joins the paragraphs around it
 * into one (`` `\n**\n` ``).
 */
const joinsCode = (state: EditorState, at: number, marker: string): boolean => {
    const line = state.doc.lineAt(at);
    let first = line;
    let last = line;
    for (let number = line.number - 1; number >= 1; number--) {
        const above = state.doc.line(number);
        if (isBlank(above.text) || line.from - above.from > PARTNER_REACH) break;
        first = above;
    }
    for (let number = line.number + 1; number <= state.doc.lines; number++) {
        const below = state.doc.line(number);
        if (isBlank(below.text) || below.to - line.to > PARTNER_REACH) break;
        last = below;
    }
    const before = state.sliceDoc(first.from, at);
    const text = before + marker + marker + state.sliceDoc(at, last.to);
    const parsed = markdownLanguage.parser.parse(text);
    for (
        let node: SyntaxNode | null = parsed.resolveInner(before.length + marker.length, 1);
        node;
        node = node.parent
    ) {
        if (node.name === "InlineCode") return true;
    }
    return false;
};

/** The indexes of the adds per block, by the block's start (-1 for none). */
const groupByBlock = (adds: { steps: Step[] }[]): Map<number, number[]> => {
    const groups = new Map<number, number[]>();
    adds.forEach((add, index) => {
        const key = add.steps[0]?.part.block?.from ?? -1;
        groups.set(key, [...(groups.get(key) ?? []), index]);
    });
    return groups;
};

/** The distance between two spans; 0 when they overlap or touch. */
const gap = (a: Span | undefined, b: Span): number =>
    a ? Math.max(0, a.from - b.to, b.from - a.to) : Number.MAX_SAFE_INTEGER;

/**
 * Whether a pair's content is the toolbar's empty pairs, nested (`~~**|**~~` in `*`):
 * nothing, or marker text mirrored around its middle. Removing a layer of them gives back what
 * the toolbar had, whatever block it forms for now, so it takes no escape.
 */
const emptyLayers = (content: string, characters: string): boolean =>
    content.length % 2 === 0 &&
    Array.from(content).every((char) => isMarkerCharacter(char) || characters.includes(char)) &&
    Array.from(content).reverse().join("") === content;

/** Characters that may start block syntax a removal uncovers, before a cheaper look. */
const BLOCK_START = /^[-+*>#<=_|:~`[\d]/;

/** Nodes of the block structure, which a removal leaves as it is. */
const BLOCK_NODES =
    /^(?:Document|Blockquote|BulletList|OrderedList|ListItem|Paragraph|Task|ATXHeading\d|SetextHeading\d|FencedCode|CodeBlock|HTMLBlock|CommentBlock|ProcessingInstructionBlock|LinkReference|HorizontalRule|Table|TableHeader|TableRow|TableCell)$/;

/**
 * The blocks around an offset of a parse: each one's name and how many lines above the offset's
 * it starts, innermost first.
 */
const blocksAt = (text: string, parsed: Tree, offset: number): string => {
    const path: string[] = [];
    for (let node: SyntaxNode | null = parsed.resolveInner(offset, 1); node; node = node.parent) {
        if (!BLOCK_NODES.test(node.name)) continue;
        path.push(`${node.name}:${text.slice(node.from, offset).split("\n").length}`);
    }
    return path.join(" ");
};

/**
 * Escapes that keep a toggle's removals from changing the blocks. Where a line's text, with
 * a removed marker gone from its start (or from its end, or between), would start or become block
 * syntax it wasn't (a list item, an ATX heading, a quote, a fence, an HTML block, a setext
 * underline, a thematic break, a table's delimiter row, a link definition), the character that
 * starts it gets a backslash, as next to new pairs (`**1. Introduction**` gives
 * `1\. Introduction`; an ordered list's `.` or `)`). Where escaping that one character leaves the
 * rest of its run to read otherwise than the run made literal (`` \``` `` pairing with a later
 * ```` `` ````), every character of the run gets one. The line is read in a parse of the document
 * around it (from `parseStart`, with the toggle's `edits`), as the document reads it, and must
 * then sit in the blocks it sat in. Indentation that a removed code span leaves at a line's start
 * and that makes the line indented code goes (`` `    a` `` gives `a`), since no escape helps
 * there. A line whose text starts with new markers, or that neither keeps, stays as the removal
 * leaves it.
 */
const blockEscapes = (
    state: EditorState,
    tree: Tree,
    removed: { mark: Span; block: Span }[],
    edits: Edit[],
): { escapes: number[]; indents: Span[] } => {
    const found: number[] = [];
    const indents: Span[] = [];
    const lines = new Map<number, Span>();
    for (const { mark, block } of removed) lines.set(state.doc.lineAt(mark.from).from, block);
    // The edits by position, so each line looks at its own (many removals in one toggle).
    const sorted = [...edits].sort((a, b) => a.from - b.from);
    const near = (from: number, to: number): Edit[] => {
        let low = 0;
        let high = sorted.length;
        while (low < high) {
            const middle = (low + high) >> 1;
            if ((sorted[middle]?.from ?? 0) < from) low = middle + 1;
            else high = middle;
        }
        // Edits don't overlap: only the one right before may reach in.
        while (low > 0 && (sorted[low - 1]?.to ?? 0) >= from) low--;
        const out: Edit[] = [];
        for (let index = low; index < sorted.length; index++) {
            const edit = sorted[index] as Edit;
            if (edit.from > to) break;
            if (edit.to >= from) out.push(edit);
        }
        return out;
    };
    const escape = (from: number): Edit => ({ from, to: from, insert: "\\" });
    for (const [from, block] of [...lines].sort(([a], [b]) => a - b)) {
        const line = state.doc.lineAt(from);
        const end = Math.min(line.to, block.to);
        const own = near(line.from, line.to);
        const gone = (at: number) =>
            own.some((edit) => !edit.insert && edit.from <= at && at < edit.to);
        const inserted = (at: number) => own.some((edit) => edit.insert && edit.from === at);
        // The first character the edits leave on the line's text, where nothing new comes first.
        let at = line.from <= block.from ? block.from : lineContentStart(state, block, line);
        const spaces: Span[] = [];
        for (; at < end && !inserted(at); at++) {
            if (gone(at)) continue;
            if (!/[ \t]/.test(charAt(state, at))) break;
            spaces.push({ from: at, to: at + 1 });
        }
        if (at >= end || inserted(at)) continue;
        // On a line that goes on from another, indentation starts no code.
        const indented = line.from <= block.from && spaces.length > 0;
        if (!indented && !BLOCK_START.test(charAt(state, at))) continue;
        // From the start of the top-level block around it where that is within reach (the blocks
        // above don't matter; a table's header row does), on to the block's end within reach (a
        // run's other characters may pair further on)
        let top = tree.resolveInner(block.from, 1);
        while (top.parent && top.parent.name !== "Document") top = top.parent;
        const outer = Math.min(top.from, block.from);
        const reach = Math.max(0, line.from - PARTNER_REACH, state.doc.lineAt(outer).from);
        const begin = parseStart(state, tree, line.from, reach);
        const start = begin?.from ?? state.doc.lineAt(reach).from;
        // and the line after it (a setext heading's underline: `- [x] a\n  ===` holds no task).
        let last = state.doc.lineAt(Math.min(block.to, line.to + PARTNER_REACH)).to;
        if (last < state.doc.length) last = state.doc.lineAt(last + 1).to;
        // The escapes found so far (lines in order) that the parse covers.
        let since = found.length;
        while (since > 0 && (found[since - 1] ?? 0) >= start) since--;
        const changes = [
            ...(begin?.carried ?? []),
            ...near(start, last),
            ...found.slice(since).map(escape),
        ];
        const read = (more: Edit[]) => {
            const all = [...changes, ...more];
            const text = sliceEdited(state, start, last, all);
            const offset = sliceEdited(state, start, at, all).length;
            return { text, blocks: blocksAt(text, markdownLanguage.parser.parse(text), offset) };
        };
        const carried = begin?.carried ?? [];
        const text = sliceEdited(state, start, last, carried);
        const offset = sliceEdited(state, start, at, carried).length;
        const before = blocksAt(text, markdownLanguage.parser.parse(text), offset);
        const plain = read([]).blocks;
        if (plain === before) continue;
        if (indented && plain.startsWith("CodeBlock:")) {
            for (const space of spaces) changes.push({ ...space, insert: "" });
            const bare = read([]).blocks;
            if (bare === before) {
                indents.push(...spaces);
                continue;
            }
        }
        // An ordered list's marker: the `.` or `)` after the digits.
        let first = at;
        while (/\d/.test(charAt(state, first)) && !gone(first)) first++;
        if (first > at && !/[.)]/.test(charAt(state, first))) continue;
        const run = [first];
        const char = charAt(state, first);
        let next = first + 1;
        while (next < end && !gone(next) && charAt(state, next) === char) run.push(next++);
        const one = read([escape(first)]);
        const all = run.length > 1 ? read(run.map(escape)) : one;
        const keeps = (result: typeof one) => result.blocks === before;
        const same = () => otherStyles(one.text, undefined) === otherStyles(all.text, undefined);
        if (keeps(one) && (all === one || !keeps(all) || same())) found.push(first);
        else if (keeps(all)) found.push(...run);
        else continue;
        if (indented && plain.startsWith("CodeBlock:")) indents.push(...spaces);
    }
    return { escapes: found, indents };
};

/**
 * The text a pair's removal deletes: its markers, and for code the space inside each marker that
 * a backtick at the code's edge needs.
 */
const removalSpans = (state: EditorState, pair: Pair): [Span, Span] => {
    const content = state.sliceDoc(pair.open.to, pair.close.from);
    const padded =
        charAt(state, pair.open.from) === "`" &&
        /^ \S/.test(content) &&
        /\S $/.test(content) &&
        (content.charAt(1) === "`" || content.charAt(content.length - 2) === "`");
    if (!padded) return [pair.open, pair.close];
    return [
        { from: pair.open.from, to: pair.open.to + 1 },
        { from: pair.close.from - 1, to: pair.close.to },
    ];
};

/**
 * The same-style pairs right inside a pair being removed whose markers would then touch the
 * markers of an outer pair of that style: they go too, since the outer pair already styles their
 * text. That is when the touching runs would re-pair (`*~~*a*~~*` minus the strikethrough
 * reads as bold), or when both of a pair's markers touch the outer pair's (`**~~**a**~~**` would
 * become `****a****`). A pair touching on one side only and nesting as before stays, as it was
 * there before a toggle wrapped it (`**a* b*`).
 */
const redundantPairs = (state: EditorState, tree: Tree, block: Span | null, pair: Pair): Pair[] => {
    const spanOf = (position: number, side: -1 | 1): SyntaxNode | null => {
        const node = tree.resolveInner(position, side);
        const span = node.parent;
        const mark = side > 0 ? node.from === position : node.to === position;
        return mark && span && NODE_STYLES[span.name] && node !== span ? span : null;
    };
    const found: Pair[] = [];
    const bothSides: Pair[] = [];
    for (const [outside, inside, side] of [
        [pair.open.from, pair.open.to, 1],
        [pair.close.to, pair.close.from, -1],
    ] as const) {
        if (
            charAt(state, outside - (side > 0 ? 1 : 0)) !==
            charAt(state, inside - (side > 0 ? 0 : 1))
        ) {
            continue;
        }
        const outer = spanOf(outside, side > 0 ? -1 : 1);
        const inner = spanOf(inside, side);
        if (!outer || !inner || NODE_STYLES[outer.name] !== NODE_STYLES[inner.name]) continue;
        // The outer pair holds the removed one, and the inner pair lies inside it: a sibling span
        // whose marker only touches the removed pair's (`**a**~~**b**~~`) styles none of its text.
        if (outer.from > pair.open.from || outer.to < pair.close.to) continue;
        if (inner.from < pair.open.to || inner.to > pair.close.from) continue;
        // A span whose content is the marker itself (`_~_` around a configured `~` closer) lies
        // on both sides of it, not inside the pair.
        if (outer.from === inner.from) continue;
        const open = inner.firstChild;
        const close = inner.lastChild;
        if (!open || !close || open.from === close.from) continue;
        const twin = found.find((other) => other.open.from === open.from);
        if (twin) bothSides.push(twin);
        else
            found.push({
                open: { from: open.from, to: open.to },
                close: { from: close.from, to: close.to },
            });
    }
    if (found.length === bothSides.length || !block) return found;
    // Only when they would re-pair: the other styles read the same without them going.
    const node = tree.resolveInner(pair.open.from, 1).parent;
    const removed = node ? NODE_STYLES[node.name] : undefined;
    const before = otherStyles(blockText(state, block, []), removed);
    return otherStyles(blockText(state, block, [pair.open, pair.close]), removed) === before
        ? bothSides
        : found;
};

/**
 * The block's content with some spans cut out, continuation-line prefixes left out (with what
 * `continuationLead` puts in their place), after what `contentLead` puts first, and a setext
 * heading's underline after it (`underlineAfter`). With `until`, only the text before that
 * position (before a lazy underline's escape where it starts the line's text), each line's lead
 * still read from the whole line: where the position falls in that text.
 */
const blockText = (state: EditorState, block: Span, cuts: Span[], until?: number): string => {
    const sorted = [...cuts].sort((a, b) => a.from - b.from);
    const stop = Math.min(block.to, until ?? block.to);
    let text = contentLead(state, block);
    for (let line = state.doc.lineAt(block.from); ; line = state.doc.line(line.number + 1)) {
        let position = lineContentStart(state, block, line);
        const end = Math.min(line.to, stop);
        if (line.from > block.from) text += "\n";
        if (line.from > block.from) text += continuationLead(state, block, line);
        if (until !== undefined && until <= position) return text;
        if (isLazyUnderline(state, block, line)) text += "\\";
        for (const cut of sorted) {
            if (cut.from < position || cut.from > end) continue;
            text += state.sliceDoc(position, cut.from);
            position = cut.to;
        }
        text += state.sliceDoc(position, end);
        if (line.to >= stop) break;
    }
    return until === undefined ? text + underlineAfter(state, block) : text;
};

/** The styled text of a parse, other than one style: each span's style and unmarked text. */
const otherStyles = (text: string, except: string | undefined): string => {
    const found: string[] = [];
    markdownLanguage.parser.parse(text).iterate({
        enter: (ref) => {
            const style = NODE_STYLES[ref.name];
            if (!style || style === except) return;
            const open = ref.node.firstChild;
            const close = ref.node.lastChild;
            if (open && close)
                found.push(`${style}:${text.slice(open.to, close.from).replace(/[*_~`]/g, "")}`);
        },
    });
    return found.sort().join("|");
};

/** Gives every target in a block the union of the block's targets, taking in what it cuts. */
const joinBlocks = (state: EditorState, tree: Tree, adds: { steps: Step[]; target: Span }[]) => {
    const unions = new Map<number, Span>();
    for (const { steps, target } of adds) {
        const key = steps[0]?.part.block?.from ?? -1;
        const union = unions.get(key) ?? target;
        unions.set(key, {
            from: Math.min(union.from, target.from),
            to: Math.max(union.to, target.to),
        });
    }
    return adds.map(({ steps, target }) => {
        const block = steps[0]?.part.block;
        const union = block ? unions.get(block.from) : undefined;
        return {
            steps,
            target: block && union ? findTarget(state, tree, { ...union, block }) : target,
        };
    });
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

/**
 * Maps positions through changes like `ChangeSet.mapPos` does, with a binary search over the
 * changed ranges, so mapping every range of many cursors stays linear in their number.
 */
const positionMap = (changes: ChangeSet): PositionMap => {
    const ranges: [number, number, number, number][] = [];
    changes.iterChangedRanges(
        (fromA, toA, fromB, toB) => ranges.push([fromA, toA, fromB, toB]),
        true,
    );
    return (position, assoc = -1) => {
        let low = 0;
        let high = ranges.length;
        while (low < high) {
            const middle = (low + high) >> 1;
            if ((ranges[middle]?.[1] ?? 0) < position) low = middle + 1;
            else high = middle;
        }
        // A change ending at the position maps it past, unless it inserts there and assoc is -1.
        for (let index = low; index < ranges.length; index++) {
            const [fromA, toA, fromB, toB] = ranges[index] ?? [0, 0, 0, 0];
            if (toA === position && !(fromA === toA && assoc < 0)) continue;
            if (position < fromA) return position + fromB - fromA;
            return position === fromA || assoc < 0 ? fromB : toB;
        }
        const last = ranges.at(-1);
        return last ? position + last[3] - last[1] : position;
    };
};

/**
 * The range a toggled selection range becomes: from its first part's result to its last's, in
 * the range's direction.
 */
const plannedRange = (range: SelectionRange, steps: Step[], map: PositionMap): SelectionRange => {
    // Toggling off keeps a cursor where it was and a selection over the same text, and so
    // does a part that gets no pair.
    if (steps.every((step) => step.remove || (!step.add && !step.keep))) {
        return range.empty
            ? EditorSelection.cursor(map(range.head, -1))
            : EditorSelection.range(map(range.anchor, -1), map(range.head, -1));
    }
    const spans = steps.map((step) => stepResult(step, map));
    const first = spans[0];
    const last = spans.at(-1);
    if (!first || !last) return EditorSelection.range(map(range.anchor, -1), map(range.head, -1));
    return range.anchor > range.head
        ? EditorSelection.range(last.to, first.from)
        : EditorSelection.range(first.from, last.to);
};

/** Where a part of a range that gains a pair or keeps one ends up. */
const stepResult = (step: Step, map: PositionMap): Span => {
    const { part, keep, add } = step;
    if (keep) return { from: map(keep.open.from, -1), to: map(keep.close.to, 1) };
    if (add && add.from === add.to) {
        const cursor = map(add.from, -1) + add.marker.length;
        return { from: cursor, to: cursor };
    }
    if (add) {
        // Up to the closing marker: an escape inserted after it stays outside.
        const close = add.marker.length + (add.pad ? 1 : 0);
        return { from: map(add.from, -1), to: map(add.to, -1) + close };
    }
    return { from: map(part.from), to: map(part.to) };
};

/**
 * The pair a part sits in. A backslash that ends the part stays outside a new pair (a hard break's,
 * or one before another block), so where no pair holds the part, the text before it is read.
 */
const findPair = (state: EditorState, tree: Tree, part: Part, characters: string): Pair | null => {
    const pair = findPairAround(state, tree, part, characters);
    if (pair || backslashesBefore(state, part.to, part.from) % 2 === 0) return pair;
    let to = part.to - 1;
    while (to > part.from && isSpace(charAt(state, to - 1))) to--;
    return to > part.from ? findPairAround(state, tree, { ...part, to }, characters) : null;
};

const findPairAround = (
    state: EditorState,
    tree: Tree,
    part: Part,
    characters: string,
): Pair | null => {
    // A lone backslash takes the toolbar's empty pair before it, and a selection that
    // goes on from the pair's middle over its closer and the backslash (as a toggle across blocks
    // leaves it) reads that pair, as its cursor does.
    const short = part.to - part.from <= 16 && charBefore(state, part.to) === "\\";
    const empty =
        part.from === part.to || short ? findEmptyPair(state, tree, part, characters) : null;
    if (empty && part.from === part.to) return empty;
    if (empty?.open.to === part.from && /^\\+$/.test(state.sliceDoc(empty.close.to, part.to))) {
        return empty;
    }
    if (isMarkdownMarker(characters)) {
        return (
            findSyntaxPair(state, tree, part, characters) ??
            findUnfinishedPair(state, tree, part, characters)
        );
    }
    const text =
        findTextPair(state, tree, part, characters) ??
        findUnfinishedPair(state, tree, part, characters);
    // Strikethrough configured as `~` also reads `~~` spans; the innermost pair wins.
    const variant = parsedVariant(characters);
    const parsed = variant ? findSyntaxPair(state, tree, part, variant, true) : null;
    if (!text || !parsed) return text ?? parsed;
    return parsed.close.to - parsed.open.from < text.close.to - text.open.from ? parsed : text;
};

/**
 * The pair around a cursor after a space, right before the pair's closer (`**some |**`): markdown
 * reads it as text until a letter follows the space, but it is the pair being typed in.
 */
const findUnfinishedPair = (
    state: EditorState,
    tree: Tree,
    part: Part,
    characters: string,
): Pair | null => {
    if (part.from < part.to || !part.block) return null;
    const known = isMarkdownMarker(characters);
    const typed = onceTyped(state, tree, part.block, part.from, known ? undefined : characters);
    if (!typed) return null;
    const { cursor, start } = typed;
    const at = { from: cursor, to: cursor, block: { from: 0, to: typed.state.doc.length } };
    const pair = (known ? findSyntaxPair : findTextPair)(typed.state, typed.tree, at, characters);
    if (!pair || pair.open.to >= cursor || pair.close.from < cursor) return null;
    // Only a pair that the markers right after the cursor close.
    const between = typed.state.sliceDoc(cursor, pair.close.from);
    if (known ? !isMarkerText(between) : between !== "") return null;
    const close = start - 1;
    return {
        open: { from: pair.open.from + start, to: pair.open.to + start },
        close: { from: pair.close.from + close, to: pair.close.to + close },
    };
};

/**
 * Reads the run of marker characters around a collapsed cursor as nested empty pairs, as the
 * toolbar leaves them (`**~~|~~**`). The run must mirror itself around the cursor, with nothing just
 * outside it that makes it other markers (`emptyRun`), so a cursor between the stars of a closing
 * marker (`**foo*|*`) doesn't count. Markup in a code span (or other literal text) is literal, unless
 * the code span holds only markers: the toolbar's empty code pair with others nested in it
 * (`` `*|*` ``). A run that opens or closes a parsed span with a letter or digit in it is that
 * span's marker, not an empty pair; the toolbar's own `**~~*|*~~**` parses as a span without one.
 */
const findEmptyPair = (
    state: EditorState,
    tree: Tree,
    { from: cursor, block }: Part,
    characters: string,
): Pair | null => {
    // Markers the parser doesn't know are plain text to it (`[*]|[*]` may parse as a link), but
    // not inside a code span or other literal text.
    if (!isMarkdownMarker(characters)) {
        if (inLiteral(tree, cursor)) return null;
        // In a marker of a parsed span with text (`~~a\n~|~` closes a strikethrough, which
        // configured `~` reads as its own), that span reads instead.
        if (markerAround(state, tree, cursor)) return null;
        return findEmptyTextPair(state, cursor, characters);
    }
    const atom = atomAround(tree, cursor);
    if (atom && !isMarkerText(state.sliceDoc(atom.from, atom.to))) return null;
    if (markerAround(state, tree, cursor)) return null;
    let size = emptyRun(state, tree, cursor);
    // Before an unfinished pair's closer, the empty pairs are the part that mirrors.
    if (size === 0 && block && onceTyped(state, tree, block, cursor)) {
        size = mirroredRun(state, cursor);
    }
    if (size === 0) return null;

    // Walk the layers from the cursor outwards; a run of three stars holds bold and italic.
    let inner = cursor;
    while (inner > cursor - size) {
        const char = charAt(state, inner - 1);
        let group = 0;
        while (inner - group > cursor - size && charAt(state, inner - group - 1) === char) group++;
        const lengths =
            char === "*" || char === "_" ? ({ 1: [1], 2: [2], 3: [1, 2] }[group] ?? []) : [group];
        for (const length of lengths) {
            if (styleOf(char.repeat(length)) === styleOf(characters)) {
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

/** A position strictly inside a code span or other literal node. */
const inLiteral = (tree: Tree, position: number): boolean => {
    for (let node: SyntaxNode | null = tree.resolveInner(position, 1); node; node = node.parent) {
        if (LITERAL_NODES.has(node.name) && node.from < position && position < node.to) return true;
    }
    return false;
};

/** An empty pair of configured marker text around the cursor (`==|==`). */
const findEmptyTextPair = (state: EditorState, cursor: number, characters: string): Pair | null => {
    const length = characters.length;
    if (state.sliceDoc(cursor - length, cursor) !== characters) return null;
    if (state.sliceDoc(cursor, cursor + length) !== characters) return null;
    const before = charBefore(state, cursor - length);
    const after = charAfter(state, cursor + length);
    const own = (char: string) => char !== "" && characters.includes(char);
    if (own(before) || own(after)) return null;
    // After a space it may also be in an unfinished pair, right before its closer (`**a ==|==**`).
    const unfinished = isSpace(before) && isMarkerCharacter(after);
    if (!unfinished && !surroundsEmpty(state, cursor - length, cursor + length)) return null;
    return {
        open: { from: cursor - length, to: cursor },
        close: { from: cursor, to: cursor + length },
    };
};

/**
 * Finds the parsed span styled with these markers that holds the part: the innermost one that
 * holds it as it is, else the innermost one that holds it moved past edge markers. A selection
 * of a whole span then reads that span and not one nested just inside its markers. Only the
 * ancestors of the part's start can hold it, so the cost doesn't grow with the selection. With
 * `exact`, only spans whose markers are these characters count (`~~`, not Lezer's `~` subscript).
 */
const findSyntaxPair = (
    state: EditorState,
    tree: Tree,
    part: Part,
    characters: string,
    exact = false,
): Pair | null => {
    let best: { pair: Pair; rank: number; size: number } | null = null;
    const variants = selectionVariants(state, part);
    for (const [index, [from, to]] of variants.entries()) {
        const rank = Math.min(index, 1);
        for (const side of from === to ? ([-1, 1] as const) : ([1] as const)) {
            for (
                let node: SyntaxNode | null = tree.resolveInner(from, side);
                node;
                node = node.parent
            ) {
                if (node.from > from || node.to < to) continue;
                const pair = stylePair(state, node, characters);
                const size = node.to - node.from;
                if (
                    pair &&
                    (!exact || state.sliceDoc(pair.open.from, pair.open.to) === characters) &&
                    (!best || rank < best.rank || (rank === best.rank && size < best.size))
                ) {
                    best = { pair, rank, size };
                }
            }
        }
    }
    return best?.pair ?? null;
};

/**
 * The selection, plus the selection moved past the marker characters at its edges. A cursor in
 * front of `***foo***` stands in both the italic and the bold span. With `unescaped`, an escaped
 * character is text, which it doesn't move past.
 */
const selectionVariants = (
    state: EditorState,
    range: Span,
    unescaped = false,
): [number, number][] => {
    const variants: [number, number][] = [[range.from, range.to]];
    const marker = (position: number) =>
        isMarkerCharacter(charAt(state, position)) &&
        !(unescaped && backslashesBefore(state, position, 0) % 2 === 1);
    let { from, to } = range;
    if (from === to) {
        while (marker(to)) to++;
        variants.push([to, to]);
        while (from > 0 && marker(from - 1)) from--;
        variants.push([from, from]);
        return variants;
    }
    while (from < to && marker(from)) from++;
    while (to > from && marker(to - 1)) to--;
    if (from < to) variants.push([from, to]);
    return variants;
};

/**
 * Matches markers the parser doesn't know (`==`) as the innermost pair around the part in its
 * block. The markers themselves count as inside, so `|==a==` reads as marked.
 */
const findTextPair = (
    state: EditorState,
    tree: Tree,
    part: Part,
    characters: string,
): Pair | null => {
    const scope = part.block
        ? { from: Math.min(part.block.from, part.from), to: Math.max(part.block.to, part.to) }
        : state.doc.lineAt(part.from);
    const length = characters.length;
    const opened = !!part.block && readFromInsideLine(state, part.block.from);
    const pairs = textPairs(state, tree, scope, part, characters, opened);
    // The part as it is first, then moved past the marker characters at its edges, the
    // innermost pair that holds it; an escaped character is text, which it doesn't move past.
    let best: [number, number] | null = null;
    for (const [index, [from, to]] of selectionVariants(state, part, true).entries()) {
        // A part with no marker character at its edges moves nowhere.
        if (index > 0 && from === part.from && to === part.to) continue;
        for (const [open, close] of pairs) {
            if (open > from || to > close + length) continue;
            // A longer pair reads as none, wherever the cursor is in it.
            if (close + length - open > TEXT_PAIR_REACH) continue;
            if (!best || close - open < best[1] - best[0]) best = [open, close];
        }
        if (best) break;
    }
    if (!best) return null;
    return {
        open: { from: best[0], to: best[0] + length },
        close: { from: best[1], to: best[1] + length },
    };
};

/**
 * A cursor strictly inside a marker of a parsed span that holds text. Not when that marker took
 * its partner from another span: the toolbar's empty pair inside a bold span (`**a (*|*) b**`)
 * pairs with the bold's opener until something is typed, and stays the empty pair.
 */
const markerAround = (state: EditorState, tree: Tree, position: number): boolean => {
    const node = tree.resolveInner(position, 1);
    const span = node.parent;
    if (!isMarkNode(node, position) || !span) return false;
    const content = nestableContent(span) ?? { from: span.from, to: span.to };
    if (!hasWordCharacter(state.sliceDoc(content.from, content.to))) return false;
    // A parse, so it is kept for the document: every style the toolbar reads on an update shares
    // it.
    return !cached(state, tree, `partner ${span.from} ${node.from}`, () =>
        takesPartner(state, span, node),
    );
};

/** How far around a marker the check for its partner parses the block, in characters. */
const PARTNER_REACH = 4000;

/**
 * The span's other marker, whole, still opens or closes a span once this marker is gone (a
 * marker that keeps only a part, `(*|*(` + `x(*=**` where the closer's star goes to an italic,
 * took no partner, and its span reads). The parse covers
 * the block within `PARTNER_REACH` of the other marker, so a long paragraph costs no more than a
 * short one; a partner further away than that doesn't count.
 */
const takesPartner = (state: EditorState, span: SyntaxNode, mark: SyntaxNode): boolean => {
    const other = span.firstChild?.from === mark.from ? span.lastChild : span.firstChild;
    const block = contentAround(state, span);
    if (!other || !block) return false;
    let from = Math.max(block.from, other.from - PARTNER_REACH);
    // On a continuation line, the scope starts after the line's prefix.
    if (from > block.from) {
        from = Math.max(from, lineContentStart(state, block, state.doc.lineAt(from)));
    }
    const scope = { from, to: Math.min(block.to, other.to + PARTNER_REACH) };
    const cut = { from: mark.from, to: mark.to };
    const offset = blockText(state, scope, [cut], other.from).length;
    const text = blockText(state, scope, [cut]);
    const found = markdownLanguage.parser.parse(text).resolveInner(offset, 1);
    const parent = found.parent;
    return (
        found.from === offset &&
        found.to - found.from === other.to - other.from &&
        parent !== null &&
        STYLE_NODES.has(parent.name) &&
        (parent.firstChild?.from === offset || parent.lastChild?.from === offset) &&
        parent.firstChild?.from !== parent.lastChild?.from
    );
};
