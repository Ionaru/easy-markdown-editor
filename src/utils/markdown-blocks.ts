/**
 * The blocks a selection touches, for the toolbar's style toggles: inline styles live inside one
 * block's inline content (a paragraph, heading, task, table cell), so a selection splits into one
 * part per block, a cursor in block syntax acts at the start of the block's content, and code and
 * HTML blocks hold no styles.
 */

import { ensureSyntaxTree, language, syntaxTree } from "@codemirror/language";
import { EditorState, type Line } from "@codemirror/state";

import {
    charAt,
    eachNodeIn,
    isMarkerCharacter,
    isSpace,
    type Span,
    type SyntaxNode,
    type Tree,
} from "./markdown-inline.js";

/**
 * One block's share of a selection range: a span of its inline content, or a cursor. `block` is
 * the block's inline content, or null where there is none yet (a blank line, an empty list item).
 */
export interface Part extends Span {
    block: Span | null;
}

/** Blocks whose content is inline text that styles apply to. */
const INLINE_BLOCKS = new Set([
    "Paragraph",
    "Task",
    "ATXHeading1",
    "ATXHeading2",
    "ATXHeading3",
    "ATXHeading4",
    "ATXHeading5",
    "ATXHeading6",
    "SetextHeading1",
    "SetextHeading2",
    "TableCell",
]);

/** Blocks that hold no inline styles: toggling leaves them alone. */
const PLAIN_BLOCKS = new Set([
    "FencedCode",
    "CodeBlock",
    "HTMLBlock",
    "CommentBlock",
    "ProcessingInstructionBlock",
    "LinkReference",
    "HorizontalRule",
]);

/** Blocks that hold other blocks (and tables their rows): where a line's table row or list item is. */
const CONTAINER_BLOCKS = new Set([
    "Document",
    "Blockquote",
    "BulletList",
    "OrderedList",
    "ListItem",
    "Table",
]);

const isLeafBlock = (node: SyntaxNode): boolean =>
    INLINE_BLOCKS.has(node.name) ||
    PLAIN_BLOCKS.has(node.name) ||
    // A table's delimiter row.
    (node.name === "TableDelimiter" && node.parent?.name === "Table");

/** Calls visit on each leaf block the span crosses, in order, until it returns false. */
const eachBlock = (
    tree: Tree,
    from: number,
    to: number,
    visit: (node: SyntaxNode) => boolean,
): void => {
    const walk = (node: SyntaxNode): boolean => {
        if (isLeafBlock(node)) return visit(node);
        for (
            let child = node.childAfter(from);
            child && child.from < to;
            child = child.nextSibling
        ) {
            if (!walk(child)) return false;
        }
        return true;
    };
    walk(tree.topNode);
};

/** The inline content of the block that holds a node, or null outside one. */
export const contentAround = (state: EditorState, node: SyntaxNode): Span | null => {
    for (let block: SyntaxNode | null = node; block; block = block.parent) {
        if (INLINE_BLOCKS.has(block.name)) return inlineContent(state, block);
    }
    return null;
};

/** The inline content of a leaf block, without its markers and edge whitespace; null for none. */
const inlineContent = (state: EditorState, node: SyntaxNode): Span | null => {
    if (!INLINE_BLOCKS.has(node.name)) return null;
    let { from, to } = node;
    if (node.name === "Task") {
        from = node.getChild("TaskMarker")?.to ?? from;
    } else if (node.name.startsWith("ATXHeading")) {
        const marks = node.getChildren("HeaderMark");
        from = marks[0]?.to ?? from;
        const closing = marks.length > 1 ? marks.at(-1) : undefined;
        if (closing) to = closing.from;
    } else if (node.name.startsWith("SetextHeading")) {
        const underline = node.getChild("HeaderMark");
        if (underline) to = state.doc.lineAt(underline.from).from - 1;
    }
    // Only spaces and tabs: a no-break space at the start keeps a line from reading as a block.
    while (from < to && /[ \t]/.test(charAt(state, from))) from++;
    while (to > from && /[ \t]/.test(charAt(state, to - 1))) to--;
    // A task whose text starts on a later line (`- [ ] \n  a`) has its content start there, past
    // the line break and that line's quote markers and indentation.
    if (node.name === "Task" && from < to && charAt(state, from) === "\n") {
        const next = state.doc.lineAt(from + 1);
        from = Math.min(to, lineContentStart({ from: next.from - 1, to }, next));
    }
    return { from, to };
};

/**
 * Where a block's content starts on one of its lines: on a continuation line, after the quote
 * markers and indentation that belong to the blocks around it.
 */
export const lineContentStart = (block: Span, line: Line): number => {
    if (line.from <= block.from) return block.from;
    return line.from + (/^(?:[ \t]*>)*[ \t]*/.exec(line.text)?.[0].length ?? 0);
};

/** Text of a line that would read as a setext underline under a paragraph line (`=`, `---`). */
const isUnderlineText = (text: string): boolean => /^(?:=+|-+)[ \t]*$/.test(text);

/**
 * Whether a continuation line's text, on a line of its own under a paragraph line, starts a block
 * that interrupts the paragraph (a list item with text, heading, quote, fence, thematic break, or
 * after indentation an HTML block). In a block's content such a line is text, indented past the
 * container (they interrupt a paragraph from up to three spaces in), so a parse of the content
 * alone, which leaves the indentation out, indents it by four spaces again. A bare list marker
 * (`*`) interrupts nothing and may be lazy, so it isn't indented: a pair's padding after it
 * (`* ``) makes a list item. `indented`: whitespace came before the text on its line.
 */
const opensBlock = (text: string, indented: boolean): boolean =>
    /^(?:(?:[-+*]|\d{1,9}[.)])[ \t]+\S|#{1,6}(?:[ \t]|$)|```|~~~|>)/.test(text) ||
    /^(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/.test(text) ||
    (indented && /^<[a-zA-Z/!?]/.test(text));

/**
 * A lazy continuation line that would read as a setext underline under the line above (`=`, `-`)
 * in a parse of the content alone: that parse escapes its first character, after any marker a
 * pair puts at its start (indented instead, it would hide the fence `` ```- `` makes).
 */
export const isLazyUnderline = (state: EditorState, block: Span, line: Line): boolean =>
    line.from > block.from &&
    isUnderlineText(state.sliceDoc(lineContentStart(block, line), Math.min(line.to, block.to)));

/**
 * What a parse of a block's content alone puts before its first line: a no-break space where the
 * content follows other syntax on its line (a task box, a heading's `#`, a table's pipe), so the
 * text can't start a block there (`- [x] ```a` is no fence); nothing after container markers
 * only, where a block would start in the document too.
 */
export const contentLead = (state: EditorState, block: Span): string => {
    const line = state.doc.lineAt(block.from);
    const before = state.sliceDoc(line.from, block.from);
    return /^(?:[ \t]*(?:>|(?:[-+*]|\d{1,9}[.)])(?=[ \t]|$)))*[ \t]*$/.test(before) ? "" : "\u00a0";
};

/** The indentation that keeps a continuation line in its paragraph in a parse of the content. */
const CONTINUATION_INDENT = "    ";

/**
 * What a parse of a block's content alone puts before a continuation line's text, which leaves
 * the line's prefix (quote markers, indentation) out: four spaces for a line that could start a
 * block (`opensBlock`); a no-break space for a blank one; one space after a line that ends with
 * an escaped line break, when the line has a prefix. Lezer's subscript (`~a\` then `b~`) runs on
 * over an escaped line break only into a line that starts at its first column, and that space
 * keeps it from running on where it doesn't. Otherwise nothing.
 */
export const continuationLead = (state: EditorState, block: Span, line: Line): string => {
    const start = lineContentStart(block, line);
    const end = Math.min(line.to, block.to);
    const indented = /[ \t]/.test(charAt(state, start - 1));
    const text = state.sliceDoc(start, end);
    if (isUnderlineText(text)) return "";
    if (opensBlock(text, indented)) return CONTINUATION_INDENT;
    // A line of only whitespace that Lezer keeps in the block (after a hard break) would end the
    // paragraph on its own: a no-break space keeps it going, whitespace to the inline parse.
    if (!text.trim()) return "\u00a0";
    if (start === line.from || line.number === 1) return "";
    const above = state.doc.line(line.number - 1);
    let run = 0;
    while (above.to - run > above.from && charAt(state, above.to - run - 1) === "\\") run++;
    return run % 2 === 1 ? " " : "";
};

/**
 * The underline of the setext heading whose content a block is (a line break and the `===` or
 * `---` of the next line), or "". A parse of the content alone ends with it, so its lines stay one
 * heading: on their own they may read as something else (a table, when one of them looks like a
 * delimiter row).
 */
export const underlineAfter = (state: EditorState, block: Span): string => {
    const line = state.doc.lineAt(block.to);
    if (state.sliceDoc(block.to, line.to).trim() !== "" || line.number >= state.doc.lines)
        return "";
    const next = state.doc.line(line.number + 1);
    const start = lineContentStart(block, next);
    const text = state.sliceDoc(start, next.to);
    if (!isUnderlineText(text)) return "";
    // A heading's underline, not a thematic break under a quote or list (`---` after `> a`).
    const mark = syntaxTree(state).resolveInner(start + (text.length - text.trimStart().length), 1);
    return mark.name === "HeaderMark" && mark.parent?.name.startsWith("SetextHeading")
        ? `\n${text.trim()}`
        : "";
};

/**
 * Text that holds only block markers: quote markers, list markers (each followed by whitespace,
 * the last one maybe bare) and a heading's `#`s last. The toolbar's empty pair right after it
 * reads as one (R3h, R4e: `#**|**`, and `***|**` after a bare bullet).
 */
export const isBlockPrefix = (text: string): boolean =>
    /^(?:[ \t]*(?:>|(?:[-+*]|\d{1,9}[.)])(?=[ \t]|$)))*(?:[ \t]*#{1,6}(?=[ \t]|$))?[ \t]*$/.test(
        text,
    );

/** A line that is a thematic break of stars, maybe in a quote or list item (`* ***`, `> *****`). */
export const isStarRule = (text: string): boolean =>
    /^(?:[ \t]*(?:>|(?:[-+]|\d{1,9}[.)])(?=[ \t]|$)))*[ \t]*(?:\*[ \t]*){3,}$/.test(text);

const inPrefix = (state: EditorState, block: Span, position: number): boolean =>
    position < lineContentStart(block, state.doc.lineAt(position));

/**
 * Calls visit for each block's part of the range, in order, until it returns false. A part leaves
 * out the whitespace and continuation-line prefixes at its edges, for reading as for targets.
 */
export const eachPart = (
    state: EditorState,
    tree: Tree,
    range: Span,
    characters: string,
    visit: (part: Part) => boolean,
): void => {
    let found = false as boolean;
    let plain = false as boolean;
    if (range.from < range.to) {
        eachBlock(tree, range.from, range.to, (node) => {
            const block = inlineContent(state, node);
            if (!block) {
                const from = Math.max(range.from, node.from);
                plain ||= state.sliceDoc(from, Math.min(range.to, node.to)).trim() !== "";
                return true;
            }
            const part = trimPart(state, {
                from: Math.max(range.from, block.from),
                to: Math.min(range.to, block.to),
                block,
            });
            if (!part) return true;
            found = true;
            return visit(part);
        });
    }
    // A selection of only whitespace or block syntax acts like a cursor at its start (rule 13), or
    // at its first block syntax when that is on a later line; one that only holds code is left
    // alone.
    if (found || plain) return;
    const text = state.sliceDoc(range.from, range.to);
    const first = range.from + (text.length - text.trimStart().length);
    const start =
        first < range.to && state.doc.lineAt(first).number > state.doc.lineAt(range.from).number
            ? first
            : range.from;
    const part = cursorPart(state, tree, start, characters);
    if (part) visit(part);
};

/** A part without whitespace or continuation-line prefixes at its edges; null when nothing is left. */
export const trimPart = (state: EditorState, part: Part): Part | null => {
    const { block } = part;
    if (!block) return null;
    let { from, to } = part;
    while (from < to && (isSpace(charAt(state, from)) || inPrefix(state, block, from))) from++;
    while (to > from && (isSpace(charAt(state, to - 1)) || inPrefix(state, block, to - 1))) to--;
    return from < to ? { from, to, block } : null;
};

/**
 * Places a collapsed cursor in a block. A cursor in block syntax (a list or quote marker, a
 * heading's `#`, indentation) acts as if at the start of that block's content. A line that holds
 * only the toolbar's empty pair is that pair, whatever block it forms for now. Null inside a block
 * that holds no styles.
 */
const cursorPart = (
    state: EditorState,
    tree: Tree,
    position: number,
    characters: string,
): Part | null => {
    const line = state.doc.lineAt(position);
    const at = (where: number, block: Span | null): Part => ({ from: where, to: where, block });
    const segments: (Part & { content: Span })[] = [];
    let plain = null as SyntaxNode | null;
    let row = null as SyntaxNode | null;
    let underline = null as Span | null;
    // Only through blocks that hold others: a long line's inline nodes would cost every reading.
    eachNodeIn(tree, line.from, line.to, (ref) => {
        if (ref.name === "TableHeader" || ref.name === "TableRow") row ??= ref.node;
        return CONTAINER_BLOCKS.has(ref.name);
    });
    eachBlock(tree, line.from, line.to, (node) => {
        const block = inlineContent(state, node);
        if (!block) {
            plain = node;
            return false;
        }
        const from = Math.max(block.from, lineContentStart(block, line));
        const to = Math.min(block.to, line.to);
        if (from <= to) segments.push({ from, to, block, content: block });
        else if (block.to < line.from) underline ??= block;
        return true;
    });
    // An empty last line that a code block runs into (a fence never closed): the walk above
    // misses a block that ends right at the cursor.
    if (!plain && line.from === line.to) plain = plainBlockAt(tree, position);
    const inside = segments.find((segment) => segment.from <= position && position <= segment.to);
    // In indented code only when the code starts after the block markers before the pair:
    // `    -~|~` is code text (rule 10), `    **|**` the toolbar's pair on a blank line (R3h), as
    // is `1.     **|**`.
    const found = plain as SyntaxNode | null;
    const code = found?.name === "CodeBlock" ? found.from : null;
    if (isPairLine(state, line, position, characters, code) && !isInsideFence(plain, line)) {
        // In the block it sits in, if any, so other ranges in that block group with it (R2o).
        return at(position, plain ? null : (inside?.block ?? null));
    }
    if (plain) return null;
    if (row) return cellPart(state, row, position);
    if (inside) return at(position, inside.block);
    const first = segments[0];
    const before = segments.findLast((segment) => segment.to < position);
    if (!first) {
        // A setext heading's underline, else a blank line or an empty list item or quote, where a
        // new pair goes in empty.
        if (underline) return at(underline.from, underline);
        if (line.text.trim() === "") return at(position, null);
        // A list item whose content starts on the next line acts at the start of that content.
        const below = contentBelow(state, tree, line);
        return below ? at(below.from, below) : at(line.to, null);
    }
    if (position < first.from || !before) return at(first.from, first.block);
    // Trailing whitespace belongs to the content; a heading's closing `#`s are block syntax.
    if (state.sliceDoc(before.to, line.to).trim() === "") return at(position, before.block);
    return at(before.content.from, before.block);
};

/** A block holding no styles that a position at the end of its last line lies in, if any. */
const plainBlockAt = (tree: Tree, position: number): SyntaxNode | null => {
    for (let node: SyntaxNode | null = tree.resolveInner(position, -1); node; node = node.parent) {
        if (PLAIN_BLOCKS.has(node.name) && node.from < position && position <= node.to) return node;
    }
    return null;
};

/**
 * The inline content of the first block in a list item whose marker is on the line, when that
 * content starts on a later line (`-\n  a`); null otherwise. Any cursor on such a line acts there,
 * also in the marker of an empty item nested in it (`- -\n  a`) and before the item's marker
 * (`> -\n>   a`).
 */
const contentBelow = (state: EditorState, tree: Tree, line: Line): Span | null => {
    let item = null as SyntaxNode | null;
    eachNodeIn(tree, line.from, line.to, (node) => {
        if (node.name === "ListItem" && node.from >= line.from && node.to > line.to) item = node;
        return CONTAINER_BLOCKS.has(node.name);
    });
    const found = item as SyntaxNode | null;
    if (!found) return null;
    let content = null as Span | null;
    eachBlock(tree, line.to, found.to, (leaf) => {
        content = inlineContent(state, leaf);
        return false;
    });
    return content;
};

/**
 * Places a cursor in a table row. Each cell runs from pipe to pipe: a cursor in a cell's content
 * or padding stays where it is, and an empty cell gets its pair at the cursor (R3j). A cursor
 * right after an inner pipe acts as the end of the cell before it, right after the row's first
 * pipe as the start of the first cell, and right before a pipe as the end of that cell (R2a).
 */
const cellPart = (state: EditorState, row: SyntaxNode, position: number): Part => {
    const pipes = row.getChildren("TableDelimiter");
    const cells = row.getChildren("TableCell");
    const line = state.doc.lineAt(row.from);
    // The row starts after the markers and indentation of the blocks around the table.
    const indent = /^[ \t]*/.exec(state.sliceDoc(row.from, line.to))?.[0].length ?? 0;
    const edges = [Math.max(line.from, row.from) + indent];
    for (const pipe of pipes) edges.push(pipe.from, pipe.to);
    edges.push(line.to);
    // The text before the first pipe is a cell unless the row starts with a pipe; the text after
    // the last one unless the row starts with a pipe and that text is blank (spaces and tabs: a
    // no-break space is a cell's text), and another pipe comes before it (`|   ` is one empty
    // cell).
    const leading = pipes[0]?.from === edges[0];
    const spans: Span[] = [];
    for (let index = 0; index + 1 < edges.length; index += 2) {
        const from = edges[index] ?? line.from;
        const to = edges[index + 1] ?? line.to;
        if (index === 0 && leading) continue;
        const blank = /^[ \t]*$/.test(state.sliceDoc(from, to));
        if (index === edges.length - 2 && leading && blank && pipes.length > 1) continue;
        spans.push({ from, to });
    }
    const cellOf = (span: Span) =>
        cells.find((cell) => span.from <= cell.from && cell.to <= span.to);
    const place = (span: Span, where: number): Part => {
        const cell = cellOf(span);
        if (!cell) return { from: where, to: where, block: { from: where, to: where } };
        const content = { from: cell.from, to: cell.to };
        return { from: where, to: where, block: content };
    };
    const index = spans.findIndex((span) => span.from <= position && position <= span.to);
    const span = spans[index];
    if (!span) {
        const last = spans.at(-1) ?? { from: position, to: position };
        const cell = cellOf(last);
        const first = spans[0] ?? last;
        return position < first.from
            ? place(first, cellOf(first)?.from ?? first.from)
            : place(last, cell ? cell.to : last.to);
    }
    const cell = cellOf(span);
    if (!cell) return place(span, position);
    // A cursor touching the cell's text is in that cell, whatever pipe lies on its other side.
    if (cell.from <= position && position <= cell.to) return place(span, position);
    const afterPipe = pipes.some((pipe) => pipe.to === position);
    const previous = spans[index - 1];
    if (afterPipe && position === span.from && previous) {
        const before = cellOf(previous);
        return place(previous, before ? before.to : previous.to);
    }
    if (afterPipe && position === span.from) return place(span, cell.from);
    if (pipes.some((pipe) => pipe.from === position)) return place(span, cell.to);
    return place(span, position);
};

/**
 * A line that holds only the toolbar's empty pair with the cursor in its middle (R3h): a run of
 * marker characters that mirrors itself around the cursor, after nothing but block markers
 * (`-**|**`, `>~~|~~`, `==|==` under a paragraph).
 */
const isPairLine = (
    state: EditorState,
    line: Line,
    cursor: number,
    characters: string,
    code: number | null = null,
) => {
    const text = line.text;
    const at = cursor - line.from;
    const own = (char: string | undefined) =>
        char !== undefined && (isMarkerCharacter(char) || characters.includes(char));
    let size = 0;
    while (own(text[at - size - 1]) && text[at - size - 1] === text[at + size]) size++;
    if (size === 0) return false;
    // A configured marker's empty pair holds its text on each side (`==|==`, not an underline's
    // `=|=`).
    if (!/^[*_~`]+$/.test(text.slice(at - size, at)) && size < characters.length) return false;
    // A bare bullet's star may touch the pair (`*~~~~` from `*`, R4e), but a thematic break stays
    // one (R3i: `**|*`); the prefix rules out other marker characters.
    if (own(text[at - size - 1]) && isStarRule(text)) return false;
    const before = text.slice(0, at - size);
    const prefix =
        isBlockPrefix(before) && (code === null || line.from + before.trimEnd().length <= code);
    return prefix && text.slice(at + size).trim() === "";
};

/**
 * A line inside a fenced code block, its closing fence included: rule 10. A line that opens one
 * holds the toolbar's empty pair, even when a fence further down closes it (R3o).
 */
const isInsideFence = (node: SyntaxNode | null, line: Line): boolean =>
    node?.name === "FencedCode" && node.from < line.from;

/**
 * How far a region parse reaches back from a range for a top-level block to start at, and on past
 * it for the end of its block, in characters: the parse stays within a few milliseconds (R4a).
 */
const REGION_BACK = 4000;
const REGION_AHEAD = 3000;

/** Lines a region parse looks ahead for the end of the block around a range. */
const REGION_LINES = 1000;

/**
 * Text that stands in for part of the document in a bounded parse, as long as what it replaces so
 * that positions stay: a list item's marker in the indentation of the line a parse starts at.
 */
export interface Carried extends Span {
    insert: string;
}

/** Where a bounded parse starts, and what it carries of the blocks it starts inside. */
export interface ParseStart {
    from: number;
    carried: Carried[];
}

/** The last region parse, by document: checkBlock runs on every update while the parser works. */
const regions = new WeakMap<object, { from: number; to: number; tree: Tree }>();

/**
 * The syntax tree when it reaches the range (a partial tree ends at a block boundary). Otherwise
 * (a large document that is still being parsed) waits up to `wait` milliseconds for the parser,
 * then parses a region around the range (`regionTree`). The parse is kept for the document, so
 * every cursor of a toggle and every reading until the next change share it (R3n).
 */
export const treeFor = (state: EditorState, range: Span, wait: number): Tree => {
    const tree = syntaxTree(state);
    const end = state.doc.lineAt(range.to).to;
    if (tree.length >= end) return tree;
    return ensureSyntaxTree(state, end, wait) ?? regionTree(state, tree, range);
};

/**
 * The tree for reading the pressed state, which runs on every update and so never waits for the
 * parser (R4a): the syntax tree, or a region parse, or null for a selection that reaches past the
 * parsed tree and is too large to parse at once (it reads inactive until the parser gets there).
 */
export const readingTreeFor = (state: EditorState, range: Span): Tree | null => {
    const tree = syntaxTree(state);
    if (tree.length >= state.doc.lineAt(range.to).to) return tree;
    if (range.to - range.from > REGION_BACK + REGION_AHEAD) return null;
    return regionTree(state, tree, range);
};

/**
 * A parse of the blocks around a range past the partial tree. It starts at a top-level block: the
 * partial tree's block around the range's start, or its last one, when that lies within
 * `REGION_BACK` characters; otherwise the earliest line in that reach that starts without
 * indentation, so a fenced code block opened there (with blank lines in it) still reads as code.
 * A fence opened further up reads wrong until the parser gets there. The parse ends at the first
 * blank line after the range, within `REGION_AHEAD` characters. On a line longer than that reach
 * (one paragraph of megabytes), it starts and ends inside the line (`lineWindow`), so a span
 * opened or closed outside that window reads wrong until then too.
 */
const regionTree = (state: EditorState, tree: Tree, range: Span): Tree => {
    const parser = state.facet(language)?.parser;
    if (!parser) return tree;
    const line = state.doc.lineAt(range.to);
    const cached = regions.get(state.doc);
    const needed = line.to - range.to > REGION_AHEAD ? range.to : line.to;
    if (cached && cached.from <= range.from && needed <= cached.to) return cached.tree;
    const window = lineWindow(state, range);
    if (window) return parseRegion(state, tree, parser, window.from, window.to);
    const reach = Math.max(0, range.from - REGION_BACK);
    const top = tree.topNode;
    const around = range.from < tree.length ? top.childBefore(range.from + 1) : top.lastChild;
    let from = state.doc.lineAt(range.from).from;
    if (around && around.from >= reach) from = Math.min(from, around.from);
    else {
        let back = state.doc.lineAt(range.from);
        while (back.from >= reach) {
            if (/^\S/.test(back.text)) from = back.from;
            if (back.number === 1) break;
            back = state.doc.line(back.number - 1);
        }
    }
    let last = line;
    for (let count = 0; count < REGION_LINES && last.number < state.doc.lines; count++) {
        const next = state.doc.line(last.number + 1);
        if (next.text.trim() === "" || next.to > line.to + REGION_AHEAD) break;
        last = next;
    }
    return parseRegion(state, tree, parser, from, last.to);
};

/** Blocks a bounded parse can start inside of: their lines carry their markers, or it carries them. */
const START_INSIDE = new Set(["Blockquote", "BulletList", "OrderedList", "ListItem"]);

/** Blocks a line right under them can go on once it holds text (lazily, as a row, as a title). */
const GOES_ON = new Set(["Paragraph", "Task", "Table", "LinkReference"]);

/**
 * Where a bounded parse that reads the line of a position as the tree does can start, no further
 * back than `reach` (R7a): at the line of the outermost block above or around the line that starts
 * within reach; past a block that starts further back and ends above the line, on the line after it
 * (or after the outermost block around it that ends there too); inside list items that start
 * further back, carrying their markers (`carry`). In a paragraph (or setext heading) that starts
 * further back, or on a blank line right under a paragraph that does (the toolbar's empty pair
 * there may go on it), at a line of the paragraph within reach (`paragraphLine`). Null where the
 * line lies in another block that starts further back, or is blank right under a table or link
 * definition that does. Blocks that start on the line itself don't count: with the toolbar's pair
 * in it, the line may read as another block (`1.` with a pair after it is no list marker, and may
 * go on the block above).
 */
export const parseStart = (
    state: EditorState,
    tree: Tree,
    position: number,
    reach: number,
): ParseStart | null => {
    const line = state.doc.lineAt(position);
    // The blocks around the start that it goes into, and the list items among them.
    const path: SyntaxNode[] = [];
    const items = (blocks = path) => blocks.filter((block) => block.name === "ListItem");
    // A start at a line of a paragraph up to `last` (`paragraphLine`): the paragraph that holds the
    // line or ends right above it, or the one before a start where no line fits the columns of the
    // list items around (`carry`).
    const inParagraph = (block: SyntaxNode | null, last = line): ParseStart | null =>
        block && PARAGRAPHS.test(block.name) ? paragraphLine(state, items(), reach, last) : null;
    let node = tree.topNode;
    for (;;) {
        const child = blockBefore(node.childBefore(line.from));
        if (!child) return carry(state, items(), line.from, line);
        if (state.doc.lineAt(child.from).from >= reach) {
            // At the child, or a block before it within reach whose first line fits the columns
            // of the list items around (code in an item doesn't), or in a paragraph before those.
            let block: SyntaxNode | null = child;
            for (; block; block = blockBefore(block.prevSibling)) {
                const start = state.doc.lineAt(block.from).from;
                if (start < reach) break;
                const found = carry(state, items(), start, line);
                if (found) return found;
            }
            return inParagraph(block, block ? state.doc.lineAt(block.to) : line);
        }
        if (START_INSIDE.has(child.name)) {
            path.push(child);
            node = child;
            continue;
        }
        if (child.to >= line.from) return inParagraph(child);
        // A block ends where the tree shows, but a blank line right under it (where the toolbar's
        // empty pair goes) may go on it once it holds text, as may a blank quote line in its quote.
        const last = state.doc.lineAt(child.to);
        const quotes = (text: string) => /^(?:[ \t]*>)*/.exec(text)?.[0].split(">").length ?? 1;
        const blank =
            /^(?:[ \t]*>)*[ \t]*$/.test(line.text) && quotes(line.text) <= quotes(last.text);
        if (GOES_ON.has(child.name) && blank && last.number + 1 === line.number) {
            return child.name === "Table" || child.name === "LinkReference"
                ? null
                : inParagraph(child, last);
        }
        // The lines between are blank: the parse may start at any of them, after the blocks around
        // the child that end above the line too, in the list items around those. (A partial tree
        // that stops above the line cuts the blocks around its end short: they may go on.)
        const covered = tree.length > line.from;
        const ended = covered ? path.findIndex((block) => block.to < line.from) : -1;
        const outer = ended < 0 ? child : (path[ended] ?? child);
        const after = Math.max(state.doc.lineAt(outer.to).to + 1, state.doc.lineAt(reach).from);
        const around = ended < 0 ? items() : items(path.slice(0, ended));
        return carry(state, around, after, line) ?? inParagraph(child, last);
    }
};

/** Leaf blocks a bounded parse can start in the middle of, at a line of plain text. */
const PARAGRAPHS = /^(?:Paragraph|Task|SetextHeading[12])$/;

/** The block a node is, or the last one before it when it is a quote's or list item's marker. */
const blockBefore = (node: SyntaxNode | null): SyntaxNode | null => {
    let block = node;
    const mark = (node: SyntaxNode) => node.name === "QuoteMark" || node.name === "ListMark";
    while (block && mark(block)) block = block.prevSibling;
    return block;
};

/**
 * The first line of a paragraph from `reach` to `line` that reads as paragraph text on its own, in
 * the list items it carries: after quote markers and at most three spaces, a letter (which starts
 * no block syntax); or a word start in a line that starts before `reach`. A span crossing that
 * start reads wrong until the parser gets there (R4a).
 */
const paragraphLine = (
    state: EditorState,
    items: SyntaxNode[],
    reach: number,
    line: Line,
): ParseStart | null => {
    for (let at = state.doc.lineAt(reach); at.number <= line.number;) {
        // In a line that starts further back, at a word start within reach, as `lineWindow` does
        // (outside list items, whose context that start would lose).
        const long = at.from < reach && !items.length;
        const word = long ? /(?<=\s)\p{L}/u.exec(state.sliceDoc(reach, at.to)) : null;
        if (word) return { from: reach + word.index, carried: [] };
        if (at.from >= reach) {
            const start = carry(state, items, at.from, at);
            const after = start?.carried.at(-1)?.to ?? at.from;
            const plain = /^(?: {0,3}>)* {0,3}\p{L}/u.test(state.sliceDoc(after, at.to));
            if (start && start.carried.length === items.length && plain) return start;
        }
        if (at.number === state.doc.lines) break;
        at = state.doc.line(at.number + 1);
    }
    return null;
};

/** Where a list item's marker sits on its first line, and the columns its content is indented. */
interface ItemMark {
    column: number;
    width: number;
    text: string;
}

const itemMark = (state: EditorState, item: SyntaxNode): ItemMark | null => {
    const mark = item.getChild("ListMark");
    if (!mark) return null;
    const first = state.doc.lineAt(mark.from);
    const rest = state.sliceDoc(mark.to, first.to);
    if (/\t/.test(state.sliceDoc(first.from, mark.to)) || /^ *\t/.test(rest)) return null;
    const spaces = /^ */.exec(rest)?.[0].length ?? 0;
    // The content starts one space after the marker when more than four or none follow it.
    const gap = spaces === rest.length || spaces > 4 ? 1 : spaces;
    const column = mark.from - first.from;
    return { column, width: mark.to - mark.from + gap, text: state.sliceDoc(mark.from, mark.to) };
};

/**
 * A parse start inside list items that start further back: the first line from `from` that isn't
 * blank gets each item's marker in its indentation, so it reads in the items (indented by four on
 * its own, it would be code), when its text starts right at the innermost item's content column
 * (each item at the content column of the one around it). When that line comes after `last` (the
 * position's line is blank) and is indented less than that, it isn't in the items and nothing is
 * carried. Null when it doesn't fit otherwise (a tab in the indentation, a line indented past the
 * content, such as code, or one up to `last` indented less).
 */
const carry = (
    state: EditorState,
    items: SyntaxNode[],
    from: number,
    last: Line,
): ParseStart | null => {
    if (!items.length) return { from, carried: [] };
    const marks: ItemMark[] = [];
    for (const item of items) {
        const mark = itemMark(state, item);
        if (!mark || (marks.length && mark.column !== marksEnd(marks))) return null;
        marks.push(mark);
    }
    const end = marksEnd(marks);
    for (let line = state.doc.lineAt(from); ; line = state.doc.line(line.number + 1)) {
        if (line.text.trim()) {
            // Spaces as wide as the items' indentation, then the text.
            const head = line.text.slice(0, end + 1);
            const fits = head.length === end + 1 && /^ *[^ \t]$/.test(head);
            if (fits) return { from, carried: carriedMarks(line, marks) };
            const outside = /[^ ]/.test(line.text.slice(0, end));
            return line.number > last.number && outside ? { from, carried: [] } : null;
        }
        if (line.number === state.doc.lines || line.to - from > REGION_BACK) {
            return line.number >= last.number ? { from, carried: [] } : null;
        }
    }
};

/** The content column of the innermost of nested items. */
const marksEnd = (marks: ItemMark[]): number => {
    const inner = marks.at(-1);
    return inner ? inner.column + inner.width : 0;
};

/** The items' markers in a line's indentation, each padded to its content column. */
const carriedMarks = (line: Line, marks: ItemMark[]): Carried[] =>
    marks.map((mark) => ({
        from: line.from + mark.column,
        to: line.from + mark.column + mark.width,
        insert: mark.text.padEnd(mark.width),
    }));

/**
 * The part of a long line a region parse takes around a range, when the line runs on past the
 * reach before or after it: from the first word start in `REGION_BACK` characters before the
 * range (a letter starts no block syntax), to the first space after `REGION_AHEAD` characters
 * past it. Null for a line within reach.
 */
const lineWindow = (state: EditorState, range: Span): Span | null => {
    const first = state.doc.lineAt(range.from);
    const line = state.doc.lineAt(range.to);
    const early = range.from - first.from > REGION_BACK;
    const late = line.to - range.to > REGION_AHEAD;
    if (!early && !late) return null;
    let from = first.from;
    if (early) {
        const text = state.sliceDoc(range.from - REGION_BACK, range.from);
        const start = /(?<=\s)\p{L}/u.exec(text);
        from = range.from - REGION_BACK + (start ? start.index : 0);
    }
    let to = line.to;
    if (late) {
        const text = state.sliceDoc(range.to + REGION_AHEAD, range.to + 2 * REGION_AHEAD);
        const space = /\s/.exec(text);
        to = range.to + REGION_AHEAD + (space ? space.index : 0);
    }
    return { from, to };
};

/** A parse of the document from `from` to `end`, kept for the document. */
const parseRegion = (
    state: EditorState,
    tree: Tree,
    parser: { parse: (text: string) => Tree },
    from: number,
    end: number,
): Tree => {
    const region = parser.parse(state.sliceDoc(from, end));
    // The parse's positions start at the region, so it goes into a tree of the document's length
    // at its offset. Tree is @lezer/common's class, which src doesn't import directly.
    const TreeType = tree.constructor as new (
        type: Tree["type"],
        children: readonly Tree[],
        positions: readonly number[],
        length: number,
    ) => Tree;
    const result = new TreeType(region.type, [region], [from], state.doc.length);
    regions.set(state.doc, { from, to: end, tree: result });
    return result;
};
