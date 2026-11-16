/**
 * Where a new style pair goes: the text it wraps (the selection widened to words, the word or
 * token at a cursor, never cutting a span, link or literal node) and how it goes around that text
 * so that the parser reads it as one span.
 */

import { language } from "@codemirror/language";
import { EditorState } from "@codemirror/state";

import { lineContentStart, type Part, trimPart } from "./markdown-blocks.js";
import {
    atomAround,
    backslashesBefore,
    charAfter,
    charAt,
    charBefore,
    isMarkdownMarker,
    isMarkerCharacter,
    isMarkerText,
    isMarkNode,
    isMirrored,
    isSpace,
    isWordCharacter,
    nestableContent,
    NODE_STYLES,
    type Pair,
    type Span,
    STYLE_NODES,
    styleOf,
    stylePair,
    type SyntaxNode,
    type Tree,
} from "./markdown-inline.js";

/** Where a new pair goes: around `from`..`to`, dropping the same-style pairs in `merged`. */
export interface Wrap extends Span {
    merged: Pair[];
}

const WORD_PART = "[\\p{L}\\p{N}\\p{M}\\u200c\\u200d]+";

/** A joiner run: `_ ' - . ’` and backslash escapes, or `,` `:` between digits (R3l). */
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
    if (isAtEmptyPoint(state, cursor)) return { from: cursor, to: cursor };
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
 * The element an HTML tag opens or closes, when its other tag is on the same line in the block;
 * else the tag.
 */
const htmlElement = (state: EditorState, tree: Tree, block: Span, tag: SyntaxNode): Span => {
    const line = state.doc.lineAt(tag.from);
    const open: { from: number; name: string }[] = [];
    let element: Span = { from: tag.from, to: tag.to };
    tree.iterate({
        from: Math.max(line.from, block.from),
        to: Math.min(line.to, block.to),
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
 * Widens a target until it cuts through no styled span, link, code span, autolink, URL, HTML
 * tag (or element, when its other tag is on the same line), comment, entity, emoji, image or
 * escape. Taking a span's marker without the whole span counts as cutting it, and so does
 * splitting a run of one marker character, which CommonMark reads as a whole.
 */
const widenToAtom = (state: EditorState, tree: Tree, block: Span, target: Span): Span => {
    let { from, to } = target;
    let changed = true;
    while (changed) {
        changed = false;
        tree.iterate({
            from,
            to,
            enter: (ref) => {
                const node = linkOfPart(ref.node) ?? ref.node;
                if (!UNSPLITTABLE_NODES.has(node.name)) return;
                if (node.to <= from || to <= node.from) return;
                const span = node.name === "HTMLTag" ? htmlElement(state, tree, block, node) : node;
                if (from <= span.from && span.to <= to) return;
                const content = nestableContent(node);
                if (content && content.from <= from && to <= content.to) return;
                from = Math.min(from, span.from);
                to = Math.max(to, span.to);
                changed = true;
            },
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
 * characters that mirror (`x *|*a` gets no empty pair).
 */
const isAtEmptyPoint = (state: EditorState, cursor: number): boolean => {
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
 * Picks how a new pair goes around the target so that it parses as one span. When the plain wrap
 * doesn't parse, the target first takes in the span whose markers its new markers would touch,
 * since CommonMark reads touching markers of one character as one run (italic on the code in
 * `` **a**`b` `` gives `` ***a**`b`* ``), then grows to the whitespace-delimited token (`*(*a)`
 * can't parse, `*(a)*` can), and when unmatched markers in the token break that, only over the
 * letters that touch it. At each step, pairs of the same style inside the target make way for
 * the new one when nesting can't parse, since it already gives their text the style
 * (`~~(~~*a*~~)~~` becomes `~~(*a*)~~`). Markers the parser doesn't know go around the target.
 */
export const wrapTarget = (
    state: EditorState,
    tree: Tree,
    block: Span,
    target: Span,
    characters: string,
): Wrap => {
    if (!isMarkdownMarker(characters)) return { ...target, merged: [] };
    const options = [
        () => target,
        () => widenOverNeighbours(state, tree, block, target, characters),
        () => widenToToken(state, tree, block, target),
        () => widenOverWords(state, tree, block, target),
    ];
    for (const next of options) {
        const option = next();
        const plain = { ...option, merged: [] };
        if (wrapsRender(state, block, [plain], characters)[0]) return plain;
        const merged = innerPairs(state, tree, option, characters);
        const wrap = { ...option, merged };
        if (merged.length > 0 && wrapsRender(state, block, [wrap], characters)[0]) return wrap;
    }
    return { ...target, merged: [] };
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
    const start = Math.max(block.from, lineContentStart(block, state.doc.lineAt(from)));
    const end = Math.min(block.to, state.doc.lineAt(to).to);
    while (from > start && !isSpace(charAt(state, from - 1))) from--;
    while (to < end && !isSpace(charAt(state, to))) to++;
    return trimBackslash(state, widenToAtom(state, tree, block, { from, to }));
};

/**
 * Parses a block's content once with every new pair in `wraps` (and any empty pair) in place, to
 * see which pairs hold: each must read as a span of the style that takes part of each of its
 * markers (`*` + `**~b~**` reads as `*(**~b~**)*`). The content leaves out the prefixes of
 * continuation lines (quote markers, list indentation), which would otherwise read as code or
 * quotes on their own.
 */
export const wrapsRender = (
    state: EditorState,
    block: Span,
    wraps: Wrap[],
    characters: string,
): boolean[] => {
    const parser = state.facet(language)?.parser;
    if (!parser) return wraps.map(() => true);
    const edits: {
        at: number;
        to: number;
        insert: string;
        order: number;
        wrap: number;
        side: number;
    }[] = [];
    wraps.forEach((wrap, index) => {
        if (wrap.from === wrap.to) {
            edits.push({
                at: wrap.from,
                to: wrap.from,
                insert: characters + characters,
                order: 1,
                wrap: -1,
                side: 0,
            });
            return;
        }
        edits.push({
            at: wrap.from,
            to: wrap.from,
            insert: characters,
            order: 1,
            wrap: index,
            side: -1,
        });
        edits.push({
            at: wrap.to,
            to: wrap.to,
            insert: characters,
            order: 0,
            wrap: index,
            side: 1,
        });
        for (const { open, close } of wrap.merged) {
            for (const mark of [open, close])
                edits.push({ at: mark.from, to: mark.to, insert: "", order: 3, wrap: -1, side: 0 });
        }
    });
    edits.sort((a, b) => a.at - b.at || a.order - b.order);
    const opens = wraps.map(() => -1);
    const closes = wraps.map(() => -1);
    let text = "";
    let next = 0;
    for (let line = state.doc.lineAt(block.from); ; line = state.doc.line(line.number + 1)) {
        let position = lineContentStart(block, line);
        const end = Math.min(line.to, block.to);
        if (line.from > block.from) text += "\n";
        for (let edit = edits[next]; edit && edit.at <= end; edit = edits[++next]) {
            text += state.sliceDoc(position, edit.at);
            position = Math.max(position, edit.to);
            if (edit.side < 0) opens[edit.wrap] = text.length;
            text += edit.insert;
            if (edit.side > 0) closes[edit.wrap] = text.length;
        }
        text += state.sliceDoc(position, end);
        if (line.to >= block.to) break;
    }
    const style = styleOf(characters);
    const found = wraps.map(() => false);
    const byOpen = new Map(opens.map((at, index) => [at, index]));
    parser.parse(text).iterate({
        enter: (ref) => {
            if (NODE_STYLES[ref.name] !== style) return;
            for (let at = ref.from; at > ref.from - 3 && at >= 0; at--) {
                const index = byOpen.get(at);
                if (index === undefined) continue;
                const close = closes[index] ?? -1;
                if (ref.from >= at + characters.length) continue;
                if (ref.to > close || ref.to <= close - characters.length) continue;
                const open = ref.node.firstChild;
                const last = ref.node.lastChild;
                found[index] ||=
                    open !== null &&
                    last !== null &&
                    text.slice(open.from, open.to) === characters &&
                    text.slice(last.from, last.to) === characters;
            }
        },
    });
    return found;
};
