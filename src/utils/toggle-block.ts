import { ensureSyntaxTree, language, syntaxTree } from "@codemirror/language";
import { EditorSelection, EditorState, type SelectionRange } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

export interface BlockMatch {
    from: number;
    to: number;
    content: string;
}

interface Span {
    from: number;
    to: number;
}

interface Pair {
    open: Span;
    close: Span;
}

type Tree = ReturnType<typeof syntaxTree>;
type SyntaxNode = ReturnType<Tree["resolve"]>;

/**
 * Checks whether the selection matches a formatted block of text.
 */
export const checkBlock = (editor: EditorView, characters: string): BlockMatch | null => {
    const { state } = editor;
    // Reads whatever part of the document is parsed: this runs on every update, and the parser
    // sends another update when it gets further.
    const pair = findPair(state, syntaxTree(state), state.selection.main, characters);
    if (!pair) return null;
    return {
        from: pair.open.from,
        to: pair.close.to,
        content: state.sliceDoc(pair.open.to, pair.close.from),
    };
};

/**
 * Toggles a block of text to be formatted. Every selection range is toggled on its own.
 */
export const toggleBlock = (editor: EditorView, characters: string) => {
    const { state } = editor;
    const end = state.doc.lineAt(state.selection.ranges.at(-1)?.to ?? 0).to;
    const tree = ensureSyntaxTree(state, end, 200) ?? syntaxTree(state);
    editor.dispatch(
        state.changeByRange((range) => {
            const pair = findPair(state, tree, range, characters);
            if (pair) return removePair(state, range, pair);
            return addPair(state, tree, range, characters);
        }),
    );
    editor.focus();
};

const removePair = (state: EditorState, range: SelectionRange, pair: Pair) => {
    const openLength = pair.open.to - pair.open.from;
    const content = state.sliceDoc(pair.open.to, pair.close.from);
    const changes = [
        { from: pair.open.from, to: pair.open.to },
        { from: pair.close.from, to: pair.close.to },
    ];
    // An empty pair (or one holding only other markers) keeps the cursor where it was, so typing
    // continues inside the remaining markers instead of replacing them.
    if (range.empty && !hasWordCharacter(content)) {
        const cursor = state.changes(changes).mapPos(range.from, -1);
        return { changes, range: EditorSelection.cursor(cursor) };
    }
    return {
        changes,
        range: EditorSelection.range(pair.open.from, pair.close.from - openLength),
    };
};

const addPair = (state: EditorState, tree: Tree, range: SelectionRange, characters: string) => {
    const target = findTarget(state, tree, range);
    if (target.from === target.to) {
        return {
            changes: [{ from: target.from, insert: characters + characters }],
            range: EditorSelection.cursor(target.from + characters.length),
        };
    }
    const wrap = wrapTarget(state, tree, target, characters);
    const removed = wrap.merged.reduce((sum, pair) => sum + (pair.open.to - pair.open.from) * 2, 0);
    return {
        changes: [
            { from: wrap.from, insert: characters },
            ...wrap.merged.flatMap(({ open, close }) => [open, close]),
            { from: wrap.to, insert: characters },
        ],
        range: EditorSelection.range(wrap.from, wrap.to + characters.length * 2 - removed),
    };
};

/**
 * Picks how a new pair goes around the target so that it parses as one span. When the plain wrap
 * doesn't parse, the target first takes in the span whose markers its new markers would touch,
 * since CommonMark reads touching markers of one character as one run (italic on the code in
 * `` **a**`b` `` gives `` ***a**`b`* ``), then grows to the whitespace-delimited token (`*(*a)`
 * can't parse, `*(a)*` can). At each step, pairs of the same style inside the target make way for
 * the new one when nesting can't parse, since it already gives their text the style
 * (`~~(~~*a*~~)~~` becomes `~~(*a*)~~`).
 */
const wrapTarget = (
    state: EditorState,
    tree: Tree,
    target: Span,
    characters: string,
): Span & { merged: Pair[] } => {
    const options = [
        target,
        widenOverNeighbours(state, tree, target, characters),
        widenToToken(state, tree, target),
    ];
    for (const option of options) {
        if (wrapRenders(state, option, characters, [])) return { ...option, merged: [] };
        const inner = innerPairs(state, tree, option, characters);
        if (inner.length > 0 && wrapRenders(state, option, characters, inner)) {
            return { ...option, merged: inner };
        }
    }
    return { ...target, merged: [] };
};

/** Characters that markdown's inline styles are made of. */
const MARKER_CHARACTERS = new Set(["*", "_", "~", "`", "^"]);
const isMarkerCharacter = (char: string): boolean => MARKER_CHARACTERS.has(char);
const isWordCharacter = (char: string): boolean => /[\p{L}\p{N}]/u.test(char);
const hasWordCharacter = (text: string): boolean => /[\p{L}\p{N}]/u.test(text);
const isSpace = (char: string): boolean => char === "" || /\s/.test(char);

/** Markers the markdown parser knows as inline styles. Others are matched as plain text. */
const isMarkdownMarker = (characters: string): boolean =>
    /^(\*{1,2}|_{1,2}|~{1,2}|`+|\^)$/.test(characters);

const findPair = (
    state: EditorState,
    tree: Tree,
    range: SelectionRange,
    characters: string,
): Pair | null =>
    (range.empty ? findEmptyStructurePair(state, range.from, characters) : null) ??
    (isMarkdownMarker(characters)
        ? findSyntaxPair(state, tree, range, characters)
        : findTextPair(state, range, characters));

const BRACKETS: Record<string, string> = { "(": ")", "[": "]", "{": "}", "<": ">" };

/** Two characters mirror each other around a cursor: the same punctuation, or a bracket pair. */
const isMirrored = (before: string, after: string): boolean => {
    if (isWordCharacter(before) || isWordCharacter(after)) return false;
    if (isSpace(before) && isSpace(after)) return true;
    return before === after || BRACKETS[before] === after;
};

/**
 * Reads the run of marker characters around a collapsed cursor as nested empty pairs, as the
 * toolbar leaves them (`**~~|~~**`). The run must mirror itself around the cursor, and what lies
 * just outside it must mirror too, so a cursor between the stars of a closing marker
 * (`**foo*|*`) doesn't count.
 */
const findEmptyStructurePair = (
    state: EditorState,
    cursor: number,
    characters: string,
): Pair | null => {
    const charAt = (position: number): string =>
        position < 0 ? "" : state.sliceDoc(position, position + 1);
    let size = 0;
    while (
        isMarkerCharacter(charAt(cursor - size - 1)) &&
        charAt(cursor - size - 1) === charAt(cursor + size)
    ) {
        size++;
    }
    if (size === 0) return null;
    if (isMarkerCharacter(charAt(cursor - size - 1)) || isMarkerCharacter(charAt(cursor + size))) {
        return null;
    }
    if (!isMirrored(charAt(cursor - size - 1), charAt(cursor + size))) return null;

    // Walk the layers from the cursor outwards; a run of three stars holds bold and italic.
    let inner = cursor;
    while (inner > cursor - size) {
        const char = charAt(inner - 1);
        let group = 0;
        while (inner - group > cursor - size && charAt(inner - group - 1) === char) group++;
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

const STYLE_NODES = new Set([
    "Emphasis",
    "StrongEmphasis",
    "Strikethrough",
    "Subscript",
    "Superscript",
    "InlineCode",
]);

/** The marker pair of a styled node, or null when the node isn't styled with these markers. */
const stylePair = (state: EditorState, node: SyntaxNode, characters: string): Pair | null => {
    if (!STYLE_NODES.has(node.name)) return null;
    const open = node.firstChild;
    const close = node.lastChild;
    if (!open || !close || open.from === close.from) return null;
    if (state.sliceDoc(open.from, open.to) !== characters) return null;
    if (state.sliceDoc(close.from, close.to) !== characters) return null;
    return { open: { from: open.from, to: open.to }, close: { from: close.from, to: close.to } };
};

/**
 * Finds the parsed span styled with these markers that holds the selection: the innermost one
 * that holds it as it is, else the innermost one that holds it moved past edge markers. A
 * selection of a whole span then reads that span and not one nested just inside its markers.
 */
const findSyntaxPair = (
    state: EditorState,
    tree: Tree,
    range: SelectionRange,
    characters: string,
): Pair | null => {
    const positions = selectionVariants(state, range);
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
const selectionVariants = (state: EditorState, range: SelectionRange): [number, number][] => {
    const charAt = (position: number): string => state.sliceDoc(position, position + 1);
    const variants: [number, number][] = [[range.from, range.to]];
    let from = range.from;
    let to = range.to;
    if (range.empty) {
        while (isMarkerCharacter(charAt(to))) to++;
        variants.push([to, to]);
        while (from > 0 && isMarkerCharacter(charAt(from - 1))) from--;
        variants.push([from, from]);
        return variants;
    }
    while (from < to && isMarkerCharacter(charAt(from))) from++;
    while (to > from && isMarkerCharacter(charAt(to - 1))) to--;
    if (from < to) variants.push([from, to]);
    return variants;
};

/**
 * Matches markers the parser doesn't know (`==`) as the nearest pair around the selection on its
 * line. The markers themselves count as inside, so `|==a==` reads as marked.
 */
const findTextPair = (
    state: EditorState,
    range: SelectionRange,
    characters: string,
): Pair | null => {
    const line = state.doc.lineAt(range.from);
    if (range.to > line.to) return null;
    const text = line.text;
    const length = characters.length;
    const from = range.from - line.from;
    const to = range.to - line.from;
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

/** Letters and digits, joined by runs of `_ ' - . ’` that have a letter or digit on both sides. */
const WORD = /[\p{L}\p{N}]+(?:[_'’.-]+[\p{L}\p{N}]+)*/gu;

/** The words of the line that holds a position. */
const wordsAround = (state: EditorState, position: number): Span[] => {
    const line = state.doc.lineAt(position);
    return [...line.text.matchAll(WORD)].map((match) => ({
        from: line.from + match.index,
        to: line.from + match.index + match[0].length,
    }));
};

/**
 * Picks the text a new pair wraps: the selection widened to whole words, else the word at the
 * cursor, else the token at the cursor. An empty range means the pair goes in at that point.
 */
const findTarget = (state: EditorState, tree: Tree, range: SelectionRange): Span => {
    const charAt = (position: number): string =>
        position < 0 ? "" : state.sliceDoc(position, position + 1);
    if (!range.empty) {
        let { from, to } = range;
        while (from < to && isSpace(charAt(from))) from++;
        while (to > from && isSpace(charAt(to - 1))) to--;
        const first = wordsAround(state, from).find((word) => word.from < from && from < word.to);
        const last = wordsAround(state, to).find((word) => word.from < to && to < word.to);
        return widenToAtom(state, tree, { from: first?.from ?? from, to: last?.to ?? to });
    }

    const cursor = range.from;
    if (isAtEmptyPoint(state, cursor)) return { from: cursor, to: cursor };
    if (isWordCharacter(charAt(cursor - 1)) || isWordCharacter(charAt(cursor))) {
        const word = wordsAround(state, cursor).find((w) => w.from <= cursor && cursor <= w.to);
        if (word) return widenToAtom(state, tree, word);
    }
    const line = state.doc.lineAt(cursor);
    let from = cursor;
    let to = cursor;
    while (from > line.from && !isSpace(charAt(from - 1))) from--;
    while (to < line.to && !isSpace(charAt(to))) to++;
    return widenToAtom(state, tree, { from, to });
};

/** Spans a new pair must not cut through, or the markup around it breaks. */
const UNSPLITTABLE_NODES = new Set([
    ...STYLE_NODES,
    "Link",
    "Image",
    "Autolink",
    "HTMLTag",
    "Entity",
]);
/** Parts of a link that hold no styled text: wrapping there widens to the whole link. */
const LINK_PARTS = new Set(["URL", "LinkTitle", "LinkLabel"]);

/**
 * The part of a node a new pair may sit in without cutting it: a style's content between its
 * markers, or a link's text. Code spans, autolinks, HTML tags and entities have none.
 */
const nestableContent = (node: SyntaxNode): Span | null => {
    if (node.name === "InlineCode" || !STYLE_NODES.has(node.name)) {
        if (node.name !== "Link" && node.name !== "Image") return null;
        const marks = node.getChildren("LinkMark");
        const [open, close] = marks;
        return open && close ? { from: open.to, to: close.from } : null;
    }
    const open = node.firstChild;
    const close = node.lastChild;
    return open && close && open !== close ? { from: open.to, to: close.from } : null;
};

/**
 * The element an HTML tag opens or closes, when its other tag is on the same line; else the tag.
 */
const htmlElement = (state: EditorState, tree: Tree, tag: SyntaxNode): Span => {
    const line = state.doc.lineAt(tag.from);
    const open: { from: number; name: string }[] = [];
    let element: Span = { from: tag.from, to: tag.to };
    tree.iterate({
        from: line.from,
        to: line.to,
        enter: (ref) => {
            if (ref.name !== "HTMLTag") return;
            const text = state.sliceDoc(ref.from, ref.to);
            const match = /^<(\/?)([a-z][\w-]*)/i.exec(text);
            if (!match || text.endsWith("/>")) return;
            const name = (match[2] ?? "").toLowerCase();
            if (!match[1]) {
                open.push({ from: ref.from, name });
                return;
            }
            const index = open.findLastIndex((candidate) => candidate.name === name);
            if (index === -1) return;
            const start = open[index]?.from ?? ref.from;
            open.length = index;
            if (start === tag.from || ref.from === tag.from) element = { from: start, to: ref.to };
        },
    });
    return element;
};

/**
 * Widens a target until it cuts through no styled span, link, code span, autolink or HTML tag.
 * Taking a span's marker without the whole span counts as cutting it, and so does splitting a
 * run of one marker character, which CommonMark reads as a whole.
 */
const widenToAtom = (state: EditorState, tree: Tree, target: Span): Span => {
    const charAt = (position: number): string => state.sliceDoc(position, position + 1);
    let { from, to } = target;
    let changed = true;
    while (changed) {
        changed = false;
        tree.iterate({
            from,
            to,
            enter: (ref) => {
                let node: SyntaxNode = ref.node;
                if (
                    LINK_PARTS.has(node.name) &&
                    node.parent &&
                    /^(Link|Image)$/.test(node.parent.name)
                ) {
                    node = node.parent;
                } else if (!UNSPLITTABLE_NODES.has(node.name)) {
                    return;
                }
                if (node.to <= from || to <= node.from) return;
                const span = node.name === "HTMLTag" ? htmlElement(state, tree, node) : node;
                if (from <= span.from && span.to <= to) return;
                const content = nestableContent(node);
                if (content && content.from <= from && to <= content.to) return;
                from = Math.min(from, span.from);
                to = Math.max(to, span.to);
                changed = true;
            },
        });
        while (from > 0 && isMarkerCharacter(charAt(from)) && charAt(from - 1) === charAt(from)) {
            from--;
            changed = true;
        }
        while (isMarkerCharacter(charAt(to)) && charAt(to - 1) === charAt(to)) {
            to++;
            changed = true;
        }
    }
    return { from, to };
};

/** The pairs styled with these markers that lie whole inside the target. */
const innerPairs = (state: EditorState, tree: Tree, target: Span, characters: string): Pair[] => {
    const pairs: Pair[] = [];
    tree.iterate({
        from: target.from,
        to: target.to,
        enter: (ref) => {
            if (ref.from < target.from || target.to < ref.to) return;
            const pair = stylePair(state, ref.node, characters);
            if (pair) pairs.push(pair);
        },
    });
    return pairs;
};

/** The innermost span a new pair must not cut that holds a position. */
const unsplittableAt = (tree: Tree, position: number): SyntaxNode | null => {
    for (let node: SyntaxNode | null = tree.resolveInner(position, 1); node; node = node.parent) {
        if (UNSPLITTABLE_NODES.has(node.name)) return node;
    }
    return null;
};

/** Widens the target over the spans whose markers its new markers would touch. */
const widenOverNeighbours = (
    state: EditorState,
    tree: Tree,
    target: Span,
    characters: string,
): Span => {
    const char = characters.charAt(0);
    let { from, to } = target;
    const before = state.sliceDoc(from - 1, from) === char ? unsplittableAt(tree, from - 1) : null;
    const after = state.sliceDoc(to, to + 1) === char ? unsplittableAt(tree, to) : null;
    for (const node of [before, after]) {
        if (!node) continue;
        from = Math.min(from, node.from);
        to = Math.max(to, node.to);
    }
    return widenToAtom(state, tree, { from, to });
};

/**
 * Widens the target to the whitespace-delimited text around it. A pair that starts or ends on
 * punctuation next to a letter (`*(*a)`) can't parse, but one around the whole token can.
 */
const widenToToken = (state: EditorState, tree: Tree, target: Span): Span => {
    const charAt = (position: number): string => state.sliceDoc(position, position + 1);
    let { from, to } = target;
    const start = state.doc.lineAt(from).from;
    const end = state.doc.lineAt(to).to;
    while (from > start && !isSpace(charAt(from - 1))) from--;
    while (to < end && !isSpace(charAt(to))) to++;
    return widenToAtom(state, tree, { from, to });
};

/** Parses the target's lines with the new pair around it, to see whether the pair holds. */
const wrapRenders = (
    state: EditorState,
    target: Span,
    characters: string,
    merged: Pair[],
): boolean => {
    const parser = state.facet(language)?.parser;
    if (!parser) return true;
    const start = state.doc.lineAt(target.from).from;
    const end = state.doc.lineAt(target.to).to;
    const cuts = merged.flatMap(({ open, close }) => [open, close]).sort((a, b) => a.from - b.from);
    let text = "";
    let position = start;
    for (const cut of cuts) {
        text += state.sliceDoc(position, cut.from);
        position = cut.to;
    }
    text += state.sliceDoc(position, end);
    const removed = cuts.reduce((sum, cut) => sum + cut.to - cut.from, 0);
    const from = target.from - start;
    const to = target.to - start - removed;
    text = text.slice(0, from) + characters + text.slice(from, to) + characters + text.slice(to);
    const wrappedTo = to + characters.length * 2;
    let found = false;
    parser.parse(text).iterate({
        from,
        to: wrappedTo,
        enter: (ref) => {
            if (found || !STYLE_NODES.has(ref.name) || ref.from !== from || ref.to !== wrappedTo)
                return;
            const open = ref.node.firstChild;
            found = open !== null && text.slice(open.from, open.to) === characters;
        },
    });
    return found;
};

/**
 * Detects a collapsed cursor where a new pair goes in empty: between whitespace, or in the middle of
 * a mirrored run of punctuation (`**|**`, `"|"`, `(|)`) that no letter or digit touches.
 */
const isAtEmptyPoint = (state: EditorState, cursor: number): boolean => {
    const charAt = (position: number): string =>
        position < 0 ? "" : state.sliceDoc(position, position + 1);
    let depth = 0;
    while (cursor - depth - 1 >= 0 && cursor + depth < state.doc.length) {
        const before = charAt(cursor - depth - 1);
        const after = charAt(cursor + depth);
        if (isSpace(before) || isSpace(after) || !isMirrored(before, after)) break;
        depth++;
    }
    const before = charAt(cursor - depth - 1);
    const after = charAt(cursor + depth);
    if (depth === 0) return isSpace(before) && isSpace(after);
    return !isWordCharacter(before) && !isWordCharacter(after);
};
