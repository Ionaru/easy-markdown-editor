import { isolateHistory } from "@codemirror/commands";
import { markdownLanguage } from "@codemirror/lang-markdown";
import {
    type ChangeSet,
    EditorSelection,
    EditorState,
    type SelectionRange,
    type Text,
} from "@codemirror/state";
import { EditorView } from "@codemirror/view";

import {
    blockText,
    CONTAINER_MARKS,
    contentAround,
    eachPart,
    indentedPast,
    isBlank,
    isBlockNode,
    isBlockPrefix,
    isStarRule,
    isThematicBreak,
    lineContentStart,
    parseStart,
    type Part,
    readFromInsideLine,
    readingTreeFor,
    treeFor,
} from "./markdown-blocks.js";
import {
    atomAround,
    backslashesBefore,
    cached,
    charAfter,
    charAt,
    charBefore,
    type Edit,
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
    sliceEdited,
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
    emptyRun,
    findTarget,
    keepsStrays,
    mirroredRun,
    onceTyped,
    opensFence,
    pairCuts,
    planWrap,
    surroundsEmpty,
    type Wrap,
    wrapRenders,
    wrapTarget,
} from "./pair-target.js";

export interface InlineStyleMatch {
    from: number;
    to: number;
    content: string;
}

/** What toggling does to one part: remove the pair it sits in, keep it, or add one; or nothing. */
interface Step {
    part: Part;
    remove: Pair | null;
    keep: Pair | null;
    add: Wrap | null;
}

/**
 * Finds the inline style around the selection, or `null` without one. A selection across several
 * blocks matches when every block's part of it does, leaving out parts that can't take the style
 * (a paragraph of one backslash); reading costs time linear in the number of parts, and stops at
 * the first part outside the style.
 */
export const findInlineStyle = (
    editor: EditorView,
    characters: string,
): InlineStyleMatch | null => {
    const { state } = editor;
    const range = madeStart(state, characters) ?? state.selection.main;
    const tree = readingTreeFor(state, range);
    if (!tree) return null;
    let pair: Pair | null = null;
    let outside = false as boolean;
    eachPart(state, tree, range, characters, (part) => {
        const own = findPair(state, tree, part, characters);
        pair ??= own;
        if (own) return true;
        outside = !isBarePart(state, tree, range, part, characters);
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
): boolean => {
    const { block } = part;
    if (!block || (block.from <= range.from && range.to <= block.to)) return false;
    if (range.to - range.from > BARE_READ || block.to - block.from > BARE_READ) return false;
    return newPair(state, tree, part, characters, true) === null;
};

/**
 * The selections toggles left active, by document, with the markers they toggled and a point in
 * the content of the selection's first pair: until the document or the selection changes,
 * it reads as the toggle left it. The parser may never get to the end of a large
 * selection (CodeMirror parses up to 100000 characters past the viewport), and reading every part
 * of one costs too much for every update even where it has.
 */
const made = new WeakMap<Text, { selection: EditorSelection; characters: string; at: number }>();

/** A selection longer than this that a toggle left active reads its first pair only. */
const MADE_READ = 2000;

/**
 * Where to read a large selection a toggle left active, still as it left it (`made`): its first
 * pair, which every part being in one or unable to take one makes the selection's, read at a
 * point in it.
 */
const madeStart = (state: EditorState, characters: string): Span | null => {
    const range = state.selection.main;
    const toggled = made.get(state.doc);
    if (range.to - range.from <= MADE_READ || toggled?.characters !== characters) return null;
    if (!toggled.selection.eq(state.selection)) return null;
    return { from: toggled.at, to: toggled.at };
};

/**
 * Toggles an inline style, such as bold or inline code, on the selection. Only the main selection is
 * toggled: the editor doesn't support several.
 */
export const toggleInlineStyle = (editor: EditorView, characters: string) => {
    const { state } = editor;
    const range = state.selection.main;
    const steps = planSteps(state, range, characters);
    const changes = state.changes(steps.edits);
    const toggled = toggledRange(range, steps.steps, changes);
    // Its own undo step, never joined with typing or another command just before it.
    editor.dispatch({
        changes,
        selection: state.selection.map(changes).replaceRange(toggled),
        annotations: isolateHistory.of("full"),
    });
    const { doc, selection } = editor.state;
    // Where every part that can take a pair ends up in one, some of them new ones, a point in the
    // first one's content: past the new opener (and an escape put in with it), or the kept one.
    const first = steps.steps.find((step) => step.add || step.keep);
    if (first && steps.steps.some((step) => step.add)) {
        const at = first.keep
            ? changes.mapPos(first.keep.open.to, -1)
            : changes.mapPos(first.add?.from ?? first.part.from, 1);
        made.set(doc, { selection, characters, at });
    } else {
        made.delete(doc);
    }
    editor.focus();
};

/**
 * Plans a toggle of a range, and its edits. When every part sits in a pair, all of them come off;
 * otherwise the parts without one get a new pair and the others stay. Each part has a block of its
 * own, so no part's change touches another's. In a selection across several blocks, a part
 * that can't take a pair changes nothing and doesn't keep the others from coming off. Code blocks
 * give no parts, so a selection in one is left alone.
 */
const planSteps = (
    state: EditorState,
    range: Span,
    characters: string,
): { steps: Step[]; edits: Edit[] } => {
    const tree = treeFor(state, range, 20);
    const read: { part: Part; pair: Pair | null }[] = [];
    eachPart(state, tree, range, characters, (part) => {
        read.push({ part, pair: findPair(state, tree, part, characters) });
        return true;
    });
    const several = read.length > 1;
    const adds = read.map(({ part, pair }) =>
        pair ? null : newPair(state, tree, part, characters, several),
    );
    const adding = adds.some((add) => add !== null);
    const steps = read.map(({ part, pair }, index) => ({
        part,
        remove: adding ? null : pair,
        keep: adding ? pair : null,
        add: adds[index] ?? null,
    }));
    const edits = adding
        ? adds.flatMap((add) => (add ? wrapEdits(add) : []))
        : removalEdits(state, tree, steps, characters);
    return { steps, edits };
};

/**
 * The pair a part outside the style gets, or null rather than one that never reads: an empty one,
 * or one no wrap of the target lets parse. In a selection of `several` parts, one with
 * nothing to wrap (a lone backslash) gets no empty pair.
 */
const newPair = (
    state: EditorState,
    tree: Tree,
    part: Part,
    characters: string,
    several: boolean,
): Wrap | null => {
    const { block } = part;
    if (!block) {
        const at = part.from;
        const marker = outsideMarker(state, tree, at, characters);
        if (marker === null || !emptyPairReads(state, tree, null, at, marker)) return null;
        return { from: at, to: at, marker, pad: false, merged: [], escapes: [] };
    }
    const target = pairTarget(state, tree, part, block, characters);
    const empty = target.from === target.to;
    if (empty && several) return null;
    const wrap = wrapOf(state, tree, block, target, characters);
    if (wrap.unread) return null;
    return empty && !emptyPairReads(state, tree, block, target.from, wrap.marker) ? null : wrap;
};

/**
 * The pair around a target: the plain wrap when it parses and leaves the stray markers touching it
 * text (`keepsStrays`), else the wider or escaped one `wrapTarget` picks.
 */
const wrapOf = (
    state: EditorState,
    tree: Tree,
    block: Span,
    target: Span,
    characters: string,
): Wrap =>
    cached(state, tree, `wrap ${characters} ${block.from} ${target.from}-${target.to}`, () => {
        const plain = planWrap(state, tree, block, target, characters);
        const holds =
            (plain.from === plain.to || wrapRenders(state, block, plain, characters)) &&
            keepsStrays(state, tree, block, plain, characters);
        return holds ? plain : wrapTarget(state, tree, block, target, characters);
    });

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
    block: Span,
    characters: string,
): Span => {
    const target = findTarget(state, tree, part);
    if (target.from < target.to) return target;
    const { marker } = wrapOf(state, tree, block, target, characters);
    if (!opensFence(state, block, target.from, marker)) {
        const point = isMirrored(charBefore(state, target.from), charAfter(state, target.from));
        if (point || emptyPairReads(state, tree, block, target.from, marker)) return target;
    }
    const wide = wrapTarget(state, tree, block, target, characters);
    const holds = !wide.unread && wide.from <= target.from && target.to <= wide.to;
    return holds && wide.from < wide.to ? { from: wide.from, to: wide.to } : target;
};

/** The edits a new pair makes: the merged pairs' markers going, its own markers and its escapes. */
const wrapEdits = (wrap: Wrap): Edit[] => {
    const space = wrap.pad ? " " : "";
    return [
        ...wrap.merged.flatMap(pairCuts),
        // The markers first: an escape at the same place goes after them.
        { from: wrap.from, to: wrap.from, insert: wrap.marker + space },
        { from: wrap.to, to: wrap.to, insert: space + wrap.marker },
        ...wrap.escapes.map((at) => ({ from: at, to: at, insert: "\\" })),
    ];
};

/** The edits that take the steps' pairs off, with the escapes that keep the blocks as they are. */
const removalEdits = (
    state: EditorState,
    tree: Tree,
    steps: Step[],
    characters: string,
): Edit[] => {
    const edits: Edit[] = [];
    // The markers removed from pairs with text, by block.
    const removed: { mark: Span; block: Span }[] = [];
    for (const { part, remove } of steps) {
        if (!remove) continue;
        const { block } = part;
        for (const pair of [remove, ...redundantPairs(state, tree, block, remove)]) {
            const marks = removalSpans(state, pair);
            edits.push(...marks.map((mark) => ({ ...mark, insert: "" })));
            if (block && !emptyLayers(state.sliceDoc(pair.open.to, pair.close.from), characters)) {
                removed.push(...marks.map((mark) => ({ mark, block })));
            }
        }
    }
    if (!removed.length) return edits;
    const { escapes, indents } = blockEscapes(state, tree, removed, edits);
    return [
        ...edits,
        ...indents.map((span) => ({ ...span, insert: "" })),
        ...escapes.map((at) => ({ from: at, to: at, insert: "\\" })),
    ];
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
    return !indentedPast(state, block, line, start) && isThematicBreak(pair(start));
};

/** A thematic break of stars or underscores after quote and list markers (`- ** **`, `> __ __`). */
const RULE_LINE = new RegExp(
    String.raw`^${CONTAINER_MARKS}[ \t]*(?:(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$`,
);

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
    const start = scopeStart(state, block, at);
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
 * pair in place, within `PARTNER_REACH` of it.
 */
const readsOutside = (state: EditorState, tree: Tree, at: number, marker: string): boolean => {
    const line = state.doc.lineAt(at);
    // From where the tree shows a parse reads the line as the document does (the block above it,
    // or past a fence that starts further back), else from `PARTNER_REACH` above it, down to
    // the next blank line: the lines below may all join the paragraph (empty list items under it
    // are lazy text).
    const reach = Math.max(0, line.from - PARTNER_REACH);
    const begin = parseStart(state, tree, line.from, reach);
    const from = begin?.from ?? state.doc.lineAt(reach).from;
    // A list item's marker carried into the parse's first line.
    const changes = begin?.carried ?? [];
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

/**
 * The blocks around an offset of a parse: each one's name and how many lines above the offset's
 * it starts, innermost first.
 */
const blocksAt = (text: string, parsed: Tree, offset: number): string => {
    const path: string[] = [];
    for (let node: SyntaxNode | null = parsed.resolveInner(offset, 1); node; node = node.parent) {
        if (!isBlockNode(node.name)) continue;
        path.push(`${node.name}:${text.slice(node.from, offset).split("\n").length}`);
    }
    return path.join(" ");
};

/** How many parses `blockEscapes` keeps. */
const KEPT_PARSES = 4;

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
    // The last few parses: lines near each other read the same text.
    const parses = new Map<string, Tree>();
    const parse = (text: string): Tree => {
        const known = parses.get(text);
        if (known) return known;
        const parsed = markdownLanguage.parser.parse(text);
        const [oldest] = parses.keys();
        if (parses.size >= KEPT_PARSES && oldest !== undefined) parses.delete(oldest);
        parses.set(text, parsed);
        return parsed;
    };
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
        const carried = begin?.carried ?? [];
        const changes = [...carried, ...near(start, last), ...found.slice(since).map(escape)];
        const readWith = (all: Edit[]) => {
            const text = sliceEdited(state, start, last, all);
            const offset = sliceEdited(state, start, at, all).length;
            return { text, blocks: blocksAt(text, parse(text), offset) };
        };
        const read = (more: Edit[]) => readWith([...changes, ...more]);
        const before = readWith(carried).blocks;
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

/**
 * The range a toggled selection becomes: from its first part's result to its last's, in the
 * selection's direction.
 */
const toggledRange = (range: SelectionRange, steps: Step[], changes: ChangeSet): SelectionRange => {
    const first = steps[0];
    const last = steps.at(-1);
    // Toggling off keeps a cursor where it was and a selection over the same text, and so
    // does a toggle that changes nothing.
    if (!first || !last || steps.every((step) => !step.add && !step.keep)) {
        return range.empty
            ? EditorSelection.cursor(changes.mapPos(range.head, -1))
            : EditorSelection.range(
                  changes.mapPos(range.anchor, -1),
                  changes.mapPos(range.head, -1),
              );
    }
    const { from } = stepResult(first, changes);
    const { to } = stepResult(last, changes);
    return range.anchor > range.head
        ? EditorSelection.range(to, from)
        : EditorSelection.range(from, to);
};

/** Where a part of a selection that gains a pair or keeps one ends up. */
const stepResult = ({ part, keep, add }: Step, changes: ChangeSet): Span => {
    if (keep) {
        return { from: changes.mapPos(keep.open.from, -1), to: changes.mapPos(keep.close.to, 1) };
    }
    if (!add) return { from: changes.mapPos(part.from), to: changes.mapPos(part.to) };
    const from = changes.mapPos(add.from, -1);
    if (add.from === add.to) {
        return { from: from + add.marker.length, to: from + add.marker.length };
    }
    // Up to the closing marker: an escape inserted after it stays outside.
    const close = add.marker.length + (add.pad ? 1 : 0);
    return { from, to: changes.mapPos(add.to, -1) + close };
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
 * Where a parse of a block around a position starts: `PARTNER_REACH` before it, in the block and,
 * on a continuation line, after the line's prefix.
 */
const scopeStart = (state: EditorState, block: Span, position: number): number => {
    const start = Math.max(block.from, position - PARTNER_REACH);
    return Math.max(start, lineContentStart(state, block, state.doc.lineAt(start)));
};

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
    const scope = {
        from: scopeStart(state, block, other.from),
        to: Math.min(block.to, other.to + PARTNER_REACH),
    };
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
