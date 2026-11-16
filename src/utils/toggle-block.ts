import { EditorSelection, EditorState, type SelectionRange } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import escapeStringRegexp from "escape-string-regexp";

export interface BlockMatch {
    from: number;
    to: number;
    content: string;
}

/**
 * Checks whether the selection matches a formatted block of text.
 */
export const checkBlock = (editor: EditorView, characters: string): BlockMatch | null =>
    findBlock(editor.state, editor.state.selection.main, characters, false);

/**
 * Toggles a block of text to be formatted. Every selection range is toggled on its own.
 */
export const toggleBlock = (editor: EditorView, characters: string) => {
    const { state } = editor;
    const offset = characters.length * 2;

    editor.dispatch(
        state.changeByRange((range) => {
            const match = findBlock(state, range, characters, false);
            if (match) {
                return {
                    changes: [{ from: match.from, insert: match.content, to: match.to }],
                    range: EditorSelection.range(match.from, match.to - offset),
                };
            }
            if (isInsideEmptyPair(state, range)) {
                const cursor = range.from;
                return {
                    changes: [{ from: cursor, insert: characters + characters }],
                    range: EditorSelection.cursor(cursor + characters.length),
                };
            }
            const { from, to } = expandSelection(state, range, characters, true);
            const text = state.sliceDoc(from, to);
            return {
                changes: [{ from, insert: `${characters}${text}${characters}`, to }],
                range:
                    from === to
                        ? EditorSelection.cursor(from + characters.length)
                        : EditorSelection.range(from, to + offset),
            };
        }),
    );

    editor.focus();
};

const matchWindow = (
    state: EditorState,
    range: SelectionRange,
    characters: string,
    minimal: boolean,
): BlockMatch | null => {
    const { from, to } = expandSelection(state, range, characters, minimal);
    const escaped = escapeStringRegexp(characters);
    const match = new RegExp(`^${escaped}(.*)${escaped}$`, "s").exec(state.sliceDoc(from, to));
    if (!match) return null;
    return { from, to, content: match[1] ?? "" };
};

const isWordCharacter = (char: string): boolean => /[\p{L}\p{N}]/u.test(char);

/**
 * Detects an empty pair of delimiters with the cursor exactly in the middle. The expansion in
 * `expandSelection` needs content between the delimiters, so it can't settle on an empty pair.
 */
const findEmptyPair = (
    state: EditorState,
    range: SelectionRange,
    characters: string,
): BlockMatch | null => {
    const { from: cursor, to } = range;
    if (cursor !== to) return null;

    const start = cursor - characters.length;
    const end = cursor + characters.length;
    if (start < 0 || end > state.doc.length) return null;
    if (state.sliceDoc(start, cursor) !== characters || state.sliceDoc(cursor, end) !== characters)
        return null;
    if (isWordCharacter(state.sliceDoc(Math.max(0, start - 1), start))) return null;
    if (isWordCharacter(state.sliceDoc(end, end + 1))) return null;

    return { from: start, to: end, content: "" };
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

/**
 * Detects whether a one-character marker sits inside a doubled pair of itself (`**foo**` for `*`),
 * where the single-character match is usually just the inner half of each doubled marker. A
 * tripled pair (`***foo***`) holds both styles, so it doesn't count.
 */
const isInsideDoubledPair = (
    state: EditorState,
    range: SelectionRange,
    character: string,
    minimal: boolean,
): boolean =>
    findBlock(state, range, character.repeat(2), minimal) !== null &&
    findBlock(state, range, character.repeat(3), minimal) === null;

/**
 * Decides whether a match inside a doubled pair is a real pair of its own instead of half of the
 * doubled markers. A window match counts when neither of its markers touches another marker
 * character (`**a *x* b**`). An empty pair counts when the same non-marker character mirrors it
 * on both sides (`**~~**~~**`).
 */
const isStandalonePair = (
    state: EditorState,
    match: BlockMatch,
    character: string,
    isEmptyPair: boolean,
): boolean => {
    const charAt = (position: number): string =>
        position < 0 ? "" : state.sliceDoc(position, position + 1);

    if (isEmptyPair) {
        const before = charAt(match.from - 1);
        const after = charAt(match.to);
        return before !== "" && before === after && before !== character;
    }

    const touchesMarker = (position: number): boolean =>
        charAt(position - 1) === character || charAt(position + 1) === character;
    return !touchesMarker(match.from) && !touchesMarker(match.to - 1);
};

const findBlock = (
    state: EditorState,
    range: SelectionRange,
    characters: string,
    minimal: boolean,
): BlockMatch | null => {
    const expanded = matchWindow(state, range, characters, minimal);
    const emptyPair = findEmptyPair(state, range, characters);
    const candidates =
        expanded && expanded.content !== ""
            ? [
                  { match: expanded, isEmptyPair: false },
                  { match: emptyPair, isEmptyPair: true },
              ]
            : [
                  { match: emptyPair, isEmptyPair: true },
                  { match: expanded, isEmptyPair: false },
              ];
    const present = candidates.filter(
        (candidate): candidate is { match: BlockMatch; isEmptyPair: boolean } =>
            candidate.match !== null,
    );
    if (present.length === 0) return null;
    if (characters.length !== 1 || !isInsideDoubledPair(state, range, characters, minimal)) {
        return present[0]?.match ?? null;
    }

    const standalone = present.find(({ match, isEmptyPair }) =>
        isStandalonePair(state, match, characters, isEmptyPair),
    );
    return standalone?.match ?? null;
};

const isBoundary = (char: string, minimal: boolean): boolean =>
    char === "\n" || char === "\t" || (minimal && char === " ");

const expandSelection = (
    state: EditorState,
    range: SelectionRange,
    characters: string,
    minimal: boolean,
): { from: number; to: number } => {
    let { from, to } = range;

    while (from >= 0) {
        const newText = state.sliceDoc(from, to);
        if (isBoundary(newText[0] ?? "", minimal)) {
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
        if (isBoundary(newText.at(-1) ?? "", minimal)) {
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
