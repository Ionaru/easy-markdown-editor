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

/** Letters and digits. */
const WORD_CHARACTER = /[\p{L}\p{N}]/u;

export const isWordCharacter = (char: string): boolean => WORD_CHARACTER.test(char);

export const hasWordCharacter = (text: string): boolean => WORD_CHARACTER.test(text);

export const isSpace = (char: string): boolean => char === "" || /\s/.test(char);

/** The UTF-16 unit at a position, or "" outside the document. */
export const charAt = (state: EditorState, position: number): string =>
    position < 0 ? "" : state.sliceDoc(position, position + 1);

export const charBefore = (state: EditorState, position: number): string =>
    charAt(state, position - 1);

export const charAfter = (state: EditorState, position: number): string => charAt(state, position);

/** Markers the parser knows as inline styles. Others are matched as plain text. */
export const isMarkdownMarker = (characters: string): boolean =>
    /^(\*{1,2}|_{1,2}|~{1,2}|`+|\^)$/.test(characters);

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
    if (state.sliceDoc(open.from, open.to) !== characters) return null;
    if (state.sliceDoc(close.from, close.to) !== characters) return null;
    return { open: { from: open.from, to: open.to }, close: { from: close.from, to: close.to } };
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
