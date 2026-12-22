/**
 * The blocks a selection touches, for the toolbar's style toggles: inline styles live inside one
 * block's inline content (a paragraph, heading, task, table cell), so a selection splits into one
 * part per block, a cursor in block syntax acts at the start of the block's content, and code and
 * HTML blocks hold no styles.
 */

import { markdownLanguage } from "@codemirror/lang-markdown";
import { ensureSyntaxTree, language, syntaxTree, syntaxTreeAvailable } from "@codemirror/language";
import { countColumn, EditorState, type Line } from "@codemirror/state";

import {
    backslashesBefore,
    charAt,
    type Edit,
    eachNodeIn,
    isMarkerCharacter,
    isSpace,
    sliceEdited,
    type Span,
    type SyntaxNode,
    quoteBase,
    quotePrefix,
    type Tree,
} from "./markdown-inline.js";

/**
 * One block's share of a selection range: a span of its inline content, or a cursor. `block` is
 * the block's inline content, or null where there is none yet (a blank line, an empty list item).
 */
export interface Part extends Span {
    block: Span | null;
}

/**
 * The source of a pattern for the quote and list markers at a line's start. The patterns that
 * spell out one of their own differ on purpose: `isStarRule`, `MARKERS_ONLY`, `contextOf`'s and
 * `FENCE_PREFIX`.
 */
export const CONTAINER_MARKS = String.raw`(?:[ \t]*(?:>|(?:[-+*]|\d{1,9}[.)])(?=[ \t]|$)))*`;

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

/** Whether a node is part of the block structure, a table's rows included. */
export const isBlockNode = (name: string): boolean =>
    INLINE_BLOCKS.has(name) ||
    PLAIN_BLOCKS.has(name) ||
    CONTAINER_BLOCKS.has(name) ||
    name === "TableHeader" ||
    name === "TableRow";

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
    let closing: Span | undefined;
    if (node.name === "Task") {
        from = node.getChild("TaskMarker")?.to ?? from;
    } else if (node.name.startsWith("ATXHeading")) {
        const marks = node.getChildren("HeaderMark");
        from = marks[0]?.to ?? from;
        closing = marks.length > 1 ? marks.at(-1) : undefined;
        if (closing) to = closing.from;
    } else if (node.name.startsWith("SetextHeading")) {
        const underline = node.getChild("HeaderMark");
        if (underline) to = state.doc.lineAt(underline.from).from - 1;
    }
    // Past a window's lead (text a region parse put in place of the document's): the block's
    // content there is the document's text from the window on.
    from = Math.min(to, leadEnd(state, from));
    // Only spaces and tabs: a no-break space at the start keeps a line from reading as a block.
    while (from < to && /[ \t]/.test(charAt(state, from))) from++;
    while (to > from && /[ \t]/.test(charAt(state, to - 1))) to--;
    // An empty heading with a closing sequence (`#  #`): a pair goes past the space the opening
    // `#`s need and before the one the closing `#`s need (`# **** #`). With a single space
    // or tab between them no point keeps both, so it has no content and takes no pair.
    if (closing && from === to) {
        const start = (node.getChild("HeaderMark")?.to ?? closing.from) + 1;
        return start < closing.from ? { from: start, to: closing.from - 1 } : null;
    }
    // A task whose text starts on a later line (`- [ ] \n  a`) has its content start there, past
    // the line break and that line's quote markers and indentation.
    if (node.name === "Task" && from < to && charAt(state, from) === "\n") {
        const next = state.doc.lineAt(from + 1);
        from = Math.min(to, lineContentStart(state, { from: next.from - 1, to }, next));
    }
    return { from, to };
};

/**
 * Where a block's content starts on one of its lines: on a continuation line, after the quote
 * markers and indentation that belong to the blocks around it (`quotePrefix`; a deep `>` is a
 * quote's mark where the tree shows one).
 */
export const lineContentStart = (state: EditorState, block: Span, line: Line): number =>
    line.from <= block.from ? block.from : linePrefixEnd(state, line);

/** Where a line's text starts after its quote markers and indentation (`quotePrefix`). */
export const linePrefixEnd = (state: EditorState, line: Line): number =>
    line.from +
    quotePrefix(line.text, (mark) => {
        const node = treeAt(state, line.from + mark).resolveInner(line.from + mark, 1);
        return node.name === "QuoteMark" && node.from === line.from + mark;
    });

/** Where a line's text goes on from after the last quote mark in its prefix (`quoteBase`). */
const prefixBase = (prefix: string): number => quoteBase(prefix, prefix.lastIndexOf(">") + 1);

/**
 * Whether a continuation line's text, from `start`, sits four or more columns past where the text
 * after the block markers on the block's first line starts: it can start no block there (a fence,
 * a thematic break, a quote), the line is the block's text. That text stands in for the content
 * column of the blocks around the block (read from the line's start, so a long line's window
 * reads it too); it may sit up to three columns past that, and a line up to three columns further
 * in than it then counts as one that can start a block. Where both lines have the same quote
 * marks, each line's text is measured from the column its last quote mark takes it to
 * (`quoteBase`: a tab after `>` on one of them and a space on the other).
 */
export const indentedPast = (
    state: EditorState,
    block: Span,
    line: Line,
    start: number,
): boolean => {
    const width = countColumn(state.sliceDoc(line.from, start), 4);
    if (width < 4) return false;
    const first = state.doc.lineAt(block.from);
    const prefix = FIRST_PREFIX.exec(lineHead(state, first))?.[0] ?? "";
    // A block that starts further into a line with no markers (a long line's window in a lazy or
    // indented line) may go on from lines above, whose markers aren't known: no line counts.
    if (block.from > first.from + prefix.length && !/[^ \t]/.test(prefix)) return false;
    const own = /^[ \t>]*/.exec(state.sliceDoc(line.from, start))?.[0] ?? "";
    const marks = (text: string) => text.split(">").length;
    const shift = marks(own) === marks(prefix) ? prefixBase(own) - prefixBase(prefix) : 0;
    return width >= countColumn(prefix, 4) + shift + 4;
};

/** The quote and list markers and indentation a block's first line starts with. */
const FIRST_PREFIX = new RegExp(String.raw`^${CONTAINER_MARKS}[ \t]*`);

/** A blank line's text, as Markdown reads one: spaces and tabs only (a no-break space is text). */
export const isBlank = (text: string): boolean => !/[^ \t]/.test(text);

/**
 * A line's first characters, enough to tell its block markers and whether it is blank (a longer
 * line counts as text), without the whole text of a line of megabytes.
 */
const lineHead = (state: EditorState, line: Line): string =>
    line.length > LINE_HEAD ? state.sliceDoc(line.from, line.from + LINE_HEAD) + "." : line.text;

/** Text of a line that would read as a setext underline under a paragraph line (`=`, `---`). */
const isUnderlineText = (text: string): boolean => /^(?:=+|-+)[ \t]*$/.test(text);

/** A line that is a thematic break (`***`, `- - -`, `___`), up to three spaces in. */
export const isThematicBreak = (text: string): boolean =>
    /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/.test(text);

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
    isThematicBreak(text) ||
    (indented && /^<[a-zA-Z/!?]/.test(text));

/**
 * A lazy continuation line that would read as a setext underline under the line above (`=`, `-`)
 * in a parse of the content alone: that parse escapes its first character, after any marker a
 * pair puts at its start (indented instead, it would hide the fence `` ```- `` makes).
 */
export const isLazyUnderline = (state: EditorState, block: Span, line: Line): boolean =>
    line.from > block.from &&
    isUnderlineText(
        state.sliceDoc(lineContentStart(state, block, line), Math.min(line.to, block.to)),
    );

/** Text of only quote and list markers and whitespace. */
const CONTAINER_PREFIX = new RegExp(String.raw`^${CONTAINER_MARKS}[ \t]*$`);

/**
 * What a parse of a block's content alone puts before its first line: a no-break space where the
 * content follows other syntax on its line (a task box, a heading's `#`, a table's pipe), so the
 * text can't start a block there (`- [x] ```a` is no fence); nothing after container markers
 * only, where a block would start in the document too.
 */
export const contentLead = (state: EditorState, block: Span): string => {
    const line = state.doc.lineAt(block.from);
    const before = state.sliceDoc(line.from, block.from);
    return CONTAINER_PREFIX.test(before) ? "" : "\u00a0";
};

/** The indentation that keeps a continuation line in its paragraph in a parse of the content. */
const CONTINUATION_INDENT = "    ";

/**
 * What a parse of a block's content alone puts before a continuation line's text, which leaves
 * the line's prefix (quote markers, indentation) out: four spaces for a line that could start a
 * block (`opensBlock`); a no-break space for a blank one; four spaces for a line indented past the
 * block's text (`indentedPast`), which stays its text whatever new or removed markers leave at its
 * start (`**>** c` without its pair); one space after a line that ends with
 * an escaped line break, when the line has a prefix. Lezer's subscript (`~a\` then `b~`) runs on
 * over an escaped line break only into a line that starts at its first column, and that space
 * keeps it from running on where it doesn't. Otherwise nothing.
 */
export const continuationLead = (state: EditorState, block: Span, line: Line): string => {
    const start = lineContentStart(state, block, line);
    const end = Math.min(line.to, block.to);
    const indented = /[ \t]/.test(charAt(state, start - 1));
    const text = state.sliceDoc(start, end);
    if (isUnderlineText(text)) return "";
    if (opensBlock(text, indented)) return CONTINUATION_INDENT;
    // A line of only whitespace that Lezer keeps in the block (after a hard break) would end the
    // paragraph on its own: a no-break space keeps it going, whitespace to the inline parse.
    if (!text.trim()) return "\u00a0";
    if (indentedPast(state, block, line, start)) return CONTINUATION_INDENT;
    if (start === line.from || line.number === 1) return "";
    const above = state.doc.line(line.number - 1);
    return backslashesBefore(state, above.to, above.from) % 2 === 1 ? " " : "";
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
    const start = lineContentStart(state, block, next);
    const text = state.sliceDoc(start, next.to);
    if (!isUnderlineText(text)) return "";
    // A heading's underline, not a thematic break under a quote or list (`---` after `> a`), in
    // the tree the reading or toggle reads.
    const at = start + (text.length - text.trimStart().length);
    const mark = treeAt(state, at).resolveInner(at, 1);
    return mark.name === "HeaderMark" && mark.parent?.name.startsWith("SetextHeading")
        ? `\n${text.trim()}`
        : "";
};

/**
 * The block's content with some spans cut out, continuation-line prefixes left out (with what
 * `continuationLead` puts in their place), after what `contentLead` puts first, and a setext
 * heading's underline after it (`underlineAfter`). With `until`, only the text before that
 * position (before a lazy underline's escape where it starts the line's text), each line's lead
 * still read from the whole line: where the position falls in that text.
 */
export const blockText = (
    state: EditorState,
    block: Span,
    cuts: Span[],
    until?: number,
): string => {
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

/**
 * Text that holds only block markers: quote markers, list markers (each followed by whitespace,
 * the last one maybe bare) and a heading's `#`s last. The toolbar's empty pair right after it
 * reads as one (`#**|**`, and `***|**` after a bare bullet).
 */
export const isBlockPrefix = (text: string): boolean => BLOCK_PREFIX.test(text);

const BLOCK_PREFIX = new RegExp(String.raw`^${CONTAINER_MARKS}(?:[ \t]*#{1,6}(?=[ \t]|$))?[ \t]*$`);

/** A line that is a thematic break of stars, maybe in a quote or list item (`* ***`, `> *****`). */
export const isStarRule = (text: string): boolean =>
    /^(?:[ \t]*(?:>|(?:[-+]|\d{1,9}[.)])(?=[ \t]|$)))*[ \t]*(?:\*[ \t]*){3,}$/.test(text);

const inPrefix = (state: EditorState, block: Span, position: number): boolean =>
    position < lineContentStart(state, block, state.doc.lineAt(position));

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
    // A selection of only whitespace or block syntax acts like a cursor at its start, or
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
        const from = Math.max(block.from, lineContentStart(state, block, line));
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
    // `    -~|~` is code text, `    **|**` the toolbar's pair on a blank line, as
    // is `1.     **|**`.
    const found = plain as SyntaxNode | null;
    const code = found?.name === "CodeBlock" ? found.from : null;
    if (isPairLine(state, line, position, characters, code) && !isInsideFence(plain, line)) {
        // In the block it sits in, if any, so other ranges in that block group with it.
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
        // Not an item a region parse carried into its first line (`carry`) or a window's lead:
        // its marker isn't there.
        const mark = node.name === "ListItem" ? node.getChild("ListMark") : null;
        const own =
            mark !== null &&
            carriedText(state, mark) === null &&
            state.sliceDoc(mark.from, mark.to).trim() !== "";
        if (own && node.from >= line.from && node.to > line.to) item = node;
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
 * or padding stays where it is, and an empty cell gets its pair at the cursor. A cursor
 * right after an inner pipe acts as the end of the cell before it, right after the row's first
 * pipe as the start of the first cell, and right before a pipe as the end of that cell.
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
    // the last one unless that text is blank (spaces and tabs: a no-break space is a cell's text)
    // and, in a row that starts with a pipe, another pipe comes before it (`|   ` is one empty
    // cell), or, in one that doesn't, the cells before it fill the header's columns (`a | b |`
    // has two, as Lezer counts; ` x | ` under a header of two has an empty second one).
    const leading = pipes[0]?.from === edges[0];
    const header = row.parent?.getChild("TableHeader");
    const columns = header ? rowCells(state.sliceDoc(header.from, header.to)) : 0;
    const spans: Span[] = [];
    for (let index = 0; index + 1 < edges.length; index += 2) {
        const from = edges[index] ?? line.from;
        const to = edges[index + 1] ?? line.to;
        if (index === 0 && leading) continue;
        const blank = isBlank(state.sliceDoc(from, to));
        const last = index === edges.length - 2;
        if (last && blank && (leading ? pipes.length > 1 : spans.length >= columns)) continue;
        spans.push({ from, to });
    }
    const cellOf = (span: Span) =>
        cells.find((cell) => span.from <= cell.from && cell.to <= span.to);
    const place = (span: Span, where: number): Part => {
        const cell = cellOf(span);
        if (!cell) return { from: where, to: where, block: { from: where, to: where } };
        // A cursor in the padding gets its pair there: the block holds it, so the pair's
        // reading parses the cell's text with the pair where it goes.
        const content = { from: Math.min(cell.from, where), to: Math.max(cell.to, where) };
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
 * A line that holds only the toolbar's empty pair with the cursor in its middle: a run of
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
    // A bare bullet's star may touch the pair (`*~~~~` from `*`), but a thematic break stays
    // one (`**|*`); the prefix rules out other marker characters.
    if (own(text[at - size - 1]) && isStarRule(text)) return false;
    const before = text.slice(0, at - size);
    const prefix =
        isBlockPrefix(before) && (code === null || line.from + before.trimEnd().length <= code);
    return prefix && text.slice(at + size).trim() === "";
};

/**
 * A line inside a fenced code block, its closing fence included, where no pair goes. A line that
 * opens one holds the toolbar's empty pair, even when a fence further down closes it.
 */
const isInsideFence = (node: SyntaxNode | null, line: Line): boolean =>
    node?.name === "FencedCode" && node.from < line.from;

/**
 * How far a region parse reaches back from a range for a block to start at, and on past it for
 * the end of its block, in characters: the parse stays within a few milliseconds.
 */
const REGION_BACK = 4000;
const REGION_AHEAD = 3000;

/** Lines a region parse looks ahead for the end of the block around a range. */
const REGION_LINES = 1000;

/** At most this many region parses are kept for a document. */
const KEPT_REGIONS = 8;

/**
 * Text that stands in for part of the document in a bounded parse, as long as what it replaces so
 * that positions stay: a list item's marker in the indentation of the line a parse starts at.
 */
type Carried = Edit;

/** Where a bounded parse starts, and what it carries of the blocks it starts inside. */
export interface ParseStart {
    from: number;
    carried: Carried[];
}

/** A region of the document to parse on its own. */
interface Region extends ParseStart {
    to: number;
    /** Whether it ends where the block around its range does (a blank line, the document's end). */
    closed: boolean;
    /**
     * The spans of the region the parse reads, in order: the whole region, or with parts of it
     * skipped, the context a window inside a long line reads before it (`windowStart`).
     */
    ranges: Span[];
    /** Text that stands in for a long line's prefixes right before a window, at a range's start. */
    leads: Carried[];
}

/** A region's parse, its positions counted from the region's start. */
interface Parsed extends Region {
    tree: Tree;
}

/**
 * The region parses of a document, newest last, and the tree the last reading or toggle built
 * from them (`used`): checkBlock runs on every update while the parser works, and the checks of a
 * toggle read the toggle's tree (`treeAt`).
 */
const regions = new WeakMap<
    object,
    { parsed: Parsed[]; used: Parsed[]; tree: Tree | null; base: Tree | null }
>();

/**
 * How far the parse that built a partial tree got, for the trees `latestTree` gives: CodeMirror's
 * parse context knows it, the tree's length doesn't (a parse that stops inside a quote closes the
 * quote at its full extent, so the tree runs on over lines it never parsed). A tree that
 * isn't here is complete, or a tree `regionTree` built.
 */
const parsedTo = new WeakMap<Tree, number>();

/** How far a tree's parse got: see `parsedTo`. */
const parsedLength = (tree: Tree): number => parsedTo.get(tree) ?? tree.length;

/**
 * The newest tree the editor's parse has for a state, with how far it got (`parsedLength`). That
 * may be ahead of the state's own field (`syntaxTree`): a toggle's wait for the parser
 * (`ensureSyntaxTree`) moves the parse on without a new state, and so may an earlier call on the
 * same state. Where the parse context shows nothing parsed from the document's start, the field's
 * tree with nothing parsed.
 */
const latestTree = (state: EditorState): Tree => {
    const field = syntaxTree(state);
    // With a fragment from the start (`syntaxTreeAvailable` at 0), the context's tree comes back
    // without any parse work (an empty viewport cuts no skipped range).
    const tree = (syntaxTreeAvailable(state, 0) && ensureSyntaxTree(state, 0, 0)) || null;
    if (!tree) {
        if (field.length > 0) parsedTo.set(field, 0);
        return field;
    }
    if (parsedTo.has(tree)) return tree;
    let parsed = state.doc.length;
    if (!syntaxTreeAvailable(state, parsed)) {
        let low = 0;
        while (parsed - low > 1) {
            const middle = (low + parsed) >> 1;
            if (syntaxTreeAvailable(state, middle)) low = middle;
            else parsed = middle;
        }
        parsed = low;
    }
    parsedTo.set(tree, parsed);
    return tree;
};

/** A line of only block markers (quote marks, bare list markers) and whitespace: no text. */
const MARKERS_ONLY = /^(?:[ \t]*(?:>|[-+*]|\d{1,9}[.)]))*[ \t]*$/;

/** How many lines of only markers `readEnd` looks past. */
const READ_LINES = 16;

/**
 * Where a parse must have got to for its tree to read the line at a position as the whole
 * document's does: the end of the next line, which may hold a list item's content under an empty
 * marker line or a setext underline, and past lines of only markers or whitespace (an
 * empty nested item: `-\n  -\n  text`) to the next line with text, up to `READ_LINES`.
 */
const readEnd = (state: EditorState, position: number): number => {
    let line = state.doc.lineAt(position);
    for (let count = 0; line.number < state.doc.lines && count < READ_LINES; count++) {
        line = state.doc.line(line.number + 1);
        if (!MARKERS_ONLY.test(line.text)) break;
    }
    return line.to;
};

/**
 * The editor's tree when its parse got past the ranges (`readEnd`). Otherwise (a large document
 * that is still being parsed) waits up to `wait` milliseconds for the parser, then parses a region
 * around each range (`regionTree`). The parses are kept for the document, so every cursor of a
 * toggle and every reading until the next change share them.
 */
export const treeFor = (state: EditorState, ranges: readonly Span[], wait: number): Tree => {
    // Selection ranges are in order and don't overlap: the last one ends last.
    const end = readEnd(state, ranges.at(-1)?.to ?? 0);
    const tree = latestTree(state);
    if (parsedLength(tree) >= end) return tree;
    if (ensureSyntaxTree(state, end, wait)) {
        const done = latestTree(state);
        if (parsedLength(done) >= end) return done;
    }
    return regionTree(state, latestTree(state), ranges);
};

/**
 * The tree for reading the pressed state, which runs on every update and so never waits for the
 * parser: the editor's tree, or a region parse, or null for a selection that reaches past
 * the parsed tree and is too large to parse at once (it reads inactive until the parser gets
 * there, unless a toggle left it active).
 */
export const readingTreeFor = (state: EditorState, range: Span): Tree | null => {
    const tree = latestTree(state);
    if (parsedLength(tree) >= readEnd(state, range.to)) return tree;
    if (range.to - range.from > REGION_BACK + REGION_AHEAD) return null;
    return regionTree(state, tree, [range]);
};

/**
 * The tree the last reading or toggle read a position from: the editor's newest tree where
 * its parse got past the position's line (and the lines after it that `readEnd` adds), else the
 * region parses that reading or toggle used, when one of them holds the position.
 */
const treeAt = (state: EditorState, position: number): Tree => {
    const tree = latestTree(state);
    if (parsedLength(tree) >= readEnd(state, position)) return tree;
    const kept = regions.get(state.doc);
    const held = kept?.used.some((region) => holds(region, { from: position, to: position }));
    return (held && kept?.tree) || tree;
};

/**
 * Parses of the blocks around ranges past the partial tree, as one tree of the document's length:
 * a parse per range (`regionAround`), shared by ranges whose regions overlap or lie within
 * `REGION_AHEAD` of each other, so cursors far apart cost a bounded parse each, not one over the
 * text between them. A kept parse is reused for a region it covers whole, never for one that
 * would reach past it.
 */
const regionTree = (state: EditorState, tree: Tree, ranges: readonly Span[]): Tree => {
    if (!state.facet(language)) return tree;
    const wanted: Region[] = [];
    for (const range of ranges) {
        const last = wanted.at(-1);
        // A range inside the last region, which ends where its block does, reads from it.
        const line = { from: range.from, to: state.doc.lineAt(range.to).to };
        if (last?.closed && holds(last, line)) continue;
        const next = regionAround(state, tree, range);
        if (!last || next.from - last.to > REGION_AHEAD) wanted.push(next);
        else wanted[wanted.length - 1] = join(last, next);
    }
    let kept = regions.get(state.doc);
    if (!kept) regions.set(state.doc, (kept = { parsed: [], used: [], tree: null, base: null }));
    const parsed = kept.parsed;
    const used: Parsed[] = [];
    for (let region of wanted) {
        let found = parsed.find((old) => covers(old, region));
        if (found && found === used.at(-1)) continue;
        // Kept parses that overlap each other give way to one parse over both.
        for (let last = used.at(-1); last && (found ?? region).from < last.to; last = used.at(-1)) {
            used.pop();
            region = join(last, found ?? region);
            found = undefined;
        }
        used.push(found ?? parseRegion(state, parsed, region));
    }
    const first = used[0];
    if (!first) return tree;
    // The same parses over the same partial tree: the tree built from them last time, so results
    // `cached` for it serve every style and update until the parser gets further.
    const same =
        kept.base === tree &&
        used.length === kept.used.length &&
        used.every((region, index) => region === kept.used[index]);
    if (kept.tree && same) return kept.tree;
    // A tree of the document's length with each parse at its offset. Tree is @lezer/common's
    // class, which src doesn't import directly.
    const TreeType = tree.constructor as new (
        type: Tree["type"],
        children: readonly Tree[],
        positions: readonly number[],
        length: number,
    ) => Tree;
    kept.used = used;
    kept.base = tree;
    kept.tree = new TreeType(
        first.tree.type,
        used.map((region) => region.tree),
        used.map((region) => region.from),
        state.doc.length,
    );
    return kept.tree;
};

/**
 * One region over two: from the earlier start, with what it carries, to the later end. The text
 * between them is parsed too, and so is what one skips of a long line and the other reads.
 */
const join = (a: Region, b: Region): Region => {
    const start = b.from < a.from ? b : a;
    const end = b.to > a.to ? b : a;
    const skipped = [...skips(a, b), ...skips(b, a)].sort((x, y) => x.from - y.from);
    const ranges: Span[] = [];
    let at = start.from;
    for (const skip of skipped) {
        if (skip.from > at) ranges.push({ from: at, to: skip.from });
        at = Math.max(at, skip.to);
    }
    ranges.push({ from: at, to: end.to });
    // A lead stays where its window still starts a range (once, when both regions have it).
    const leads = [...a.leads, ...b.leads].filter(
        (lead, index, all) =>
            ranges.some((range) => range.from === lead.from) &&
            all.findIndex((other) => other.from === lead.from) === index,
    );
    return {
        from: start.from,
        carried: start.carried,
        to: end.to,
        closed: end.closed,
        ranges,
        leads,
    };
};

/** The parts of a region's span its parse skips that another region's doesn't read. */
const skips = (region: Region, other: Region): Span[] => {
    const found: Span[] = [];
    for (let index = 1; index < region.ranges.length; index++) {
        let from = region.ranges[index - 1]?.to ?? region.from;
        const to = region.ranges[index]?.from ?? from;
        for (const range of other.ranges) {
            if (range.to <= from || to <= range.from) continue;
            if (range.from > from) found.push({ from, to: range.from });
            from = Math.max(from, range.to);
        }
        if (from < to) found.push({ from, to });
    }
    return found;
};

/** Whether a region's parse reads a span: one of its ranges holds it, past any lead. */
const holds = (region: Region, span: Span): boolean =>
    region.ranges.some((range) => {
        const lead = region.leads.find((lead) => lead.from === range.from);
        return (lead?.to ?? range.from) <= span.from && span.to <= range.to;
    });

/**
 * Whether a kept region parse reads all a fresh one would: its ranges hold the fresh one's, and
 * the leads it puts in stand in the fresh one too.
 */
const covers = (old: Region, region: Region): boolean =>
    region.ranges.every((range) =>
        old.ranges.some((kept) => kept.from <= range.from && range.to <= kept.to),
    ) &&
    old.leads.every(
        (lead) =>
            region.leads.some((own) => own.from === lead.from && own.insert === lead.insert) ||
            !region.ranges.some((range) => range.from < lead.to && lead.from < range.to),
    );

/** A parse of a region, kept for the document. */
const parseRegion = (state: EditorState, parsed: Parsed[], region: Region): Parsed => {
    const edits = [...region.carried, ...region.leads];
    const texts = region.ranges.map((range) => editedSlice(state, range, edits));
    // Lezer's own parser, without the editor language's nested parses of HTML tags, as the
    // parse checks use. Skipped text is left out of the parse, its nodes keep their positions.
    const parser = markdownLanguage.parser;
    const tree =
        region.ranges.length === 1
            ? parser.parse(texts[0] ?? "")
            : parser.parse(gappedInput(region, texts), [], relative(region.ranges, region.from));
    const result = { ...region, tree };
    parsed.push(result);
    if (parsed.length > KEPT_REGIONS) parsed.shift();
    return result;
};

/** A span of the document's text with the edits in it made (each as long as what it replaces). */
const editedSlice = (state: EditorState, span: Span, edits: Carried[]): string =>
    sliceEdited(
        state,
        span.from,
        span.to,
        edits.filter((edit) => edit.to <= span.to),
    );

const relative = (spans: Span[], offset: number): Span[] =>
    spans.map((span) => ({ from: span.from - offset, to: span.to - offset }));

/**
 * A region's text as the parser's input, positions counted from the region's start, for a parse
 * that skips the text between its ranges: the parser never reads that. A chunk runs on past its
 * range by a character, so the parser joins a line that a skip cuts to the next range.
 */
const gappedInput = (region: Region, texts: string[]) => {
    const ranges = relative(region.ranges, region.from);
    const chunk = (from: number): string => {
        for (const [index, range] of ranges.entries()) {
            if (from >= range.to) continue;
            if (from < range.from) return " ";
            const more = index + 1 < ranges.length ? " " : "";
            return (texts[index] ?? "").slice(from - range.from) + more;
        }
        return "";
    };
    const read = (from: number, to: number): string => {
        let text = "";
        while (from + text.length < to) {
            const next = chunk(from + text.length);
            if (!next) break;
            text += next.slice(0, to - from - text.length);
        }
        return text;
    };
    return { length: region.to - region.from, lineChunks: false, chunk, read };
};

/**
 * The region a parse takes around a range past the partial tree. It starts where the tree shows
 * a parse reads the range as the whole document does (`parseStart`) within `REGION_BACK`
 * characters; failing that, at the earliest line in that reach that starts without indentation,
 * so a fenced code block opened there (with blank lines in it) still reads as code. A fence opened
 * further up than the tree or that reach shows reads wrong until the parser gets there. The
 * parse ends at the first blank line after the range that no indented line follows (code, or a
 * list item's content, goes on past blank lines) and that follows no hard break, within
 * `REGION_AHEAD` characters. On a line longer than that reach (one paragraph of megabytes), it
 * starts inside the line when the range lies further into it, and ends inside it when the line
 * runs on further past the range (`lineWindow`), so a span opened or closed outside that window
 * reads wrong until then too.
 */
const regionAround = (state: EditorState, tree: Tree, range: Span): Region => {
    const window = lineWindow(state, range);
    const first = state.doc.lineAt(range.from);
    const reach = Math.max(0, range.from - REGION_BACK);
    let inside =
        window && window.from > first.from
            ? (windowStart(state, tree, first, window.from) ?? {
                  from: window.from,
                  carried: [],
                  context: [],
                  leads: [],
              })
            : null;
    let found = inside ? null : parseStart(state, tree, range.from, reach);
    // A line above that the reach ends in, where the parse would start in it or at its start
    // (which may leave out the blocks it is in: a lazy line in a quote), or on a line of text
    // right under it where the tree doesn't show its block ending there (a table row may follow,
    // a setext underline make it a heading), or finds no start (a table that starts further
    // back): the start of that line's own parse, when that is within reach of it or on a
    // line that isn't long; else, for a long line, a window inside it from the reach on, with its
    // context.
    const above = state.doc.lineAt(reach);
    if (!inside && above.from < reach && above.number < first.number) {
        const under =
            found?.from === above.to + 1 &&
            /[^ \t>]/.test(lineHead(state, above)) &&
            /[^ \t>]/.test(lineHead(state, state.doc.lineAt(found.from))) &&
            (parsedLength(tree) <= found.from || (leafAt(tree, above.to)?.to ?? 0) > found.from);
        const long = above.length > REGION_BACK;
        if (!found || found.from < above.to || under) {
            const back = Math.max(0, above.from - REGION_BACK);
            const own = long ? null : parseStart(state, tree, above.from, back);
            // At a line of its own that starts within that reach or isn't long.
            const at = own && state.doc.lineAt(own.from);
            if (own && at && (at.from >= back || at.length <= REGION_BACK)) found = own;
            else if (long) found = null;
        }
        const word = found || !long ? null : /(?<=\s)\p{L}/u.exec(state.sliceDoc(reach, above.to));
        if (word) inside = windowStart(state, tree, above, reach + word.index);
    }
    const start = inside ??
        found ?? {
            from: unindentedLine(state, range.from, reach),
            carried: [],
        };
    // The parse reads the window's context, then the window from its lead (or from the start).
    const context = inside?.context ?? [];
    const leads = inside?.leads ?? [];
    const region = (to: number, closed: boolean): Region => ({
        from: context[0]?.from ?? start.from,
        carried: start.carried,
        to,
        closed,
        ranges: [...context, { from: start.from, to }],
        leads,
    });
    const line = state.doc.lineAt(range.to);
    if (window && window.to < line.to) return region(window.to, false);
    let last = line;
    let closed = true;
    for (let count = 0; last.number < state.doc.lines; count++) {
        let next = state.doc.line(last.number + 1);
        // Whitespace under a hard break may go on the block (Lezer keeps it in some paragraphs).
        const kept = next.length > 0 && last.text.endsWith("\\");
        while (
            !kept &&
            isBlank(next.text) &&
            next.number < state.doc.lines &&
            next.to <= line.to + REGION_AHEAD
        ) {
            next = state.doc.line(next.number + 1);
        }
        if (!/^[ \t]+\S/.test(next.text) && last.number + 1 < next.number) break;
        if (!kept && isBlank(next.text)) break;
        if (count >= REGION_LINES || next.to > line.to + REGION_AHEAD) {
            closed = false;
            break;
        }
        last = next;
    }
    return region(last.to, closed);
};

/** The leaf block that ends at or holds a position, if any. */
const leafAt = (tree: Tree, position: number): SyntaxNode | null => {
    for (let node: SyntaxNode | null = tree.resolveInner(position, -1); node; node = node.parent) {
        if (isLeafBlock(node) && node.name !== "TableCell") return node;
        if (node.name === "Table") return node;
    }
    return null;
};

/** The earliest line from `reach` to a position's line that starts without indentation. */
const unindentedLine = (state: EditorState, position: number, reach: number): number => {
    let back = state.doc.lineAt(position);
    let from = back.from;
    while (back.from >= reach) {
        if (/^\S/.test(back.text)) from = back.from;
        if (back.number === 1) break;
        back = state.doc.line(back.number - 1);
    }
    return from;
};

/** Blocks a bounded parse can start inside of: their lines carry their markers, or it carries them. */
const START_INSIDE = new Set(["Blockquote", "BulletList", "OrderedList", "ListItem"]);

/** Blocks a line right under them can go on once it holds text (lazily, as a row, as a title). */
const GOES_ON = new Set(["Paragraph", "Task", "Table", "LinkReference"]);

/**
 * Where a bounded parse that reads the line of a position as the tree does can start, no further
 * back than `reach`: at the line of the outermost block above or around the line that
 * starts within reach; past a block that starts further back and ends above the line, on the line
 * after it (or after the outermost block around it that ends there too); inside list items that
 * start further back, carrying their markers (`carry`). In a region parse of the tree, where that
 * parse starts, when that is within reach. In a paragraph (or setext heading) that starts further
 * back, or on a blank line right under a paragraph that does (the toolbar's empty pair there may
 * go on it), at a line of the paragraph within reach (`paragraphLine`). Null where the line lies
 * in another block that starts further back, or is blank right under a table or link definition
 * that does. Blocks that start on the line itself don't count: with the toolbar's pair in it, the
 * line may read as another block (`1.` with a pair after it is no list marker, and may go on the
 * block above).
 */
export const parseStart = (
    state: EditorState,
    tree: Tree,
    position: number,
    reach: number,
    windows = true,
): ParseStart | null => {
    const line = state.doc.lineAt(position);
    // The blocks around the start that it goes into, and the list items among them.
    const path: SyntaxNode[] = [];
    const items = (blocks = path) => blocks.filter((block) => block.name === "ListItem");
    // A start at a line of a paragraph up to `last` (`paragraphLine`): the paragraph that holds the
    // line or ends right above it, or the one before a start where no line fits the columns of the
    // list items around (`carry`).
    const inParagraph = (block: SyntaxNode | null, last = line): ParseStart | null =>
        block && PARAGRAPHS.test(block.name)
            ? paragraphLine(state, tree, items(), reach, last, windows)
            : null;
    let node = tree.topNode;
    const region = regionNode(tree, line.from);
    if (region) {
        // A window's lead starts inside its line and carries that line's blocks: the parse reads
        // on from there, as the region's did.
        const parsed = regionAt(state, region.from, line.from);
        if (parsed && (parsed.window || state.doc.lineAt(parsed.from).from >= reach)) {
            return { from: parsed.from, carried: parsed.carried };
        }
        node = region;
    }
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
        const own = lineHead(state, line);
        const blank =
            /^(?:[ \t]*>)*[ \t]*$/.test(own) && quotes(own) <= quotes(lineHead(state, last));
        if (GOES_ON.has(child.name) && blank && last.number + 1 === line.number) {
            return child.name === "Table" || child.name === "LinkReference"
                ? null
                : inParagraph(child, last);
        }
        // The lines between are blank: the parse may start at any of them, after the blocks around
        // the child that end above the line too, in the list items around those. (A partial tree
        // that stops above the line cuts the blocks around its end short: they may go on, but a
        // quote ends at a line within reach that lacks its `>`, `quoteEnd`.)
        const covered = parsedLength(tree) > line.from;
        const between = Math.max(last.number + 1, state.doc.lineAt(reach).number);
        const ended = covered
            ? path.findIndex((block) => block.to < line.from)
            : quoteEnd(state, path, between, line.number);
        const outer = ended < 0 ? child : (path[ended] ?? child);
        const after = Math.max(state.doc.lineAt(outer.to).to + 1, state.doc.lineAt(reach).from);
        const around = ended < 0 ? items() : items(path.slice(0, ended));
        return carry(state, around, after, line) ?? inParagraph(child, last);
    }
};

/**
 * The first quote in a path of blocks that ends on the lines from `first` to `last`, as its index:
 * a line without its `>` that is blank, or that comes after a blank line (no paragraph it could go
 * on lazily); -1 for none. A partial tree cuts the quotes around its end short, but the lines
 * after it show where they end (the caller passes those within its reach). A line's first
 * characters tell.
 */
const quoteEnd = (state: EditorState, path: SyntaxNode[], first: number, last: number): number => {
    let depth = 0;
    return path.findIndex((block) => {
        if (block.name !== "Blockquote") return false;
        depth++;
        let open = true;
        for (let number = first; number <= last; number++) {
            const text = lineHead(state, state.doc.line(number));
            const marks = /^(?:[ \t]*>)*/.exec(text)?.[0] ?? "";
            const blank = isBlank(text.slice(marks.length));
            if (marks.split(">").length - 1 < depth && (blank || !open)) return true;
            open = !blank;
        }
        return false;
    });
};

/** The region parse that holds a position in a tree `regionTree` built, if any. */
const regionNode = (tree: Tree, position: number): SyntaxNode | null => {
    for (let node = tree.topNode.firstChild; node?.name === "Document"; node = node.nextSibling) {
        if (node.from <= position && position <= node.to) return node;
    }
    return null;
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
 * start reads wrong until the parser gets there.
 */
const paragraphLine = (
    state: EditorState,
    tree: Tree,
    items: SyntaxNode[],
    reach: number,
    line: Line,
    windows: boolean,
): ParseStart | null => {
    for (let at = state.doc.lineAt(reach); at.number <= line.number;) {
        // In a line that starts further back, at a word start within reach, as `lineWindow` does,
        // with the line's prefixes as a lead (`windowStart`, not for the start of a window's own
        // context); without them, only outside list items, whose context that start would lose.
        const word = at.from < reach ? /(?<=\s)\p{L}/u.exec(state.sliceDoc(reach, at.to)) : null;
        const inside = word && windows ? windowStart(state, tree, at, reach + word.index) : null;
        if (inside && !inside.context.length) return { from: inside.from, carried: inside.leads };
        if (word && !items.length) return { from: reach + word.index, carried: [] };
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

/**
 * Where the region parse of the last tree `regionTree` built that starts at `from` starts reading
 * the line at `line`, if there is one: the region's start, or a window's lead (`window`, when the
 * region reads nothing before it).
 */
const regionAt = (
    state: EditorState,
    from: number,
    line: number,
): (ParseStart & { window: boolean }) | null => {
    const region = regionsOf(state).find((region) => region.from === from);
    const range = region?.ranges.findLast((range) => range.from <= line);
    if (!region || !range) return null;
    const leads = region.leads.filter((lead) => lead.from === range.from);
    const carried = range.from === region.from ? [...region.carried, ...leads] : leads;
    // Not past a skip: a parse from the lead would lack the context the region read before it.
    return { from: range.from, carried, window: leads.length > 0 && region.ranges.length === 1 };
};

/** The end of the window lead of the last tree `regionTree` built that holds a position, or it. */
const leadEnd = (state: EditorState, position: number): number => {
    for (const region of regionsOf(state)) {
        for (const lead of region.leads) {
            if (lead.from <= position && position < lead.to) return lead.to;
        }
    }
    return position;
};

/**
 * Whether a position is where a long line's window starts its text in the last tree
 * `regionTree` built, outside a table cell: a paragraph or heading that starts there may go on
 * from lines before it.
 */
export const isWindowStart = (state: EditorState, position: number): boolean => {
    if (!regionsOf(state).some((region) => region.leads.some((lead) => lead.to === position))) {
        return false;
    }
    for (let node: SyntaxNode | null = treeAt(state, position).resolveInner(position, 1); node;) {
        if (node.name === "TableCell") return false;
        node = node.parent;
    }
    return true;
};

/**
 * Whether a position's block is read from inside its line: the region parse that reads it starts
 * there (a long line's window, `lineWindow`), and never sees the line's text before it.
 */
export const readFromInsideLine = (state: EditorState, position: number): boolean => {
    const line = state.doc.lineAt(position);
    return regionsOf(state).some(({ ranges }) =>
        ranges.some(
            (range) => line.from < range.from && range.from <= position && position <= range.to,
        ),
    );
};

/** The region parses of the last tree `regionTree` built for the document. */
const regionsOf = (state: EditorState): Parsed[] => regions.get(state.doc)?.used ?? [];

/**
 * What a region parse of the last tree `regionTree` built puts in place of a span of the document
 * (a carried list marker, a window's lead), or null where it reads the document's text.
 */
const carriedText = (state: EditorState, span: Span): string | null => {
    for (const region of regionsOf(state)) {
        for (const part of [...region.carried, ...region.leads]) {
            if (part.from <= span.from && span.to <= part.to) {
                return part.insert.slice(span.from - part.from, span.to - part.from);
            }
        }
    }
    return null;
};

/** Where a list item's marker sits on its first line, and the columns its content is indented. */
interface ItemMark {
    column: number;
    width: number;
    text: string;
}

/**
 * The columns between a list marker and its item's content, from the text after the marker: one
 * when more than four spaces or no text follow it; null for tabs.
 */
const contentGap = (rest: string): number | null => {
    if (/^ *\t/.test(rest)) return null;
    const spaces = /^ */.exec(rest)?.[0].length ?? 0;
    return spaces === rest.length || spaces > 4 ? 1 : spaces;
};

const itemMark = (state: EditorState, item: SyntaxNode): ItemMark | null => {
    const mark = item.getChild("ListMark");
    if (!mark) return null;
    const first = state.doc.lineAt(mark.from);
    const rest = state.sliceDoc(mark.to, first.to);
    const gap = contentGap(rest);
    if (gap === null || /\t/.test(state.sliceDoc(first.from, mark.to))) return null;
    const column = mark.from - first.from;
    return { column, width: mark.to - mark.from + gap, text: markText(state, mark) };
};

/**
 * A parse start inside list items that start further back: the first line from `from` that isn't
 * blank gets each item's marker in its indentation, so it reads in the items (indented by four on
 * its own, it would be code), when its text starts right at the innermost item's content column
 * (each item at the content column of the one around it), or is code four columns past it. When
 * that line comes after `last` (the position's line is blank) and is indented less than that, it
 * isn't in the items and nothing is carried. Null when it doesn't fit otherwise (a tab in the
 * indentation, a line indented one to three columns past the content, or one up to `last`
 * indented less).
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
        const head = lineHead(state, line);
        if (!isBlank(head)) {
            // Spaces as wide as the items' indentation, then the text; or code, indented four
            // more, after an innermost marker the content follows one space after (`-     a` is an
            // item whose content is code, as the line is in the items).
            const indent = /^ */.exec(head)?.[0].length ?? 0;
            const inner = marks.at(-1);
            const code = indent >= end + 4 && !!inner && inner.width === inner.text.length + 1;
            const fits = (indent === end || code) && head.charAt(indent) !== "\t";
            const carried = fits ? carriedMarks(line, marks) : [];
            // Not where the markers and the line's text make a thematic break (`- - -` from an
            // empty item's `-`), which the line in the items isn't.
            const text = carried.map((part) => part.insert).join("") + head.slice(end);
            if (fits && !isThematicBreak(text)) return { from, carried };
            if (fits) return null;
            const outside = /[^ ]/.test(head.slice(0, end));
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

/** A list item's marker, also where a region parse carried it (the document has other text there). */
const markText = (state: EditorState, mark: SyntaxNode): string =>
    carriedText(state, mark) ?? state.sliceDoc(mark.from, mark.to);

/** Leaf blocks whose lines after the first one a window reads as theirs once it reads that line. */
const OPENED_BLOCKS = new Set([
    "FencedCode",
    "CodeBlock",
    "HTMLBlock",
    "CommentBlock",
    "ProcessingInstructionBlock",
]);

/** How much of a long line's text a parse of its context takes, to tell the blocks it is in. */
const LINE_HEAD = 64;

/**
 * Where the parse of a window that starts inside a long line, at `at`, starts, and the context it
 * reads first: a parse of the lines above (from `parseStart`) and the line's first
 * characters shows the blocks the line is in. The window then gets the line's prefixes as a lead
 * in the text it skips right before it: each quote's `>` and each list item's marker (or, after
 * context lines, the indentation of a line that goes on in the item), an ATX heading's `#`s, an
 * indented code block's indentation. In a table, the context is the lines above down to the
 * table's delimiter row, so the window's text is a row; in a fenced code or HTML block, the lines
 * above down to the block's first one (or the line's first characters, where the block starts on
 * it), so the window's text is the block's. Null where the lead doesn't fit (tabs in a list
 * item's indentation, too little of the line before the window).
 */
const windowStart = (
    state: EditorState,
    tree: Tree,
    line: Line,
    at: number,
): WindowStart | null => {
    // Every reading of an update asks again (each style's): one parse of the context serves all.
    let known = windowStarts.get(state.doc);
    if (!known) windowStarts.set(state.doc, (known = new Map()));
    const key = `${parsedLength(tree)} ${at}`;
    if (!known.has(key)) known.set(key, contextOf(state, tree, line, at));
    return known.get(key) ?? null;
};

/** Where a window's parse starts, the context it reads first and the lead it puts in. */
interface WindowStart extends ParseStart {
    context: Span[];
    leads: Carried[];
}

/** The window starts worked out for a document, by the tree's length and the window's start. */
const windowStarts = new WeakMap<object, Map<string, WindowStart | null>>();

/** `windowStart`'s work. */
const contextOf = (state: EditorState, tree: Tree, line: Line, at: number): WindowStart | null => {
    const reach = Math.max(0, line.from - REGION_BACK);
    // Where the tree shows nothing before the line, the earliest unindented line in reach rather
    // than the line itself (a lazy line's list item may start above it).
    const found = parseStart(state, tree, line.from, reach, false);
    const bare = !found || (found.from >= line.from && parsedLength(tree) < line.from);
    const start = bare ? { from: unindentedLine(state, line.from, reach), carried: [] } : found;
    const prefixes = /^(?:[ \t]*(?:>|[-+*]|\d{1,9}[.)])(?=[ \t]))*[ \t]*/;
    const head = prefixes.exec(lineHead(state, line))?.[0].length ?? 0;
    // A line that may be a table's header row (a pipe in it, a delimiter row under it): its
    // context's parse reads it as that many empty cells and the delimiter row, so it shows whether
    // and in what blocks Lezer starts a table there (a lazy line leaves the blocks it lacks).
    const below = line.number < state.doc.lines ? state.doc.line(line.number + 1) : null;
    const next = below && below.length <= LINE_HEAD * 16 ? below.text : "";
    const rowStart = /^[|\p{L}\p{N}]/u.test(state.sliceDoc(line.from + head, line.from + head + 2));
    const candidate = DELIMITER_ROW.test(next) && rowStart;
    const content = candidate ? state.sliceDoc(line.from + head, line.to) : "";
    const header = PIPE.test(content);
    const cells = header ? rowCells(content) : 0;
    const cut = header ? line.from + head : Math.min(at, line.from + head + LINE_HEAD);
    let text = editedSlice(state, { from: start.from, to: cut }, start.carried);
    if (header) text += `${"|".repeat(cells + 1)}\n${next}`;
    const parsed = markdownLanguage.parser.parse(text);
    const lineStart = line.from - start.from;
    const containers: SyntaxNode[] = [];
    let leaf = null as SyntaxNode | null;
    let table = null as SyntaxNode | null;
    for (let node: SyntaxNode | null = parsed.resolveInner(lineStart + head, 1); node;) {
        if (node.name === "Blockquote" || node.name === "ListItem") containers.unshift(node);
        else if (node.name === "Table") table = node;
        else if (!leaf && isLeafBlock(node)) leaf = node;
        node = node.parent;
    }
    // The context's end: after a table's delimiter row, a block's first line, or on the line.
    let end = null as number | null;
    const delimiter = table?.getChild("TableDelimiter");
    if (delimiter && delimiter.to < lineStart) end = delimiter.to + 1;
    else if (leaf && OPENED_BLOCKS.has(leaf.name)) {
        const opener = text.indexOf("\n", leaf.from);
        end = leaf.from < lineStart && opener >= 0 ? opener + 1 : text.length;
    }
    let lead = "";
    if (end !== text.length) {
        // The prefixes of a line in the containers: their markers on its first line, quote
        // markers and indentation on a later one.
        const prefix = (first: boolean): string | null => {
            let out = "";
            for (const node of containers) {
                if (node.name === "Blockquote") {
                    out += "> ";
                    continue;
                }
                const mark = node.getChild("ListMark");
                const width = mark && markWidth(text, mark);
                if (!mark || !width) return null;
                out += first ? text.slice(mark.from, mark.to).padEnd(width) : " ".repeat(width);
            }
            return out;
        };
        const own = prefix(end === null);
        if (own === null) return null;
        lead = own;
        if (leaf?.name === "CodeBlock") lead += CONTINUATION_INDENT;
        const level = /^ATXHeading(\d)$/.exec(leaf?.name ?? "")?.[1];
        if (level) lead += "#".repeat(Number(level)) + " ";
        // A table's header row: the window's text gets as many cells, empty ones in its lead.
        const row = table?.getChild("TableHeader");
        const starts = header && row !== null && row !== undefined && row.from <= lineStart + head;
        if (starts) lead += "|".repeat(cells - rowCells(state.sliceDoc(at, line.to)) + 1);
        // A line that goes on a paragraph (lazily, maybe) stays one: the lead is the paragraph's
        // first line, then the line's own prefix. Lezer tries a table only where that first line
        // has a pipe, so the lead's has one where the paragraph's does; where the window's text,
        // first on its line, would differ in that, the lead is such a line too.
        // (Only where a delimiter row follows in reach: elsewhere no table starts either way.)
        if (leaf?.name === "Paragraph" && !starts) {
            const goesOn = leaf.from < lineStart;
            const tables = goesOn || delimiterBelow(state, line);
            const first = goesOn
                ? text.slice(leaf.from, text.indexOf("\n", leaf.from))
                : tables
                  ? state.sliceDoc(line.from + head, line.to)
                  : "";
            const pipe = PIPE.test(first);
            if (goesOn || (tables && pipe !== PIPE.test(state.sliceDoc(at, line.to)))) {
                const next = goesOn ? state.sliceDoc(line.from, line.from + head) : prefix(false);
                lead = `${own}${pipe ? "|" : "x"}\n${next ?? ""}`;
            }
        }
    }
    if (at - lead.length < Math.max(line.from, start.from + (end ?? 0))) return null;
    const leads = lead ? [{ from: at - lead.length, to: at, insert: lead }] : [];
    const context = end === null ? [] : [{ from: start.from, to: start.from + end }];
    return { from: at - lead.length, carried: end === null ? [] : start.carried, context, leads };
};

/** Whether a line that looks like a table's delimiter row follows a line within `REGION_AHEAD`. */
const delimiterBelow = (state: EditorState, line: Line): boolean => {
    for (let number = line.number + 1; number <= state.doc.lines; number++) {
        const below = state.doc.line(number);
        if (below.from - line.to > REGION_AHEAD) return false;
        if (below.length <= LINE_HEAD * 16 && DELIMITER_ROW.test(below.text)) return true;
    }
    return false;
};

/** A table's delimiter row, maybe in quotes, as Lezer reads one. */
const DELIMITER_ROW = /^[>\s]*\|?(\s*:?-+:?\s*\|)+(\s*:?-+:?\s*)?$/;

/** A pipe that no backslash escapes. */
const PIPE = /(?:^|[^\\])(?:\\\\)*\|/;

/** The cells of a line read as a table row, as Lezer counts them (pipes a backslash escapes are text). */
export const rowCells = (text: string): number => {
    let count = 0;
    let first = true;
    let cell = false;
    let escaped = false;
    for (const char of text) {
        if (char === "|" && !escaped) {
            if (!first || cell) count++;
            first = false;
            cell = false;
        } else if (escaped || (char !== " " && char !== "\t")) {
            cell = true;
        }
        escaped = !escaped && char === "\\";
    }
    return count + (cell ? 1 : 0);
};

/** The columns a list item's marker and the spaces after it take, in a parse's text; null for tabs. */
const markWidth = (text: string, mark: SyntaxNode): number | null => {
    const end = text.indexOf("\n", mark.to);
    const rest = text.slice(mark.to, end < 0 ? text.length : end);
    const gap = contentGap(rest);
    return gap === null ? null : mark.to - mark.from + gap;
};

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
