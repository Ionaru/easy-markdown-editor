import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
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
            return addPair(state, range, characters);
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

/**
 * Wraps the text around the range in a new pair, or puts an empty pair in at a cursor that has
 * no text to wrap.
 */
const addPair = (state: EditorState, range: SelectionRange, characters: string) => {
    const { from, to } = isInsideEmptyPair(state, range)
        ? range
        : expandSelection(state, range, characters);
    if (from === to) {
        return {
            changes: [{ from, insert: characters + characters }],
            range: EditorSelection.cursor(from + characters.length),
        };
    }
    return {
        changes: [
            { from, insert: characters },
            { from: to, insert: characters },
        ],
        range: EditorSelection.range(from, to + characters.length * 2),
    };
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

/**
 * Detects a collapsed cursor in the middle of a mirrored run of punctuation (`**|**`, `"|"`) that no
 * letter or digit touches. There is no word to wrap there, so a new pair belongs at the cursor.
 */
const isInsideEmptyPair = (state: EditorState, range: SelectionRange): boolean => {
    const { from: cursor, to } = range;
    if (cursor !== to) return false;

    const length = state.doc.length;
    let depth = 0;
    while (cursor - depth - 1 >= 0 && cursor + depth + 1 <= length) {
        const before = state.sliceDoc(cursor - depth - 1, cursor - depth);
        const after = state.sliceDoc(cursor + depth, cursor + depth + 1);
        if (before !== after || /\s/.test(before) || isWordCharacter(before)) break;
        depth++;
    }
    if (depth === 0) return false;

    const left = cursor - depth - 1;
    const right = cursor + depth;
    if (left >= 0 && isWordCharacter(state.sliceDoc(left, left + 1))) return false;
    if (right < length && isWordCharacter(state.sliceDoc(right, right + 1))) return false;
    return true;
};

const isBoundary = (char: string): boolean => char === "\n" || char === "\t" || char === " ";

const expandSelection = (
    state: EditorState,
    range: SelectionRange,
    characters: string,
): { from: number; to: number } => {
    let { from, to } = range;

    while (from >= 0) {
        const newText = state.sliceDoc(from, to);
        if (isBoundary(newText[0] ?? "")) {
            from++;
            break;
        }
        if (newText.startsWith(characters + " ")) {
            from += characters.length + 1;
            break;
        }
        if (newText.length > characters.length && newText.startsWith(characters)) {
            break;
        }
        from--;
    }
    if (from < 0) from = 0;

    while (to < state.doc.length) {
        const newText = state.sliceDoc(from, to);
        if (isBoundary(newText.at(-1) ?? "")) {
            to--;
            break;
        }
        if (newText.length > characters.length && newText.endsWith(characters)) {
            break;
        }
        to++;
    }

    return { from, to };
};
