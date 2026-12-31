/**
 * Inline markdown as the toolbar's style toggles see it: character classes, the marker pairs of
 * styled spans, and the literal nodes (code spans, autolinks, HTML tags, ...) that a new pair
 * can't go inside. Shared by `toggle-inline-style.ts` and `pair-target.ts`.
 */

import { syntaxTree } from "@codemirror/language";
import { countColumn, EditorState } from "@codemirror/state";

export interface Span {
    from: number;
    to: number;
}

export interface Pair {
    open: Span;
    close: Span;
}

export type Tree = ReturnType<typeof syntaxTree>;

export type SyntaxNode = ReturnType<Tree["resolve"]>;

/**
 * Characters that markdown's inline styles are made of. `^` is not one: the preview doesn't
 * render Lezer's superscript, so it is plain text to the toolbar.
 */
const MARKER_CHARACTERS = new Set(["*", "_", "~", "`"]);

export const isMarkerCharacter = (char: string): boolean => MARKER_CHARACTERS.has(char);

/** Letters, digits and combining marks, plus the joiners that keep a script's word together. */
const WORD_CHARACTER = /[\p{L}\p{N}\p{M}\u200c\u200d]/u;

export const isWordCharacter = (char: string): boolean => WORD_CHARACTER.test(char);

export const hasWordCharacter = (text: string): boolean => WORD_CHARACTER.test(text);

export const isSpace = (char: string): boolean => char === "" || /\s/.test(char);

export const isMarkerText = (text: string): boolean => text.split("").every(isMarkerCharacter);

/** The UTF-16 unit at a position, or "" outside the document. */
export const charAt = (state: EditorState, position: number): string =>
    position < 0 ? "" : state.sliceDoc(position, position + 1);

/** The code point that ends at a position, so a letter outside the BMP counts as one. */
export const charBefore = (state: EditorState, position: number): string => {
    const text = state.sliceDoc(Math.max(0, position - 2), position);
    return /^[\ud800-\udbff][\udc00-\udfff]$/.test(text) ? text : text.slice(-1);
};

export const charAfter = (state: EditorState, position: number): string => {
    const text = state.sliceDoc(position, position + 2);
    return /^[\ud800-\udbff][\udc00-\udfff]$/.test(text) ? text : text.slice(0, 1);
};

/**
 * Markers the parser knows as inline styles. Others are matched as plain text, and so are a
 * single `~` or `^`: Lezer's subscript and superscript don't match how the preview renders them.
 */
export const isMarkdownMarker = (characters: string): boolean => styleOf(characters) !== null;

/**
 * The style a marker stands for. Its variants read as the same style: `*` and `_` are
 * italic, `**` and `__` bold, any run of backticks code, and `~~` strikethrough.
 */
export const styleOf = (marker: string): string | null => {
    if (/^[*_]$/.test(marker)) return "italic";
    if (/^(\*\*|__)$/.test(marker)) return "bold";
    if (/^`+$/.test(marker)) return "code";
    return marker === "~~" ? "strikethrough" : null;
};

/**
 * The Markdown marker whose spans a configured marker the parser doesn't know reads as its own
 * style: strikethrough configured as `~` reads `~~` spans too.
 */
export const parsedVariant = (characters: string): string | null =>
    characters === "~" ? "~~" : null;

/**
 * The style of each styled node. The preview renders a single-tilde span (Lezer's subscript) as
 * strikethrough; superscript isn't a toolbar style.
 */
export const NODE_STYLES: Record<string, string> = {
    Emphasis: "italic",
    StrongEmphasis: "bold",
    InlineCode: "code",
    Strikethrough: "strikethrough",
    Subscript: "strikethrough",
};

const BRACKETS: Record<string, string> = { "(": ")", "[": "]", "{": "}", "<": ">" };

/** Two characters mirror each other around a cursor: the same punctuation, or a bracket pair. */
export const isMirrored = (before: string, after: string): boolean => {
    if (isWordCharacter(before) || isWordCharacter(after)) return false;
    if (isSpace(before) && isSpace(after)) return true;
    return before === after || BRACKETS[before] === after;
};

export const STYLE_NODES = new Set([
    "Emphasis",
    "StrongEmphasis",
    "Strikethrough",
    "Subscript",
    "Superscript",
    "InlineCode",
]);

/** A styled node's two markers, its first and last child; null when it doesn't have both. */
export const markPair = (node: SyntaxNode): Pair | null => {
    const open = node.firstChild;
    const close = node.lastChild;
    if (!open || !close || open.from === close.from) return null;
    return { open: { from: open.from, to: open.to }, close: { from: close.from, to: close.to } };
};

/** The marker pair of a styled node, or null when the node isn't styled with these markers. */
export const stylePair = (
    state: EditorState,
    node: SyntaxNode,
    characters: string,
): Pair | null => {
    const style = styleOf(characters);
    if (!style || NODE_STYLES[node.name] !== style) return null;
    const pair = markPair(node);
    if (!pair) return null;
    const { open, close } = pair;
    return state.sliceDoc(close.from, close.to) === state.sliceDoc(open.from, open.to)
        ? pair
        : null;
};

/** Nodes whose text is literal: marker text inside them is no marker. */
export const LITERAL_NODES = new Set([
    "InlineCode",
    "Autolink",
    "URL",
    "HTMLTag",
    "Comment",
    "LinkTitle",
]);

/** ASCII punctuation, which a backslash escapes; before anything else it is a backslash. */
export const isEscapable = (char: string): boolean => /^[!-/:-@[-`{-~]$/.test(char);

/**
 * Pairs of marker text in `text` the way GFM pairs `~~`, as offsets of each pair's two
 * markers: marker text that overlaps a span of `literal` (code spans and other literal nodes)
 * doesn't count, nor does a run of the marker's character longer than the marker; a character
 * escaped with a backslash is text and ends a run (`==\===` pairs); an occurrence opens when
 * it is left-flanking and closes when it is right-flanking, and a closer takes the nearest open
 * opener. With `cut`, the text starts inside its block, after openers it doesn't show: a
 * right-flanking occurrence with no opener open in the text may close one of those, so it opens
 * nothing, and only the pairs every number of such openers gives come back (whether the
 * first `==` of `b==c==d` closes or opens depends on the text before it).
 */
export const markerTextPairs = (
    text: string,
    literal: Span[],
    characters: string,
    cut = false,
): [number, number][] => {
    const length = characters.length;
    const repeated = characters.split("").every((char) => char === characters.charAt(0));
    const isPunctuation = (char: string) => /[\p{P}\p{S}]/u.test(char);
    const escaped = (at: number) => {
        if (!isEscapable(text.charAt(at))) return false;
        let run = 0;
        while (text.charAt(at - run - 1) === "\\") run++;
        return run % 2 === 1;
    };
    const pairs: [number, number][] = [];
    const open: number[] = [];
    for (let at = text.indexOf(characters); at !== -1;) {
        let end = at + length;
        if (escaped(at)) {
            at = text.indexOf(characters, at + 1);
            continue;
        }
        if (repeated) {
            let start = at;
            while (text.charAt(start - 1) === characters.charAt(0) && !escaped(start - 1)) start--;
            while (text.charAt(end) === characters.charAt(0)) end++;
            if (end - start !== length) {
                at = text.indexOf(characters, end);
                continue;
            }
        }
        const inLiteral = literal.some((node) => node.from < at + length && at < node.to);
        const before = text.charAt(at - 1);
        const after = text.charAt(end);
        const left =
            !isSpace(after) && (!isPunctuation(after) || isSpace(before) || isPunctuation(before));
        const right =
            !isSpace(before) && (!isPunctuation(before) || isSpace(after) || isPunctuation(after));
        if (!inLiteral && right && open.length > 0) pairs.push([open.pop() ?? at, at]);
        else if (!inLiteral && left && !(cut && right)) open.push(at);
        at = text.indexOf(characters, end);
    }
    return pairs;
};

/**
 * Calls `enter` on every node that overlaps or touches the span, outer before inner, like
 * `tree.iterate` with `from` and `to`; `enter` returns false to skip a node's children. It steps
 * only through the children that reach the span: the inline nodes of a long paragraph are all
 * children of one node, which `iterate` visits one by one on every update.
 */
export const eachNodeIn = (
    tree: Tree,
    from: number,
    to: number,
    enter: (node: SyntaxNode) => boolean | void,
): void => {
    const walk = (node: SyntaxNode): void => {
        if (enter(node) === false) return;
        for (
            let child = node.childAfter(from - 1);
            child && child.from <= to;
            child = child.nextSibling
        ) {
            walk(child);
        }
    };
    walk(tree.topNode);
};

/**
 * The column a line's text goes on from after a quote mark that ends at `end` (0: the line's
 * start): past the mark and a space or tab after it, as Lezer reads a quote's continuation line,
 * a tab taking its whole width to the next tab stop (`>\t  ~~~` opens a fence).
 */
export const quoteBase = (text: string, end: number): number => {
    if (end === 0) return 0;
    const at = countColumn(text, 4, end);
    if (text[end] === "\t") return at + 4 - (at % 4);
    return text[end] === " " ? at + 1 : at;
};

/** Indentation and a `>` after it, from where the last match ended. */
const QUOTE_STEP = /[ \t]*>/y;

/**
 * The length of a continuation line's prefix: the quote markers and indentation that belong to
 * the blocks around its text. A `>` four or more columns past the line's start or the mark before
 * it (`quoteBase`) is text, unless `isMark` (given its index) says a quote's mark is there (a list
 * item's indentation comes before it): `x\n    >= 5` goes on with `>= 5`.
 */
export const quotePrefix = (text: string, isMark: (index: number) => boolean): number => {
    let end = 0;
    for (QUOTE_STEP.lastIndex = 0; QUOTE_STEP.exec(text); QUOTE_STEP.lastIndex = end) {
        const mark = QUOTE_STEP.lastIndex - 1;
        if (countColumn(text, 4, mark) - quoteBase(text, end) > 3 && !isMark(mark)) break;
        end = mark + 1;
    }
    while (end < text.length && (text[end] === " " || text[end] === "\t")) end++;
    return end;
};

/** Results computed from a tree and its document, by key. */
const treeCache = new WeakMap<Tree, WeakMap<EditorState["doc"], Map<string, unknown>>>();

/**
 * A result for this tree and document, computed once per key: every style the toolbar reads on an
 * update shares it.
 */
export const cached = <T>(state: EditorState, tree: Tree, key: string, compute: () => T): T => {
    let byDoc = treeCache.get(tree);
    if (!byDoc) treeCache.set(tree, (byDoc = new WeakMap()));
    let found = byDoc.get(state.doc);
    if (!found) byDoc.set(state.doc, (found = new Map()));
    if (!found.has(key)) found.set(key, compute());
    return found.get(key) as T;
};

/** How far around a span the scan for pairs of marker text reaches, in characters. */
export const TEXT_PAIR_REACH = 4000;

/** A scan's ends are moved out to multiples of this, so spans near each other share one scan. */
const TEXT_PAIR_STEP = 1000;

/**
 * Pairs of marker text in a block (`markerTextPairs`) around a span, as document positions. The
 * scan covers the block within at least `TEXT_PAIR_REACH` of the span (`textPairScope`), so a long
 * paragraph costs no more on every update than a short one, as the parsed styles' readings
 * do; a pair with a marker further away than that may not count. A scan that starts inside
 * the block, or in a block read from inside its line (`opened`: a long line's window), keeps
 * only the pairs that the text before it can't change (`markerTextPairs`'s `cut`), and none
 * where it can't be bounded without splitting a run of the marker's characters or an
 * escape.
 */
export const textPairs = (
    state: EditorState,
    tree: Tree,
    block: Span,
    around: Span,
    characters: string,
    opened: boolean,
): [number, number][] => {
    const scope = textPairScope(state, block, around, characters);
    if (!scope) return [];
    const cut = opened || scope.from > block.from;
    return cached(state, tree, `pairs ${scope.from}-${scope.to} ${cut} ${characters}`, () =>
        scanTextPairs(state, tree, scope, characters, cut),
    );
};

/**
 * The part of a block a scan for marker text pairs around a span covers: the block, or where it
 * reaches further than `TEXT_PAIR_REACH` past the span, from and to a multiple of
 * `TEXT_PAIR_STEP` at least that far out. An end goes on outwards (within one step, else back
 * towards the span) to a point where it splits nothing a marker's reading depends on: no
 * character of the marker on either side of it (a run's length and flanking read as in the whole
 * block) and no backslash before it (`\==` cut after the backslash would read a marker).
 * A start on a continuation line's prefix moves to the line break before it, which the scan
 * blanks with it. Null where no such point lies outside the span.
 */
const textPairScope = (
    state: EditorState,
    block: Span,
    around: Span,
    characters: string,
): Span | null => {
    const own = (char: string) => char !== "" && characters.includes(char);
    const clean = (at: number) =>
        charAt(state, at - 1) !== "\\" && !own(charAt(state, at - 1)) && !own(charAt(state, at));
    // The first clean point from `start` stepping by `step`, then the other way within `limit`.
    const cut = (start: number, step: -1 | 1, edge: number, limit: number): number | null => {
        for (let at = start; at !== start + step * TEXT_PAIR_STEP; at += step) {
            if (at === edge || clean(at)) return at;
        }
        for (let at = start - step; at !== limit; at -= step) if (clean(at)) return at;
        return null;
    };
    let { from, to } = block;
    const start = Math.floor((around.from - TEXT_PAIR_REACH) / TEXT_PAIR_STEP) * TEXT_PAIR_STEP;
    if (start > from) {
        const at = cut(start, -1, from, around.from);
        if (at === null) return null;
        from = at;
        const line = state.doc.lineAt(from);
        const prefix = /^(?:[ \t]*>)*[ \t]*/.exec(line.text)?.[0].length ?? 0;
        if (line.from > block.from && from < line.from + prefix) from = line.from - 1;
    }
    const end = Math.ceil((around.to + TEXT_PAIR_REACH) / TEXT_PAIR_STEP) * TEXT_PAIR_STEP;
    if (end < to) {
        const at = cut(end, 1, to, around.to);
        if (at === null) return null;
        to = at;
    }
    return { from, to };
};

const scanTextPairs = (
    state: EditorState,
    tree: Tree,
    scope: Span,
    characters: string,
    cut: boolean,
): [number, number][] => {
    const literal: Span[] = [];
    const marks = new Set<number>();
    eachNodeIn(tree, scope.from, scope.to, (ref) => {
        if (ref.name === "QuoteMark") marks.add(ref.from);
        if (!LITERAL_NODES.has(ref.name)) return true;
        literal.push({ from: ref.from - scope.from, to: ref.to - scope.from });
        return false;
    });
    // A continuation line's prefix (quote markers, indentation) is no inline text: blanked, the
    // line's text follows whitespace, as in a parse of the content alone (`wrapRenders`). A deep
    // `>` is text (`quotePrefix`).
    const text = state.sliceDoc(scope.from, scope.to).replace(/\n[ \t>]*/g, (head, at: number) => {
        const start = scope.from + at + 1;
        const length = quotePrefix(head.slice(1), (mark) => marks.has(start + mark));
        return "\n" + " ".repeat(length) + head.slice(1 + length);
    });
    return markerTextPairs(text, literal, characters, cut).map(([open, close]) => [
        scope.from + open,
        scope.from + close,
    ]);
};

/** A change to the document: `from`..`to` replaced with `insert`. */
export type Edit = Span & { insert: string };

/** The edit that puts a backslash before a position. */
export const escapeAt = (at: number): Edit => ({ from: at, to: at, insert: "\\" });

/** The document's text from `from` to `to` with the edits in it made, in order of position. */
export const sliceEdited = (
    state: EditorState,
    from: number,
    to: number,
    edits: Edit[],
): string => {
    let text = "";
    let at = from;
    for (const edit of [...edits].sort((a, b) => a.from - b.from)) {
        if (edit.from < at || edit.from >= to) continue;
        text += state.sliceDoc(at, edit.from) + edit.insert;
        at = Math.min(to, edit.to);
    }
    return text + state.sliceDoc(at, to);
};

/** The length of the run of backslashes that ends at a position. */
export const backslashesBefore = (state: EditorState, position: number, limit: number): number => {
    let run = 0;
    while (position - run > limit && charAt(state, position - run - 1) === "\\") run++;
    return run;
};

/** Nodes whose text is literal, so a cursor inside one wraps it whole. */
export const ATOM_NODES = new Set([
    "InlineCode",
    "Autolink",
    "URL",
    "HTMLTag",
    "Comment",
    "Entity",
    "Emoji",
    "Escape",
    "LinkTitle",
    "LinkLabel",
]);

/**
 * The code span, autolink, URL, HTML tag, comment, entity, emoji or link syntax that a position
 * lies strictly inside, if any.
 */
export const atomAround = (tree: Tree, position: number): Span | null => {
    for (let node: SyntaxNode | null = tree.resolveInner(position, 1); node; node = node.parent) {
        if (node.from >= position || position >= node.to) continue;
        if (ATOM_NODES.has(node.name)) return { from: node.from, to: node.to };
        if (node.name !== "Link" && node.name !== "Image") continue;
        const text = nestableContent(node);
        if (!text || position < text.from || text.to < position)
            return { from: node.from, to: node.to };
    }
    return null;
};

/** A style's opening or closing marker. */
export const isStyleMark = (node: SyntaxNode): boolean => {
    const span = node.parent;
    return (
        span !== null &&
        STYLE_NODES.has(span.name) &&
        (span.firstChild?.from === node.from || span.lastChild?.from === node.from) &&
        span.firstChild?.from !== span.lastChild?.from
    );
};

/** A style's opening or closing marker that holds the position strictly inside it. */
export const isMarkNode = (node: SyntaxNode, position: number): boolean =>
    node.from < position && position < node.to && isStyleMark(node);

/**
 * The part of a node a new pair may sit in without cutting it: a style's content between its
 * markers, or a link's text. Code spans, autolinks, HTML tags and entities have none.
 */
export const nestableContent = (node: SyntaxNode): Span | null => {
    if (node.name === "InlineCode" || !STYLE_NODES.has(node.name)) {
        if (node.name !== "Link" && node.name !== "Image") return null;
        const marks = node.getChildren("LinkMark");
        const [open, close] = marks;
        return open && close ? { from: open.to, to: close.from } : null;
    }
    const pair = markPair(node);
    return pair && { from: pair.open.to, to: pair.close.from };
};
