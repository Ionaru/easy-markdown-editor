/**
 * Where a new style pair goes: the text it wraps (the selection widened to words, the word or
 * token at a cursor, never cutting a span, link or literal node) and how it goes around that text
 * so that the parser reads it as one span.
 */

import { markdownLanguage } from "@codemirror/lang-markdown";
import { language } from "@codemirror/language";
import { EditorState, type Line } from "@codemirror/state";
import type { MarkdownParser } from "@lezer/markdown";

import {
    contentLead,
    continuationLead,
    indentedPast,
    isBlockPrefix,
    isLazyUnderline,
    isWindowStart,
    lineContentStart,
    linePrefixEnd,
    type Part,
    readFromInsideLine,
    rowCells,
    trimPart,
    underlineAfter,
} from "./markdown-blocks.js";
import {
    ATOM_NODES,
    atomAround,
    backslashesBefore,
    cached,
    charAfter,
    charAt,
    charBefore,
    eachNodeIn,
    hasWordCharacter,
    isEscapable,
    isMarkdownMarker,
    isMarkerCharacter,
    isMarkerText,
    isMarkNode,
    isMirrored,
    isSpace,
    isWordCharacter,
    LITERAL_NODES,
    markerTextPairs,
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

/**
 * A new pair: `marker` goes around `from`..`to` (with a space inside each marker when `pad` is
 * set), the same-style pairs in `merged` go, and a backslash goes before each position in
 * `escapes`. `unread` marks a pair that never parses, since no wrap of its target does.
 */
export interface Wrap extends Span {
    marker: string;
    pad: boolean;
    merged: Pair[];
    escapes: number[];
    unread?: boolean;
}

const WORD_PART = "[\\p{L}\\p{N}\\p{M}\\u200c\\u200d]+";

/** A joiner run: `_ ' - . ’` and backslash escapes, or `,` `:` between digits. */
const JOINER = "(?:(?:[_'’.-]|\\\\[!-/:-@[-`{-~])+|(?<=\\p{N})[,:](?=\\p{N}))";

/** Word characters, joined by joiner runs that have a word character on both sides. */
const WORD = new RegExp(`${WORD_PART}(?:${JOINER}${WORD_PART})*`, "gu");

/** The words of a block on the line that holds a position. */
const wordsAround = (state: EditorState, block: Span, position: number): Span[] => {
    const line = state.doc.lineAt(position);
    const from = Math.max(line.from, block.from);
    const text = state.sliceDoc(from, Math.min(line.to, block.to));
    return [...text.matchAll(WORD)].map((match) => ({
        from: from + match.index,
        to: from + match.index + match[0].length,
    }));
};

/**
 * Picks the text a new pair wraps: the selection widened to whole words, else the word at the
 * cursor, else the token at the cursor. An empty span means the pair goes in at that point.
 */
export const findTarget = (state: EditorState, tree: Tree, part: Part): Span => {
    const { block } = part;
    if (!block) return { from: part.from, to: part.from };
    const trimmed = trimPart(state, part);
    if (trimmed) {
        const { from, to } = trimmed;
        const first = wordsAround(state, block, from).find(
            (word) => word.from < from && from < word.to,
        );
        const last = wordsAround(state, block, to).find((word) => word.from < to && to < word.to);
        const target = { from: first?.from ?? from, to: last?.to ?? to };
        const wide = trimBackslash(state, widenToAtom(state, tree, block, target));
        // A selection of only a backslash wraps like a cursor at its start.
        if (wide.from < wide.to) return wide;
        return findTarget(state, tree, { from: part.from, to: part.from, block });
    }

    // A code span of only markers is the toolbar's empty code pair with others nested in it.
    const atom = atomAround(tree, part.from);
    if (atom && !isMarkerText(state.sliceDoc(atom.from, atom.to))) {
        return widenToAtom(state, tree, block, atom);
    }
    const cursor = pastMarkerRun(state, tree, part.from);
    if (isAtEmptyPoint(state, tree, cursor) || onceTyped(state, tree, block, cursor)) {
        return { from: cursor, to: cursor };
    }
    if (isWordCharacter(charBefore(state, cursor)) || isWordCharacter(charAfter(state, cursor))) {
        const word = wordsAround(state, block, cursor).find(
            (w) => w.from <= cursor && cursor <= w.to,
        );
        if (word) return widenToAtom(state, tree, block, word);
    }
    return widenToToken(state, tree, block, { from: cursor, to: cursor });
};

/**
 * Keeps backslashes from escaping the new markers: a trailing backslash (a hard break or an
 * escape) stays outside the target, and a backslash just before it goes inside.
 */
const trimBackslash = (state: EditorState, target: Span): Span => {
    let { from, to } = target;
    if (backslashesBefore(state, from, 0) % 2 === 1) from--;
    while (to > from && backslashesBefore(state, to, from) % 2 === 1) {
        to--;
        while (to > from && isSpace(charAt(state, to - 1))) to--;
    }
    return { from, to };
};

/** Spans a new pair must not cut through, or the markup around it breaks. */
const UNSPLITTABLE_NODES = new Set([
    ...STYLE_NODES,
    "Link",
    "Image",
    "Autolink",
    "URL",
    "HTMLTag",
    "Comment",
    "Entity",
    "Emoji",
    "Escape",
]);

/** Parts of a link that hold no styled text: wrapping there widens to the whole link. */
const LINK_PARTS = new Set(["URL", "LinkTitle", "LinkLabel"]);

/** The link or image a destination, title or label belongs to; a URL in the link text is none. */
const linkOfPart = (node: SyntaxNode): SyntaxNode | null => {
    const link = node.parent;
    if (!LINK_PARTS.has(node.name) || !link || !/^(Link|Image)$/.test(link.name)) return null;
    const text = nestableContent(link);
    return text && text.from <= node.from && node.to <= text.to ? null : link;
};

/**
 * Moves a cursor that sits inside a parsed span's marker (`x *|*a**`) to the edge of that run of
 * marker characters nearest the span's content, so the target doesn't split the marker.
 */
const pastMarkerRun = (state: EditorState, tree: Tree, position: number): number => {
    const node = tree.resolveInner(position, 1);
    const span = node.parent;
    if (!isMarkNode(node, position) || !span || span.name === "InlineCode") return position;
    const char = charAt(state, position);
    let edge = position;
    if (span.firstChild?.from === node.from) {
        while (charAt(state, edge) === char) edge++;
    } else {
        while (charAt(state, edge - 1) === char) edge--;
    }
    return edge;
};

/**
 * The elements of a block's HTML tags whose other tag is on the same line, by the position of
 * each of their two tags. One pass, so wide targets don't rescan the line for every tag.
 */
const htmlElements = (state: EditorState, tree: Tree, block: Span): Map<number, Span> => {
    const elements = new Map<number, Span>();
    const open = new Map<string, { from: number; line: number }[]>();
    eachNodeIn(tree, block.from, block.to, (ref) => {
        if (ref.name !== "HTMLTag") return !ATOM_NODES.has(ref.name);
        const text = state.sliceDoc(ref.from, ref.to);
        const match = /^<(\/?)([a-z][\w-]*)/i.exec(text);
        if (!match || text.endsWith("/>")) return false;
        const name = (match[2] ?? "").toLowerCase();
        const line = state.doc.lineAt(ref.from).number;
        const tags = open.get(name) ?? [];
        open.set(name, tags);
        if (!match[1]) {
            tags.push({ from: ref.from, line });
            return false;
        }
        const start = tags.at(-1);
        if (!start || start.line !== line) return false;
        tags.pop();
        const element = { from: start.from, to: ref.to };
        elements.set(start.from, element);
        elements.set(ref.from, element);
        return false;
    });
    return elements;
};

/**
 * Widens a target until it cuts through no styled span, link, code span, autolink, URL, HTML
 * tag (or element, when its other tag is on the same line), comment, entity, emoji, image or
 * escape. Taking a span's marker without the whole span counts as cutting it, and so does
 * splitting a run of one marker character, which CommonMark reads as a whole.
 */
const widenToAtom = (state: EditorState, tree: Tree, block: Span, target: Span): Span => {
    let { from, to } = target;
    let elements: Map<number, Span> | null = null;
    let changed = true;
    while (changed) {
        changed = false;
        eachNodeIn(tree, from, to, (ref) => {
            if (!UNSPLITTABLE_NODES.has(ref.name) && !LINK_PARTS.has(ref.name)) return;
            // Literal nodes hold nothing to check, and HTML tags hold a whole HTML tree.
            const descend = !ATOM_NODES.has(ref.name);
            const node = linkOfPart(ref.node) ?? ref.node;
            if (!UNSPLITTABLE_NODES.has(node.name)) return descend;
            if (node.to <= from || to <= node.from) return descend;
            let span: Span = node;
            if (node.name === "HTMLTag") {
                // Found once per block and tree: the span search widens up to 48 x 48 spans
                //.
                elements ??= cached(state, tree, `html ${block.from}-${block.to}`, () =>
                    htmlElements(state, tree, block),
                );
                span = elements.get(node.from) ?? node;
            }
            if (from <= span.from && span.to <= to) return descend;
            const content = nestableContent(node);
            if (content && content.from <= from && to <= content.to) return descend;
            from = Math.min(from, span.from);
            to = Math.max(to, span.to);
            changed = true;
            return descend;
        });
        while (
            from > block.from &&
            isMarkerCharacter(charAt(state, from)) &&
            charAt(state, from - 1) === charAt(state, from)
        ) {
            from--;
            changed = true;
        }
        while (
            to < block.to &&
            isMarkerCharacter(charAt(state, to)) &&
            charAt(state, to - 1) === charAt(state, to)
        ) {
            to++;
            changed = true;
        }
    }
    return { from, to };
};

/**
 * Detects a collapsed cursor where a new pair goes in empty: between whitespace, or in the middle of
 * a mirrored run of punctuation (`**|**`, `"|"`, `(|)`) that no letter or digit touches. The pair
 * must read back as an empty pair, so the marker characters next to the cursor have to end in
 * characters that mirror (`x *|*a` gets no empty pair), or be an empty pair already.
 */
const isAtEmptyPoint = (state: EditorState, tree: Tree, cursor: number): boolean => {
    if (emptyRun(state, tree, cursor)) return true;
    let depth = 0;
    while (cursor - depth - 1 >= 0 && cursor + depth < state.doc.length) {
        const before = charAt(state, cursor - depth - 1);
        const after = charAt(state, cursor + depth);
        if (isSpace(before) || isSpace(after) || !isMirrored(before, after)) break;
        depth++;
    }
    const before = charBefore(state, cursor - depth);
    const after = charAfter(state, cursor + depth);
    if (depth === 0) return isSpace(before) && isSpace(after);
    if (isWordCharacter(before) || isWordCharacter(after)) return false;
    let run = 0;
    while (run < depth && isMarkerCharacter(charAt(state, cursor - run - 1))) run++;
    return run < depth || (isSpace(before) && isSpace(after));
};

/**
 * The length of each half of the run of marker characters that mirrors itself around the cursor,
 * where the run reads as the toolbar's empty pairs by what lies just outside it; else 0. Punctuation
 * after it doesn't count where the cursor splits a parsed span's marker (`*|*...**` opens a bold).
 */
export const emptyRun = (state: EditorState, tree: Tree, cursor: number): number => {
    const size = mirroredRun(state, cursor);
    if (size === 0 || isMarkerCharacter(charAt(state, cursor + size))) return 0;
    // Only a bare bullet's star may touch the run (`* a\n*****`).
    const touched = isMarkerCharacter(charAt(state, cursor - size - 1));
    if (touched && !atContentEdge(state, cursor - size, -1)) return 0;
    const node = tree.resolveInner(cursor, 1);
    const content = isMarkNode(node, cursor) && node.parent ? nestableContent(node.parent) : null;
    const splits = content !== null && !isMarkerText(state.sliceDoc(content.from, content.to));
    return surroundsEmpty(state, cursor - size, cursor + size, !splits) ? size : 0;
};

/** The length of each half of the run of marker characters that mirrors around the cursor. */
export const mirroredRun = (state: EditorState, cursor: number): number => {
    let size = 0;
    while (
        isMarkerCharacter(charAt(state, cursor - size - 1)) &&
        charAt(state, cursor - size - 1) === charAt(state, cursor + size)
    ) {
        size++;
    }
    return size;
};

/**
 * Whether an empty pair at `from`..`to` reads as one by the characters just outside it: they mirror
 * each other, or the first ends the content before the pair or opens a bracket or quote, and the
 * last ends the content or, with `punctuation`, is some, as after a word deleted from a sentence
 * (`is **|**.`).
 */
export const surroundsEmpty = (
    state: EditorState,
    from: number,
    to: number,
    punctuation = true,
): boolean => {
    const before = charBefore(state, from);
    const after = charAfter(state, to);
    if (isMirrored(before, after)) return true;
    const edge = atContentEdge(state, from, -1);
    if (edge && atContentEdge(state, to, 1)) return true;
    if (!punctuation || (!edge && !/^[([{"'“‘«]$/.test(before))) return false;
    if (atContentEdge(state, to, 1)) return true;
    return !isWordCharacter(after) && !isMarkerCharacter(after) && after !== "\\";
};

/**
 * A side of an empty pair that ends its block's content: whitespace or the line's edge, a table
 * pipe, (before it) nothing but block markers on the line (`>**|**`, `#**|**`), or (after it)
 * a lone backslash (`a **|**\ c`, where the toolbar puts a pair at a backslash token). The
 * toolbar's pair there reads as one, though the characters around it don't mirror.
 */
const atContentEdge = (state: EditorState, position: number, side: -1 | 1): boolean => {
    const char = side < 0 ? charBefore(state, position) : charAfter(state, position);
    if (isSpace(char) || char === "|") return true;
    if (side > 0) return char === "\\" && isSpace(charAfter(state, position + 1));
    const line = state.doc.lineAt(position);
    return isBlockPrefix(state.sliceDoc(line.from, position));
};

/** A line's text with a letter typed at the cursor, parsed, and where the line's text starts. */
export interface Typed {
    state: EditorState;
    tree: Tree;
    /** The cursor, after the letter. */
    cursor: number;
    start: number;
}

/** How far around the cursor `onceTyped` parses the line, in characters. */
const TYPED_REACH = 2000;

/**
 * The line as it reads once a letter is typed at the cursor, for a cursor after a space and right
 * before the closing markers of a pair (`**some |**`), which can't close it until then. Empty pairs
 * the toolbar put at such a cursor may lie around it (`**some *|***`). Null anywhere else: the
 * markers after the cursor must open no span, end before a letter or digit, and close a span around
 * the cursor once the letter is there. With `text`, configured marker text the parser doesn't know
 * is the closer instead (`==some |==`), and whether it pairs is up to the caller.
 */
export const onceTyped = (
    state: EditorState,
    tree: Tree,
    block: Span,
    cursor: number,
    text?: string,
): Typed | null => {
    const size = text === undefined ? mirroredRun(state, cursor) : 0;
    const space = charAt(state, cursor - size - 1);
    if (space !== " " && space !== "\t") return null;
    if (text === undefined && !isMarkerCharacter(charAt(state, cursor + size))) return null;
    if (text !== undefined && state.sliceDoc(cursor, cursor + text.length) !== text) return null;
    return cached(state, tree, `typed ${cursor} ${text ?? ""}`, () => {
        let end = cursor + size + (text?.length ?? 0);
        while (text === undefined && isMarkerCharacter(charAt(state, end))) end++;
        if (isWordCharacter(charAfter(state, end)) || opensMarkup(state, tree, cursor, end))
            return null;
        const line = state.doc.lineAt(cursor);
        const from = Math.max(
            lineContentStart(state, block, line),
            block.from,
            cursor - TYPED_REACH,
        );
        const to = Math.min(line.to, Math.max(block.to, end), end + TYPED_REACH);
        if (from >= cursor) return null;
        const typed = `${state.sliceDoc(from, cursor)}x${state.sliceDoc(cursor, to)}`;
        const parsed = markdownLanguage.parser.parse(typed);
        const after = cursor - from + 1;
        let node: SyntaxNode | null = parsed.resolveInner(after, -1);
        while (node && !(STYLE_NODES.has(node.name) && closesIn(node, after, end - from + 1))) {
            node = node.parent;
        }
        if (!node && text === undefined) return null;
        return {
            state: EditorState.create({ doc: typed }),
            tree: parsed,
            cursor: after,
            start: from,
        };
    });
};

/** Whether a span's closing marker lies in a range. */
const closesIn = (span: SyntaxNode, from: number, to: number): boolean => {
    const close = span.lastChild;
    if (!close || span.firstChild?.from === close.from) return false;
    return span.from < from && from <= close.from && close.to <= to;
};

/**
 * Whether a parsed span's opening marker, or a node with literal text, lies in or around a range. A
 * code span of only markers is an empty code pair with others in it.
 */
const opensMarkup = (state: EditorState, tree: Tree, from: number, to: number): boolean => {
    for (let at = from; at < to; at++) {
        const atom = atomAround(tree, at);
        if (atom && !isMarkerText(state.sliceDoc(atom.from, atom.to))) return true;
        const node = tree.resolveInner(at, 1);
        const span = node.parent;
        if (!span || span.name === "InlineCode" || !STYLE_NODES.has(span.name)) continue;
        if (span.firstChild?.from === node.from) return true;
    }
    return false;
};

/**
 * Picks how a new pair goes around the target so that it parses as one span. When the plain wrap
 * doesn't parse, the target first takes in the span whose markers its new markers would touch,
 * since CommonMark reads touching markers of one character as one run (italic on the code in
 * `` **a**`b` `` gives `` ***a**`b`* ``), then grows to the whitespace-delimited token (`*(*a)`
 * can't parse, `*(a)*` can), and when unmatched markers in the token break that, only over the
 * letters that touch it. Last come the target's whole lines, then its whole block. Markers the
 * parser doesn't know (`==`) widen the same way, short of the lines, until GFM's flanking rules
 * read their pair (`==(==a)` can't pair, `==(a)==` can). A wrap's escapes must leave the
 * text rendering as before once the pair comes off (`escapesKeep`), or a wider or unescaped
 * option goes first. When none parses, the plain pair comes back marked `unread`.
 */
export const wrapTarget = (
    state: EditorState,
    tree: Tree,
    block: Span,
    target: Span,
    characters: string,
): Wrap => {
    const plain = planWrap(state, tree, block, target, characters);
    // Markers the parser doesn't know pair by the GFM flanking rules too, and get escapes
    // like Markdown's.
    const escapes = [false, true];
    const options = [
        () => target,
        () => widenOverNeighbours(state, tree, block, target, characters),
        () => widenToToken(state, tree, block, target),
        () => widenOverWords(state, tree, block, target),
        () => widenOverBrackets(state, tree, block, target),
    ];
    // Last, the whole lines, then the whole block, with their stray markers escaped. Markers the
    // parser doesn't know keep a run they can't pair in as literal text.
    if (isMarkdownMarker(characters)) {
        options.push(
            () => widenToLines(state, tree, block, target, false),
            () => widenToLines(state, tree, block, target, true),
        );
    }
    const targets: Span[] = [];
    // First a pair the parser reads with exactly the new markers, then one that shares a marker
    // with a run next to it (`**` + `*a*` reads as `*(**a**)*`): sharing first would let a
    // literal run join the new marker (`****_*)a***`) where escaping it (`**\*\*_*)a***`) works.
    for (const exact of [true, false]) {
        for (const [index, next] of options.entries()) {
            const option = (targets[index] ??= next());
            // An option must hold the target (a lone backslash's token trims to the text before it).
            if (option.from > target.from || option.to < target.to) continue;
            for (const escape of escapes) {
                const wrap = planWrap(state, tree, block, option, characters, escape);
                // An empty code pair that would open a fence is no option.
                if (wrap.unread) continue;
                if (!wrapsRender(state, block, [wrap], characters, exact)[0]) continue;
                if (!keepsStrays(state, tree, block, wrap, characters)) continue;
                if (escapesKeep(state, tree, block, wrap, characters)) return wrap;
            }
        }
    }
    // Then any span of the target's lines around it that cuts nothing, smallest first, and code
    // with the shortest backtick run nothing inside it can close (a stray run after the target
    // can't take the new opener).
    const lines = spansAround(state, tree, block, target, false);
    // Last, the spans of the whole block, when the target's lines hold none that parses (a lone
    // hard-break backslash, `\` + `~~` on the line below gives `~~\` ... `*~~`).
    const tried = new Set(lines.map((span) => `${span.from}-${span.to}`));
    const wide = spansAround(state, tree, block, target, true).filter(
        (span) => !tried.has(`${span.from}-${span.to}`),
    );
    for (const option of [...targets, ...lines, ...wide]) {
        if (option.from > target.from || option.to < target.to) continue;
        for (const escape of escapes) {
            for (const shortest of styleOf(characters) === "code" ? [false, true] : [false]) {
                const wrap = planWrap(state, tree, block, option, characters, escape, shortest);
                if (wrap.unread || !wrapsRender(state, block, [wrap], characters)[0]) continue;
                if (!keepsStrays(state, tree, block, wrap, characters)) continue;
                if (escapesKeep(state, tree, block, wrap, characters)) return wrap;
            }
        }
    }
    // Before nothing, the same options with the same-style spans inside kept, nested, where
    // merging them leaves no pair that parses (`*a*__b__` + `_` gives `_*a*__b___`).
    for (const option of [...targets, ...lines, ...wide]) {
        if (option.from > target.from || option.to < target.to) continue;
        for (const escape of escapes) {
            if (!planWrap(state, tree, block, option, characters, escape).merged.length) continue;
            const wrap = planWrap(state, tree, block, option, characters, escape, false, true);
            if (wrap.unread || !wrapsRender(state, block, [wrap], characters)[0]) continue;
            if (!keepsStrays(state, tree, block, wrap, characters)) continue;
            if (escapesKeep(state, tree, block, wrap, characters)) return wrap;
        }
    }
    // No pair at all rather than one that never reads.
    return { ...plain, unread: true };
};

/**
 * Lezer's subscript and superscript, which the toolbar reads as text: an escape that ends
 * one changes nothing it reads, nor does an escape only one holds (`~a\ b~`'s escaped space).
 */
const SCRIPT_NODES = new Set(["Subscript", "Superscript", "SubscriptMark", "SuperscriptMark"]);

/** The editor's grammar without subscript and superscript, as the preview reads the text. */
let previewParser: MarkdownParser | null = null;

/**
 * A block's content as `wrapsRender` builds it (continuation lines' prefixes left out, a lazy
 * underline escaped, a no-break space before the first line) with the text in `cuts` replaced by
 * each one's `insert` (none: left out), an escape's backslash going after an insert at its place,
 * and with a backslash before each position in `escapes`, and the offsets in the text of the
 * backslashes it adds (`lazy`: the lazy underlines').
 */
const escapedContent = (
    state: EditorState,
    block: Span,
    escapes: number[],
    cuts: (Span & { insert?: string })[],
): { text: string; added: number[]; lazy: number[] } => {
    const edits = [
        ...cuts.map(({ from, to, insert = "" }) => ({ from, to, insert, escape: false })),
        ...[...new Set(escapes)].map((at) => ({ from: at, to: at, insert: "\\", escape: true })),
    ].sort((x, y) => x.from - y.from || x.to - y.to);
    const added: number[] = [];
    const lazy: number[] = [];
    // A no-break space at the start in any case: the content is inline text (a table row's `*`
    // alone would read as a bullet), and both readings compared get it.
    let text = contentLead(state, block) || "\u00a0";
    let next = 0;
    for (let line = state.doc.lineAt(block.from); ; line = state.doc.line(line.number + 1)) {
        let position = lineContentStart(state, block, line);
        const end = Math.min(line.to, block.to);
        if (line.from > block.from) text += "\n" + continuationLead(state, block, line);
        while (next < edits.length && (edits[next]?.from ?? 0) < position) next++;
        // A lazy underline keeps its escape, unless one of `escapes` stands there.
        const underline = line.from > block.from && isLazyUnderline(state, block, line);
        if (underline && !escapes.includes(position)) {
            added.push(text.length);
            lazy.push(text.length);
            text += "\\";
        }
        for (let edit = edits[next]; edit && edit.from <= end; edit = edits[++next]) {
            text += state.sliceDoc(position, Math.max(position, edit.from));
            position = Math.max(position, edit.to);
            if (edit.escape) added.push(text.length);
            text += edit.insert;
        }
        text += state.sliceDoc(position, end);
        if (line.to >= block.to) break;
    }
    text += underlineAfter(state, block);
    return { text, added, lazy };
};

/**
 * What a block's content renders as: its nodes (with each offset taken back past the
 * backslashes in `added`, which must each start an escape but a lazy underline's) and, for
 * markers the parser doesn't know, their text pairs, read without the backslashes in `lazy` (a
 * lazy underline's `===` is one run, which pairs with nothing); read by the editor's grammar
 * (subscripts and superscripts as text) or, with `preview`, without them. Null when a backslash
 * in `added` other than a lazy underline's escapes nothing.
 */
const renderShape = (
    { text, added, lazy }: { text: string; added: number[]; lazy: number[] },
    characters: string,
    preview: boolean,
): string | null => {
    const back = (offset: number) => offset - added.filter((at) => at < offset).length;
    // A lazy underline's backslash only keeps the line from reading as an underline: in a code
    // span, which a lazy line can go on in, it escapes nothing, and the text reads the same.
    const owned = new Set(added.filter((at) => !lazy.includes(at)));
    const optional = new Set(lazy);
    const nodes: string[] = [];
    const literal: Span[] = [];
    let scripts = 0;
    const editor = markdownLanguage.parser as MarkdownParser;
    previewParser ??= editor.configure({ remove: ["Subscript", "Superscript"] });
    (preview ? previewParser : editor).parse(text).iterate({
        enter: (ref) => {
            if (ref.name === "Escape" && (owned.delete(ref.from) || optional.has(ref.from))) {
                return false;
            }
            if (LITERAL_NODES.has(ref.name)) literal.push({ from: ref.from, to: ref.to });
            if (SCRIPT_NODES.has(ref.name)) scripts++;
            else if (!(scripts && ref.name === "Escape")) {
                nodes.push(`${ref.name}:${back(ref.from)}-${back(ref.to)}`);
            }
        },
        leave: (ref) => {
            if (SCRIPT_NODES.has(ref.name)) scripts--;
        },
    });
    if (owned.size) return null;
    if (!isMarkdownMarker(characters)) {
        // Offsets in the text without the lazy backslashes, and back.
        const without = (offset: number) => offset - lazy.filter((at) => at < offset).length;
        const within = (offset: number) => {
            let at = offset;
            for (const skipped of lazy) if (skipped <= at) at++;
            return at;
        };
        let bare = text;
        for (const at of [...lazy].reverse()) bare = bare.slice(0, at) + bare.slice(at + 1);
        const spans = literal.map((span) => ({ from: without(span.from), to: without(span.to) }));
        for (const [open, close] of markerTextPairs(bare, spans, characters)) {
            nodes.push(`pair:${back(within(open))}-${back(within(close))}`);
        }
    }
    return nodes.join(" ");
};

/**
 * Whether a wrap's escapes leave its block rendering as before once the pair comes off: a
 * backslash before a backtick still lets the run close a code span (`` `a\`\`b `` holds code
 * that `` `a``b `` doesn't), so such an escape is no option. Where Lezer's subscript reads the
 * text otherwise than the preview (`*~a*` is italic only without it; `~a</b>~` holds a tag only
 * without it), escapes that keep either reading as it was are kept.
 */
const escapesKeep = (
    state: EditorState,
    tree: Tree,
    block: Span,
    wrap: Wrap,
    characters: string,
): boolean => {
    if (!wrap.escapes.length || !state.facet(language)) return true;
    // The pairs the new one merges are gone either way.
    const cuts = wrap.merged.flatMap(({ open, close }) => [open, close]);
    const escaped = escapedContent(state, block, wrap.escapes, cuts);
    return [false, true].some((preview) => {
        const key = `shape ${preview} ${characters} ${block.from}-${block.to} ${JSON.stringify(cuts)}`;
        const before = cached(state, tree, key, () =>
            renderShape(escapedContent(state, block, [], cuts), characters, preview),
        );
        // A shape that can't be read (an escape that escapes nothing) keeps nothing.
        return before !== null && renderShape(escaped, characters, preview) === before;
    });
};

/**
 * Whether the runs of a new pair's marker character that touch it and that no span owns stay
 * text with the pair in: joined to the new marker, such a run may pair on with a
 * later span's marker (`*word](u)**~~é**` + `**` gives `***word**](u)**~~é**`, whose bold then
 * reads as italic), and then a wrap that escapes it goes first (`\***word**`). Code
 * picks its own run length, and configured marker text escapes such runs always.
 */
export const keepsStrays = (
    state: EditorState,
    tree: Tree,
    block: Span,
    wrap: Wrap,
    characters: string,
): boolean => {
    if (wrap.from === wrap.to || !isMarkdownMarker(characters) || styleOf(characters) === "code") {
        return true;
    }
    if (!state.facet(language)) return true;
    const escaped = new Set(wrap.escapes);
    const strays = literalsAround(state, tree, block, wrap, characters.charAt(0), false).filter(
        (at) => !escaped.has(at),
    );
    if (!strays.length) return true;
    const cuts = [
        ...wrap.merged.flatMap(({ open, close }) => [open, close]),
        { from: wrap.from, to: wrap.from, insert: wrap.marker },
        { from: wrap.to, to: wrap.to, insert: wrap.marker },
    ];
    const shape = (escapes: number[]) =>
        renderShape(escapedContent(state, block, escapes, cuts), characters, false);
    const plain = shape(wrap.escapes);
    return plain !== null && plain === shape([...wrap.escapes, ...strays]);
};

/** How many spans around a target the last option of `wrapTarget` tries. */
const SEARCH_LIMIT = 48;

/** The longest block whose spans the last option searches, since each one costs a parse. */
const SEARCH_BLOCK = 4000;

/**
 * The spans of the target's lines (with `whole`, of the block) that hold it and cut nothing (no
 * word, run of one marker character, span, link, code span or tag), smallest first, at most
 * `SEARCH_LIMIT` of them; none in a block longer than `SEARCH_BLOCK`.
 */
const spansAround = (
    state: EditorState,
    tree: Tree,
    block: Span,
    target: Span,
    whole: boolean,
): Span[] => {
    if (block.to - block.from > SEARCH_BLOCK) return [];
    const start = whole
        ? block.from
        : Math.max(block.from, lineContentStart(state, block, state.doc.lineAt(target.from)));
    const end = whole ? block.to : Math.min(block.to, state.doc.lineAt(target.to).to);
    // Not in a continuation line's prefix (quote markers, indentation).
    const edge = (position: number) =>
        position >= lineContentStart(state, block, state.doc.lineAt(position)) &&
        !/[\udc00-\udfff]/.test(charAt(state, position)) &&
        !(
            isWordCharacter(charBefore(state, position)) &&
            isWordCharacter(charAfter(state, position))
        ) &&
        !(
            isMarkerCharacter(charAt(state, position)) &&
            charAt(state, position - 1) === charAt(state, position)
        );
    const froms: number[] = [];
    const tos: number[] = [];
    for (let at = target.from; at >= start && froms.length < SEARCH_LIMIT; at--) {
        if (edge(at) && !isSpace(charAt(state, at))) froms.push(at);
    }
    for (let at = target.to; at <= end && tos.length < SEARCH_LIMIT; at++) {
        if (edge(at) && !isSpace(charAt(state, at - 1))) tos.push(at);
    }
    const found: Span[] = [];
    for (const from of froms) {
        for (const to of tos) {
            if (from === target.from && to === target.to) continue;
            const wide = trimBackslash(state, widenToAtom(state, tree, block, { from, to }));
            if (wide.from === from && wide.to === to) found.push(wide);
        }
    }
    return found.sort((a, b) => a.to - a.from - (b.to - b.from)).slice(0, SEARCH_LIMIT);
};

/**
 * The new pair around a target, before the parse check. Same-style pairs inside the target always
 * go, since the new pair styles their text (`**one** and **two**` becomes
 * `**one and two**`); with `escape`, each run of the marker's character in or touching the
 * target that no span owns and no code span holds gets a backslash, since it would take a new
 * marker as its partner (`2\**3*`). Code takes a run of backticks that no stray run in the
 * block and no run in the target can close, with a space inside when the code starts or
 * ends with a backtick; with `escape`, a stray run touching the target gets backslashes instead
 * (`` `e`\` ``); with `shortest`, only the runs in the target count; an empty target gets the
 * run `emptyCodePair` picks. Markers the parser doesn't know merge their text pairs inside the
 * target and, with `escape`, escape the characters of their text that no pair owns in or
 * touching it. With `nest`, Markdown markers other than code keep the same-style spans inside
 * the target, for when no merge parses.
 */
export const planWrap = (
    state: EditorState,
    tree: Tree,
    block: Span,
    requested: Span,
    characters: string,
    escape = false,
    shortest = false,
    nest = false,
): Wrap => {
    const markdown = isMarkdownMarker(characters);
    let target = requested;
    if (requested.from < requested.to) {
        target = markdown
            ? widenOverSameStyle(state, tree, requested, characters)
            : widenOverTextPairs(state, tree, block, requested, characters);
    }
    const wrap: Wrap = {
        ...target,
        marker: characters,
        pad: false,
        merged: [],
        escapes: [],
    };
    if (target.from === target.to) {
        return styleOf(characters) === "code"
            ? emptyCodePair(state, tree, block, target.from, characters)
            : wrap;
    }
    if (!markdown) {
        // Marker text pairs inside the target merge too (`==a== b` + `==` gives `==a b==`), and
        // so do the parsed spans the marker reads as its own (`~~a~~ b` + `~`).
        const length = characters.length;
        const opened = readFromInsideLine(state, block.from);
        for (const [open, close] of textPairs(state, tree, block, target, characters, opened)) {
            if (open < target.from || target.to < close + length) continue;
            const pair = {
                open: { from: open, to: open + length },
                close: { from: close, to: close + length },
            };
            // Like a parsed span's, a pair whose merge would change the blocks stays (`**==**`
            // without its `==` leaves `****`, a thematic break on its line).
            if (!uncoversBlock(state, block, target, pair)) wrap.merged.push(pair);
        }
        const variant = parsedVariant(characters);
        if (variant) {
            wrap.merged.push(
                ...innerPairs(state, tree, target, variant).filter(
                    (pair) =>
                        state.sliceDoc(pair.open.from, pair.open.to) === variant &&
                        !uncoversBlock(state, block, target, pair),
                ),
            );
            wrap.merged.sort((a, b) => a.open.from - b.open.from);
        }
        if (escape) wrap.escapes = textLiteralsAround(state, tree, block, target, characters);
        return wrap;
    }
    if (styleOf(characters) !== "code") {
        if (!nest) {
            wrap.merged = innerPairs(state, tree, target, characters).filter(
                (pair) => !uncoversBlock(state, block, target, pair),
            );
        }
        if (escape)
            wrap.escapes = literalsAround(state, tree, block, target, characters.charAt(0), true);
        return wrap;
    }
    wrap.merged = innerPairs(state, tree, target, characters).filter(
        (pair) => !uncoversBlock(state, block, target, pair),
    );
    // A stray backtick run that touches the target would join the new marker; escaped, it stays
    // text (`` \```e`` ``). Backticks inside the target become code text, where a backslash is
    // literal.
    if (escape) wrap.escapes = literalsAround(state, tree, block, target, "`", false);
    const escaped = new Set(wrap.escapes);
    const merged = new Set(wrap.merged.flatMap(({ open, close }) => [open.from, close.from]));
    const taken = new Set<number>();
    const inside = state.sliceDoc(target.from, target.to);
    for (const run of inside.matchAll(/`+/g)) {
        if (!merged.has(target.from + run.index)) taken.add(run[0].length);
    }
    for (const run of shortest ? [] : strayBackticks(state, tree, block)) {
        if (run.from >= target.from && run.from < target.to) continue;
        if (!escaped.has(run.from)) taken.add(run.to - run.from);
    }
    let length = characters.length;
    while (taken.has(length)) length++;
    wrap.marker = "`".repeat(length);
    let content = inside;
    for (const { open, close } of [...wrap.merged].reverse()) {
        content =
            content.slice(0, open.from - target.from) +
            content.slice(open.to - target.from, close.from - target.from) +
            content.slice(close.to - target.from);
    }
    wrap.pad = content.startsWith("`") || content.endsWith("`");
    return wrap;
};

/**
 * Whether the toolbar's empty pair at a point would open a fence: three backticks or tildes or
 * more that start a line with text after them (and, for backticks, no backtick there). The fence
 * takes the rest of the block, and the pair never reads. A pair alone on its line is the
 * toolbar's empty pair still. On a continuation line the pair must start the line's text,
 * not indented past the block's (`indentedPast`: `a\n    ~~~~b` is the paragraph's text), and a
 * list marker there is text too (`a\n2. ~~~~b`). With `close`, the opener of a pair with text
 * whose closer is there: its marker alone is the run, and a closer on the line is in the info
 * string (`a\n ```</b>\nc```` opens a fence, `a\n ```b``` ` doesn't).
 */
export const opensFence = (
    state: EditorState,
    block: Span,
    at: number,
    marker: string,
    close?: number,
): boolean => {
    const char = marker.charAt(0);
    const run = close === undefined ? 2 * marker.length : marker.length;
    if ((char !== "`" && char !== "~") || run < 3) return false;
    const line = state.doc.lineAt(at);
    const end = Math.min(line.to, block.to);
    const rest = state.sliceDoc(at, end);
    if (close !== undefined && close <= end && char === "`") return false;
    if (!rest.trim()) return false;
    if (line.from > block.from) {
        if (at !== lineContentStart(state, block, line)) return false;
        if (indentedPast(state, block, line, at)) return false;
    } else if (!FENCE_PREFIX.test(state.sliceDoc(line.from, at))) {
        return false;
    }
    return char === "~" || !rest.includes("`");
};

/** What may come before a fence on its line: spaces and tabs, quote markers and list markers. */
const FENCE_PREFIX = /^(?:[ \t]*(?:>|(?:[-+*]|\d{1,9}[.)])(?=[ \t])))*[ \t]*$/;

/**
 * The toolbar's empty code pair at a point. It is one run of backticks, which a run of the same
 * length anywhere in the block could pair with (a stray one, or one a removal frees), so it takes
 * a length no run in the block has, nor any in `taken` (the markers of other new pairs).
 * When that run would open a fence, the pair is `unread`.
 */
export const emptyCodePair = (
    state: EditorState,
    tree: Tree,
    block: Span,
    at: number,
    characters: string,
    taken: Set<number> = new Set(),
): Wrap => {
    const lengths = new Set(backtickRuns(state, tree, block).map((run) => run.to - run.from));
    let length = characters.length;
    while (lengths.has(2 * length) || taken.has(2 * length)) length++;
    const marker = "`".repeat(length);
    const wrap: Wrap = { from: at, to: at, marker, pad: false, merged: [], escapes: [] };
    if (opensFence(state, block, at, marker)) wrap.unread = true;
    return wrap;
};

/** The runs of backticks in a block, found once per block. */
const backtickRuns = (state: EditorState, tree: Tree, block: Span): Span[] =>
    cached(state, tree, `backtick runs ${block.from}-${block.to}`, () =>
        [...state.sliceDoc(block.from, block.to).matchAll(/`+/g)].map((run) => ({
            from: block.from + run.index,
            to: block.from + run.index + run[0].length,
        })),
    );

/** The runs of backticks in a block that no code span holds, found once per block. */
const strayBackticks = (state: EditorState, tree: Tree, block: Span): Span[] =>
    cached(state, tree, `backticks ${block.from}-${block.to}`, () =>
        backtickRuns(state, tree, block).filter((run) => isLiteral(state, tree, run.from)),
    );

/**
 * Whether merging a pair would change the blocks: a continuation line without its marker would
 * be blank, which ends the paragraph (`` `\n` `` alone on its lines), or would open a quote, list,
 * heading or fence (`_>_` at a line's start, `` `**`` `` that leaves three backticks; not on a
 * line indented past the block's, `indentedPast`). Such a pair stays, nested in the new one, since
 * a new pair keeps the blocks as they are.
 */
const uncoversBlock = (state: EditorState, block: Span, target: Span, pair: Pair): boolean =>
    [pair.open, pair.close].some((mark) => {
        // The new marker takes the place of a marker at the target's edge.
        if (mark.from === target.from || mark.to === target.to) return false;
        const line = state.doc.lineAt(mark.from);
        if (line.from <= block.from) return false;
        const start = lineContentStart(state, block, line);
        const end = Math.min(line.to, block.to);
        let rest = "";
        for (let at = start; at < end; at++) {
            if (at === pair.open.from || at === pair.close.from) {
                at = (at === pair.open.from ? pair.open.to : pair.close.to) - 1;
            } else {
                rest += charAt(state, at);
            }
        }
        if (!rest.trim()) return true;
        if (indentedPast(state, block, line, start)) return false;
        const top = markdownLanguage.parser.parse(`x\n${rest}`).topNode;
        return top.firstChild?.name !== "Paragraph" || top.firstChild.nextSibling !== null;
    });

/**
 * A marker character at a position that no parsed span owns, no backslash escapes and no code
 * span or other literal text holds: a backslash there would change the code's text, and a
 * backtick in a code span's content can't close a new code pair.
 */
const isLiteral = (state: EditorState, tree: Tree, position: number): boolean => {
    for (let node: SyntaxNode | null = tree.resolveInner(position, 1); node; node = node.parent) {
        if (node.name.endsWith("Mark") || node.name === "Escape" || LITERAL_NODES.has(node.name)) {
            return false;
        }
    }
    return backslashesBefore(state, position, 0) % 2 === 0;
};

/**
 * The literal marker characters in a run that touches a target's edges and, with `inside`, in
 * the target.
 */
const literalsAround = (
    state: EditorState,
    tree: Tree,
    block: Span,
    target: Span,
    char: string,
    inside: boolean,
): number[] => {
    const found = new Set<number>();
    const walk = (from: number, step: -1 | 1, stop: number) => {
        for (let at = from; at !== stop && charAt(state, at) === char; at += step) {
            if (!isLiteral(state, tree, at)) break;
            found.add(at);
        }
    };
    walk(target.from - 1, -1, block.from - 1);
    walk(target.to, 1, block.to);
    for (let at = target.from; inside && at < target.to; at++) {
        if (charAt(state, at) === char && isLiteral(state, tree, at)) found.add(at);
    }
    return [...found].sort((a, b) => a - b);
};

/**
 * The characters of configured marker text, in or touching a target, that no text pair owns, no
 * backslash escapes and no code span or other literal text holds: next to the new marker they
 * would make a longer run, which is literal, so they get a backslash too (`=` + `==`
 * gives `==\===`).
 */
const textLiteralsAround = (
    state: EditorState,
    tree: Tree,
    block: Span,
    target: Span,
    characters: string,
): number[] => {
    const owned = new Set<number>();
    const opened = readFromInsideLine(state, block.from);
    for (const [open, close] of textPairs(state, tree, block, target, characters, opened)) {
        for (let at = 0; at < characters.length; at++) owned.add(open + at).add(close + at);
    }
    const free = (at: number) =>
        characters.includes(charAt(state, at)) &&
        isEscapable(charAt(state, at)) &&
        !owned.has(at) &&
        isTextLiteral(state, tree, at);
    const found: number[] = [];
    for (let at = target.from - 1; at >= block.from && free(at); at--) found.push(at);
    for (let at = target.from; at < target.to; at++) if (free(at)) found.push(at);
    for (let at = target.to; at < block.to && free(at); at++) found.push(at);
    return found.sort((a, b) => a - b);
};

/**
 * Whether a character of a configured marker's text is literal: in no code span or other literal
 * node, not escaped, and no marker of a parsed span (an italic's `*`, or `~~` where
 * `~` is configured). Lezer's
 * subscript and superscript marks are text to the toolbar: configured `~` pairs by the GFM
 * rules instead (`~ab~~` has no pair, so its tildes get backslashes).
 */
const isTextLiteral = (state: EditorState, tree: Tree, position: number): boolean => {
    for (let node: SyntaxNode | null = tree.resolveInner(position, 1); node; node = node.parent) {
        if (node.name === "Escape" || LITERAL_NODES.has(node.name)) return false;
        if (node.name.endsWith("Mark") && !SUB_SUPER_MARKS.has(node.name)) return false;
    }
    return backslashesBefore(state, position, 0) % 2 === 0;
};

const SUB_SUPER_MARKS = new Set(["SubscriptMark", "SuperscriptMark"]);

/** The pairs styled with these markers that lie whole inside the target. */
const innerPairs = (state: EditorState, tree: Tree, target: Span, characters: string): Pair[] => {
    const pairs: Pair[] = [];
    eachNodeIn(tree, target.from, target.to, (ref) => {
        if (ref.name === "HTMLTag") return false;
        if (ref.from < target.from || target.to < ref.to || !STYLE_NODES.has(ref.name)) return;
        const pair = stylePair(state, ref.node, characters);
        if (pair) pairs.push(pair);
    });
    return pairs;
};

/**
 * Widens a target over the spans of the style right next to it whose markers use the same
 * character: the new markers would join theirs into one run, which re-pairs (`~~a~~` + `b` would
 * give `~~a~~~~b~~`, where the first span no longer parses), so they merge instead.
 * A neighbour whose far marker belongs to a longer run stays out.
 */
const widenOverSameStyle = (
    state: EditorState,
    tree: Tree,
    target: Span,
    characters: string,
): Span => {
    const style = styleOf(characters);
    const char = characters.charAt(0);
    const neighbour = (position: number, side: -1 | 1): SyntaxNode | null => {
        if (charAt(state, side < 0 ? position - 1 : position) !== char) return null;
        for (
            let node: SyntaxNode | null = tree.resolveInner(position, side);
            node;
            node = node.parent
        ) {
            if ((side < 0 ? node.to : node.from) !== position) return null;
            if (NODE_STYLES[node.name] !== style) continue;
            const outside = side < 0 ? charBefore(state, node.from) : charAt(state, node.to);
            return outside === char ? null : node;
        }
        return null;
    };
    const before = neighbour(target.from, -1);
    const after = neighbour(target.to, 1);
    return { from: before?.from ?? target.from, to: after?.to ?? target.to };
};

/**
 * Widens a target over the pairs of marker text it cuts, as over a styled span:
 * `x ==a` in `x ==a y== z` + `==` becomes `x ==a y==`, whose pair then merges. A target inside a
 * pair's text stays.
 */
const widenOverTextPairs = (
    state: EditorState,
    tree: Tree,
    block: Span,
    target: Span,
    characters: string,
): Span => {
    const opened = readFromInsideLine(state, block.from);
    const pairs = textPairs(state, tree, block, target, characters, opened);
    const length = characters.length;
    let { from, to } = target;
    for (;;) {
        let changed = false;
        for (const [open, close] of pairs) {
            const end = close + length;
            if (to <= open || end <= from) continue;
            if (from <= open && end <= to) continue;
            if (open + length <= from && to <= close) continue;
            from = Math.min(from, open);
            to = Math.max(to, end);
            changed = true;
        }
        if (!changed) return { from, to };
        // What the wider target now cuts widens it too.
        ({ from, to } = widenToAtom(state, tree, block, { from, to }));
    }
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
    block: Span,
    target: Span,
    characters: string,
): Span => {
    const char = characters.charAt(0);
    let { from, to } = target;
    const touchesBefore = from > block.from && charAt(state, from - 1) === char;
    const touchesAfter = to < block.to && charAt(state, to) === char;
    const before = touchesBefore ? unsplittableAt(tree, from - 1) : null;
    const after = touchesAfter ? unsplittableAt(tree, to) : null;
    for (const node of [before, after]) {
        if (!node) continue;
        from = Math.max(block.from, Math.min(from, node.from));
        to = Math.min(block.to, Math.max(to, node.to));
    }
    return widenToAtom(state, tree, block, { from, to });
};

/**
 * Widens the target over the letters and digits that touch its edges: a marker between
 * punctuation and a letter can't open or close (`foo*(bar*)`), one before the letter can. The
 * parser reads characters outside the BMP (emoji) as letters there too.
 */
const widenOverWords = (state: EditorState, tree: Tree, block: Span, target: Span): Span => {
    const wordLike = (char: string) => isWordCharacter(char) || char.length === 2;
    let { from, to } = target;
    while (from > block.from && wordLike(charBefore(state, from))) {
        from -= charBefore(state, from).length;
    }
    while (to < block.to && wordLike(charAfter(state, to))) to += charAfter(state, to).length;
    return trimBackslash(state, widenToAtom(state, tree, block, { from, to }));
};

/**
 * Widens the target to the whitespace-delimited text around it in its block. A pair that starts
 * or ends on punctuation next to a letter (`*(*a)`) can't parse, but one around the whole token
 * can.
 */
const widenToToken = (state: EditorState, tree: Tree, block: Span, target: Span): Span => {
    let { from, to } = target;
    const start = Math.max(block.from, lineContentStart(state, block, state.doc.lineAt(from)));
    const end = Math.min(block.to, state.doc.lineAt(to).to);
    while (from > start && !isSpace(charAt(state, from - 1))) from--;
    while (to < end && !isSpace(charAt(state, to))) to++;
    return trimBackslash(state, widenToAtom(state, tree, block, { from, to }));
};

/**
 * Widens the target to the content of the lines of its block it lies on, or with `all` to the
 * whole block, without the whitespace at the edges: stray markers can leave no pair inside a line
 * that parses (`~~*~~ 2` + `*` in `😀~~c ~~*~~ 2`), but escaped, one around the whole line can.
 */
const widenToLines = (
    state: EditorState,
    tree: Tree,
    block: Span,
    target: Span,
    all: boolean,
): Span => {
    const first = state.doc.lineAt(all ? block.from : target.from);
    let from = Math.max(block.from, lineContentStart(state, block, first));
    let to = Math.min(block.to, state.doc.lineAt(all ? block.to : target.to).to);
    while (from < to && isSpace(charAt(state, from))) from++;
    while (to > from && isSpace(charAt(state, to - 1))) to--;
    from = Math.min(from, target.from);
    to = Math.max(to, target.to);
    return trimBackslash(state, widenToAtom(state, tree, block, { from, to }));
};

/** The brackets a link is made of. */
const LINK_BRACKETS = [
    ["[", "]"],
    ["(", ")"],
] as const;

/**
 * Widens the target to its token, and on over the other bracket of each square bracket or
 * parenthesis it leaves unmatched on its line, so new markers don't make a link of the brackets
 * (`- [ ]` with the cursor after `]` gets `- **[ ]**`, not `- [ **]**`).
 */
const widenOverBrackets = (state: EditorState, tree: Tree, block: Span, target: Span): Span => {
    let { from, to } = widenToToken(state, tree, block, target);
    const start = Math.max(block.from, lineContentStart(state, block, state.doc.lineAt(from)));
    const end = Math.min(block.to, state.doc.lineAt(to).to);
    const unescaped = (position: number) => backslashesBefore(state, position, start) % 2 === 0;
    let changed = true;
    while (changed) {
        for (const [open, close] of LINK_BRACKETS) {
            let depth = 0;
            let missing = 0;
            for (let position = from; position < to; position++) {
                const char = charAt(state, position);
                if (!unescaped(position)) continue;
                if (char === open) depth++;
                else if (char === close && depth > 0) depth--;
                else if (char === close) missing++;
            }
            for (let position = from - 1; missing > 0 && position >= start; position--) {
                const char = charAt(state, position);
                if (!unescaped(position)) continue;
                if (char === close) missing++;
                else if (char === open && --missing === 0) from = position;
            }
            for (let position = to; depth > 0 && position < end; position++) {
                const char = charAt(state, position);
                if (!unescaped(position)) continue;
                if (char === open) depth++;
                else if (char === close && --depth === 0) to = position + 1;
            }
        }
        const wide = widenToToken(state, tree, block, { from, to });
        changed = wide.from < from || wide.to > to;
        ({ from, to } = wide);
    }
    return { from, to };
};

/**
 * Whether a span that shares a marker with a run next to it reads active at the toggled
 * selection, `from`..`to` with the new markers: the selection, as it is or moved past the marker
 * characters at its edges, must lie inside it. `~*` + `**` gives `**~***`, whose bold
 * leaves the old star out. Moved, it must not also lie in a span of the style around it as it
 * is, which reads first: `2_` + `__` inside a bold gives `__2___`, read as the outer bold.
 */
const readsAfter = (text: string, span: SyntaxNode, from: number, to: number): boolean => {
    if (span.from <= from && to <= span.to) return true;
    // A span of the style around it that holds the selection as it is reads first.
    for (let up = span.parent; up; up = up.parent) {
        if (NODE_STYLES[up.name] === NODE_STYLES[span.name] && up.from <= from && to <= up.to) {
            return false;
        }
    }
    while (from < to && isMarkerCharacter(text.charAt(from))) from++;
    while (to > from && isMarkerCharacter(text.charAt(to - 1))) to--;
    return from < to && span.from <= from && to <= span.to;
};

/** A table's delimiter row: dashes between pipes, at least one pipe. */
const DELIMITER_ROW = /^(?=[^|]*\|)\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;

/** A line's text without its quote markers and indentation (a deep `>` is text). */
const lineText = (state: EditorState, line: Line): string =>
    state.sliceDoc(linePrefixEnd(state, line), line.to);

/**
 * A line GFM reads as a table's delimiter row: dashes between pipes, under a line with as many
 * cells (the header row), counted as Lezer counts them (a pipe after an even run of backslashes
 * splits cells: `a \\| b` has two).
 */
const isDelimiterRow = (state: EditorState, line: Line): boolean => {
    const text = lineText(state, line);
    if (!DELIMITER_ROW.test(text) || line.number === 1) return false;
    return rowCells(lineText(state, state.doc.line(line.number - 1))) === rowCells(text);
};

/** A block's content as `wrapsRender` parses it, without new pairs. */
const contentText = (state: EditorState, block: Span): string => {
    let text = contentLead(state, block);
    for (let line = state.doc.lineAt(block.from); ; line = state.doc.line(line.number + 1)) {
        if (line.from > block.from) text += "\n" + continuationLead(state, block, line);
        if (isLazyUnderline(state, block, line)) text += "\\";
        text += state.sliceDoc(lineContentStart(state, block, line), Math.min(line.to, block.to));
        if (line.to >= block.to) break;
    }
    return text + underlineAfter(state, block);
};

/** `tables` of a block's content without new pairs, by document and block (one parse each). */
const bareTableCounts = new WeakMap<EditorState["doc"], Map<string, number>>();

const bareTables = (state: EditorState, block: Span): number => {
    let counts = bareTableCounts.get(state.doc);
    if (!counts) bareTableCounts.set(state.doc, (counts = new Map()));
    const key = `${block.from}-${block.to}`;
    let count = counts.get(key);
    if (count === undefined) {
        count = tables(markdownLanguage.parser.parse(contentText(state, block)));
        counts.set(key, count);
    }
    return count;
};

/** How many tables a parse holds at its top level. */
const tables = (tree: Tree): number => {
    let count = 0;
    for (let node = tree.topNode.firstChild; node; node = node.nextSibling) {
        if (node.name === "Table") count++;
    }
    return count;
};

/**
 * Whether the middle of an empty pair, `cursor` in the parsed `text`, is still the toolbar's
 * empty pair: in no fenced code, in no marker of a span whose content holds a letter or digit
 * (as when an empty code pair takes a run a removal leaves as its partner), and with no
 * marker character right outside the run that mirrors around it, which the pressed state
 * doesn't read as one (`` `~~|~~`~~ ``). Two empty pairs that pair with each other around plain
 * text (two empty code pairs of one length) still hold, as the toolbar has always left them,
 * until something is typed into one; `empty` holds where the empty pairs start. Around markup,
 * they would make it code text, so they don't.
 */
const emptyHolds = (text: string, tree: Tree, cursor: number, empty: Set<number>): boolean => {
    const node = tree.resolveInner(cursor, 1);
    for (let up: SyntaxNode | null = node; up; up = up.parent) {
        if (up.name === "FencedCode" || up.name === "CodeBlock") return false;
    }
    let size = 0;
    while (
        isMarkerCharacter(text.charAt(cursor - size - 1)) &&
        text.charAt(cursor - size - 1) === text.charAt(cursor + size)
    ) {
        size++;
    }
    const outside = [text.charAt(cursor - size - 1), text.charAt(cursor + size)];
    if (outside.some(isMarkerCharacter)) return false;
    const span = node.parent;
    if (!span || !STYLE_NODES.has(span.name) || !isMarkNode(node, cursor)) return true;
    const [open, close] = [span.firstChild, span.lastChild];
    if (open && close && empty.has(open.from) && empty.has(close.from)) {
        if (!/[*_~`<[\\]/.test(text.slice(open.to, close.from))) return true;
    }
    const content = nestableContent(span) ?? span;
    return !hasWordCharacter(text.slice(content.from, content.to));
};

/**
 * Parses a block's content once with every new pair in `wraps` (and any empty pair) in place, to
 * see which pairs hold: each must read as a span of the style that takes part of each of its
 * markers (`*` + `**~b~**` reads as `*(**~b~**)*`) and reads active at the toggled selection, or
 * with `exact`, whose markers are exactly the new ones; an empty pair must hold as `emptyHolds`
 * says. Markers the parser doesn't know must pair by `markerTextPairs`. Text in `cuts` (the
 * markers other ranges remove) is left out, or replaced with a cut's `insert` (the escapes that
 * keep the blocks as those removals would leave them). The content leaves out the prefixes
 * of continuation lines (quote markers, list indentation), which would otherwise read as code or
 * quotes on their own.
 */
export const wrapsRender = (
    state: EditorState,
    block: Span,
    wraps: Wrap[],
    characters: string,
    exact = false,
    cuts: (Span & { insert?: string })[] = [],
): boolean[] => {
    // The editor's markdown grammar (GFM, as easymde.ts sets it up) without the HTML parser it
    // nests into every tag, which adds nothing to the inline structure read here and makes a line
    // of tags twenty times slower to parse.
    if (!state.facet(language)) return wraps.map(() => true);
    const edits: {
        at: number;
        to: number;
        insert: string;
        order: number;
        wrap: number;
        side: number;
    }[] = [];
    // Two pairs that escape one character escape it once.
    const escaped = new Set<number>();
    wraps.forEach((wrap, index) => {
        if (wrap.from === wrap.to) {
            edits.push({
                at: wrap.from,
                to: wrap.from,
                insert: wrap.marker + wrap.marker,
                order: 1,
                wrap: index,
                side: 0,
            });
            return;
        }
        const space = wrap.pad ? " " : "";
        edits.push({
            at: wrap.from,
            to: wrap.from,
            insert: wrap.marker + space,
            order: 1,
            wrap: index,
            side: -1,
        });
        edits.push({
            at: wrap.to,
            to: wrap.to,
            insert: space + wrap.marker,
            order: 0,
            wrap: index,
            side: 1,
        });
        for (const at of wrap.escapes) {
            if (escaped.has(at)) continue;
            escaped.add(at);
            edits.push({ at, to: at, insert: "\\", order: 2, wrap: -1, side: 0 });
        }
        for (const { open, close } of wrap.merged) {
            for (const mark of [open, close])
                edits.push({ at: mark.from, to: mark.to, insert: "", order: 3, wrap: -1, side: 0 });
        }
    });
    for (const { from, to, insert = "" } of cuts) {
        edits.push({ at: from, to, insert, order: insert ? 2 : 3, wrap: -1, side: 0 });
    }
    // A lazy underline line that the new pairs leave as it is (one they change is no underline;
    // `- ``` ` is a list item, which the escape would hide).
    for (let line = state.doc.lineAt(block.from); line.to < block.to;) {
        line = state.doc.line(line.number + 1);
        if (!isLazyUnderline(state, block, line)) continue;
        const at = lineContentStart(state, block, line);
        const end = line.to;
        if (edits.some((edit) => edit.at >= at && edit.at <= end)) continue;
        edits.push({ at, to: at, insert: "\\", order: 4, wrap: -1, side: 0 });
    }
    edits.sort((a, b) => a.at - b.at || a.order - b.order);
    const opens = wraps.map(() => -1);
    const closes = wraps.map(() => -1);
    let text = "";
    text += contentLead(state, block);
    let next = 0;
    // A pair after the block's trailing whitespace (an empty pair at `a |`) is in it too.
    const last = state.doc.lineAt(block.to).to;
    const blockEnd = Math.max(
        block.to,
        ...edits.flatMap((edit) => (edit.at <= last ? [edit.at] : [])),
    );
    for (let line = state.doc.lineAt(block.from); ; line = state.doc.line(line.number + 1)) {
        let position = lineContentStart(state, block, line);
        const end = Math.min(line.to, blockEnd);
        // What stands in for a continuation line's prefix goes before any marker at its start.
        if (line.from > block.from) text += "\n" + continuationLead(state, block, line);
        for (let edit = edits[next]; edit && edit.at <= end; edit = edits[++next]) {
            text += state.sliceDoc(position, edit.at);
            position = Math.max(position, edit.to);
            if (edit.side <= 0 && edit.wrap >= 0) opens[edit.wrap] = text.length;
            text += edit.insert;
            if (edit.side > 0) closes[edit.wrap] = text.length;
        }
        text += state.sliceDoc(position, end);
        if (line.to >= block.to) break;
    }
    text += underlineAfter(state, block);
    // A marker or escape in a line of a paragraph or heading that GFM reads as a table's header
    // or delimiter row (Lezer read the lines as text, a setext heading's, and splits
    // the blocks around them anew once a row's cells change). A table cell is one line; a block
    // that a long line's window starts goes on from lines before it.
    const oneLine =
        state.doc.lineAt(block.from).number === state.doc.lineAt(block.to).number &&
        !isWindowStart(state, block.from);
    const inTableRow = (position: number): boolean => {
        if (oneLine) return false;
        const line = state.doc.lineAt(position);
        if (isDelimiterRow(state, line)) return true;
        return (
            line.number < state.doc.lines && isDelimiterRow(state, state.doc.line(line.number + 1))
        );
    };
    // A continuation line that could open a block gets four spaces before it in the parse above
    // (`continuationLead`), which hides a fence a new opener at its start opens in the document.
    const allowed = wraps.map(
        (wrap) =>
            ![wrap.from, wrap.to, ...wrap.escapes].some(inTableRow) &&
            (wrap.from === wrap.to || !opensFence(state, block, wrap.from, wrap.marker, wrap.to)),
    );
    if (!isMarkdownMarker(characters)) {
        const literal: Span[] = [];
        const parsed = markdownLanguage.parser.parse(text);
        // Marker text pairs know no blocks: new text that makes a table of the content (a pipe
        // between two new markers makes the line a header row with as many cells as the delimiter
        // row below) holds no pair.
        const made = tables(parsed);
        if (made > 0 && made !== bareTables(state, block)) return wraps.map(() => false);
        parsed.iterate({
            enter: (ref) => {
                if (!LITERAL_NODES.has(ref.name)) return;
                literal.push({ from: ref.from, to: ref.to });
                return false;
            },
        });
        const pairs = new Set(
            markerTextPairs(text, literal, characters).map(([open, close]) => `${open}-${close}`),
        );
        return wraps.map((wrap, index) => {
            const close = (closes[index] ?? 0) - wrap.marker.length;
            // A pair longer than the reading's reach would read as none: its markers
            // and target, with every escape counted in.
            const length = wrap.to - wrap.from + 2 * wrap.marker.length + wrap.escapes.length;
            if (length > TEXT_PAIR_REACH) return false;
            return !!allowed[index] && pairs.has(`${opens[index] ?? -1}-${close}`);
        });
    }
    const style = styleOf(characters);
    const found = wraps.map(() => false);
    const byOpen = new Map(
        opens.flatMap((at, index) => {
            const wrap = wraps[index];
            return wrap && wrap.from < wrap.to ? [[at, index] as const] : [];
        }),
    );
    const tree = markdownLanguage.parser.parse(text);
    // An empty pair holds while it opens no fence and pairs into no span with text around its
    // middle.
    const empty = new Set(opens.filter((_, index) => wraps[index]?.from === wraps[index]?.to));
    wraps.forEach((wrap, index) => {
        if (wrap.from === wrap.to) {
            const middle = (opens[index] ?? 0) + wrap.marker.length;
            found[index] = emptyHolds(text, tree, middle, empty);
        }
    });
    tree.iterate({
        enter: (ref) => {
            if (ref.name === "HTMLTag") return false;
            if (NODE_STYLES[ref.name] !== style) return;
            for (let at = ref.from; at > ref.from - 3 && at >= 0; at--) {
                const index = byOpen.get(at);
                if (index === undefined) continue;
                const wrap = wraps[index];
                const close = closes[index] ?? -1;
                if (!wrap || ref.from >= at + wrap.marker.length) continue;
                if (ref.to > close || ref.to <= close - wrap.marker.length) continue;
                const open = ref.node.firstChild;
                const last = ref.node.lastChild;
                const start = opens[index] ?? 0;
                found[index] ||=
                    open !== null &&
                    last !== null &&
                    text.slice(open.from, open.to) === wrap.marker &&
                    text.slice(last.from, last.to) === wrap.marker &&
                    (exact
                        ? open.from === start && last.to === close
                        : readsAfter(text, ref.node, start, close));
            }
        },
    });
    return found.map((holds, index) => holds && !!allowed[index]);
};
