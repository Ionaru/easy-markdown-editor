/**
 * Inline markdown as the toolbar's style toggles see it: character classes, the marker pairs of
 * styled spans, and the literal nodes (code spans, autolinks, HTML tags, ...) that a new pair
 * can't go inside. Shared by `toggle-block.ts` and `pair-target.ts`.
 */

import { syntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";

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

/** Characters that markdown's inline styles are made of. */
const MARKER_CHARACTERS = new Set(["*", "_", "~", "`", "^"]);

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

/** Markers the parser knows as inline styles. Others are matched as plain text. */
export const isMarkdownMarker = (characters: string): boolean => styleOf(characters) !== null;

/**
 * The style a marker stands for. Its variants read as the same style (R3b): `*` and `_` are
 * italic, `**` and `__` bold, any run of backticks code, `~~` strikethrough, `~` subscript and
 * `^` superscript.
 */
export const styleOf = (marker: string): string | null => {
    if (/^[*_]$/.test(marker)) return "italic";
    if (/^(\*\*|__)$/.test(marker)) return "bold";
    if (/^`+$/.test(marker)) return "code";
    if (marker === "~~") return "strikethrough";
    if (marker === "~") return "subscript";
    return marker === "^" ? "superscript" : null;
};

/** The style of each styled node. */
export const NODE_STYLES: Record<string, string> = {
    Emphasis: "italic",
    StrongEmphasis: "bold",
    InlineCode: "code",
    Strikethrough: "strikethrough",
    Subscript: "subscript",
    Superscript: "superscript",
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

/** The marker pair of a styled node, or null when the node isn't styled with these markers. */
export const stylePair = (
    state: EditorState,
    node: SyntaxNode,
    characters: string,
): Pair | null => {
    if (!STYLE_NODES.has(node.name)) return null;
    const open = node.firstChild;
    const close = node.lastChild;
    if (!open || !close || open.from === close.from) return null;
    const style = styleOf(characters);
    if (!style || NODE_STYLES[node.name] !== style) return null;
    if (state.sliceDoc(close.from, close.to) !== state.sliceDoc(open.from, open.to)) return null;
    return { open: { from: open.from, to: open.to }, close: { from: close.from, to: close.to } };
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

/** The length of the run of backslashes that ends at a position. */
export const backslashesBefore = (state: EditorState, position: number, limit: number): number => {
    let run = 0;
    while (position - run > limit && charAt(state, position - run - 1) === "\\") run++;
    return run;
};

/** Nodes whose text is literal, so a cursor inside one wraps it whole. */
const ATOM_NODES = new Set([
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

/** A style's opening or closing marker that holds the position strictly inside it. */
export const isMarkNode = (node: SyntaxNode, position: number): boolean => {
    const span = node.parent;
    return (
        node.from < position &&
        position < node.to &&
        span !== null &&
        STYLE_NODES.has(span.name) &&
        (span.firstChild?.from === node.from || span.lastChild?.from === node.from) &&
        span.firstChild?.from !== span.lastChild?.from
    );
};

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
    const open = node.firstChild;
    const close = node.lastChild;
    return open && close && open.from !== close.from ? { from: open.to, to: close.from } : null;
};
