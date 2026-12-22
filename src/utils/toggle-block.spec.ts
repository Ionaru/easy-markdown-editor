import { history, redo, undo, undoDepth } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { Language, syntaxTree } from "@codemirror/language";
import { EditorSelection, EditorState, type StateField } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
// eslint-disable-next-line @typescript-eslint/no-shadow
import { describe, expect, it } from "vite-plus/test";

import { type BlockMatch, checkBlock, toggleBlock } from "./toggle-block.js";

const getEditor = (document: string, selection?: { anchor: number; head?: number }) =>
    new EditorView({
        state: EditorState.create({
            doc: document,
            extensions: [
                markdown({
                    base: markdownLanguage,
                }),
            ],
            selection,
        }),
    });

const getMultiEditor = (document: string, ranges: [number, number][], main = 0) =>
    new EditorView({
        state: EditorState.create({
            doc: document,
            selection: EditorSelection.create(
                ranges.map(([from, to]) => EditorSelection.range(from, to)),
                main,
            ),
            extensions: [
                markdown({
                    base: markdownLanguage,
                }),
                EditorState.allowMultipleSelections.of(true),
            ],
        }),
    });

describe.each(["*", "**", "`", "_", "__", "~~"])("checkBlock simple %s", (character) => {
    const wordSimple = `${character}foo${character}`;
    const wordSimpleWithSpace = `${character} foo ${character}`;
    const wordSquished = `bla${character}foo${character}bla`;
    const wordMultiWords = `${character}foo boo${character}`;
    const wordMultiWord = `${character}foo${character} ${character}boo${character}`;
    const wordMultiLine = `${character}foo${character}\n${character}boo${character}`;
    const wordMultiTab = `${character}foo${character}\t${character}boo${character}`;

    it("must detect an active block with selection point in the middle", () => {
        expect.assertions(1);

        const anchor = Math.floor(wordSimple.length / 2);
        const result = checkBlock(getEditor(wordSimple, { anchor }), character);
        expect(result).toBeTruthy();
    });

    it("must detect an active block with selection point in the middle of a word", () => {
        expect.assertions(1);

        const anchor = Math.floor(wordSquished.length / 2);
        const result = checkBlock(getEditor(wordSquished, { anchor }), character);
        if (character === "_" || character === "__") {
            expect(result).toBeNull();
        } else {
            expect(result).toBeTruthy();
        }
    });

    it("must not detect an active block with selection point in the middle of a word surrounded by spaces", () => {
        expect.assertions(1);

        const anchor = Math.floor(wordSimpleWithSpace.length / 2);
        const result = checkBlock(getEditor(wordSimpleWithSpace, { anchor }), character);
        if (character === "`") {
            expect(result).toEqual({ from: 0, to: 7, content: " foo " });
        } else {
            expect(result).toBeFalsy();
        }
    });

    it("must detect an active block with selection point at the start", () => {
        expect.assertions(1);

        const result = checkBlock(getEditor(wordSimple), character);
        expect(result).toBeTruthy();
    });

    it("must detect an active block with selection point at the end", () => {
        expect.assertions(1);

        const anchor = wordSimple.length;
        const result = checkBlock(getEditor(wordSimple, { anchor }), character);
        expect(result).toBeTruthy();
    });

    it("must detect an active block with partial selection range in the middle", () => {
        expect.assertions(1);

        const anchor = Math.floor(wordSimple.length / 2);
        const head = anchor + 1;
        const result = checkBlock(getEditor(wordSimple, { anchor, head }), character);
        expect(result).toBeTruthy();
    });

    it("must detect an active block with selection range of the full word", () => {
        expect.assertions(1);

        const anchor = character.length;
        const head = wordSimple.length - character.length;
        const result = checkBlock(getEditor(wordSimple, { anchor, head }), character);
        expect(result).toBeTruthy();
    });

    it("must detect an active block with selection range of the full text", () => {
        expect.assertions(1);

        const head = wordSimple.length;
        const result = checkBlock(getEditor(wordSimple, { anchor: 0, head }), character);
        expect(result).toBeTruthy();
    });

    it("must detect an active block with selection on the first of multiple lines", () => {
        expect.assertions(2);

        const [firstLine = ""] = wordMultiLine.split("\n");
        const anchor = Math.floor(firstLine.length / 2);
        const result = checkBlock(getEditor(wordMultiLine, { anchor }), character);
        expect(result).toBeTruthy();
        expect(result?.content).toBe("foo");
    });

    it("must detect an active block with selection on the second of multiple lines", () => {
        expect.assertions(2);

        const [firstLine = "", secondLine = ""] = wordMultiLine.split("\n");
        const anchor = Math.floor(secondLine.length / 2) + firstLine.length;
        const result = checkBlock(getEditor(wordMultiLine, { anchor }), character);
        expect(result).toBeTruthy();
        expect(result?.content).toBe("boo");
    });

    it("must detect an active block with selection at the end of multiple lines", () => {
        expect.assertions(2);

        const anchor = wordMultiLine.length;
        const result = checkBlock(getEditor(wordMultiLine, { anchor }), character);
        expect(result).toBeTruthy();
        expect(result?.content).toBe("boo");
    });

    it("must detect an active block with selection on the first of multiple words", () => {
        expect.assertions(2);

        const [firstWord = ""] = wordMultiWord.split(" ");
        const anchor = Math.floor(firstWord.length / 2);
        const result = checkBlock(getEditor(wordMultiWord, { anchor }), character);
        expect(result).toBeTruthy();
        expect(result?.content).toBe("foo");
    });

    it("must detect an active block with selection on the second of multiple words", () => {
        expect.assertions(2);

        const [firstWord = "", secondWord = ""] = wordMultiWord.split(" ");
        const anchor = Math.floor(secondWord.length / 2) + firstWord.length;
        const result = checkBlock(getEditor(wordMultiWord, { anchor }), character);
        expect(result).toBeTruthy();
        expect(result?.content).toBe("boo");
    });

    it("must detect an active block with selection at the end of multiple words", () => {
        expect.assertions(2);

        const anchor = wordMultiWord.length;
        const result = checkBlock(getEditor(wordMultiWord, { anchor }), character);
        expect(result).toBeTruthy();
        expect(result?.content).toBe("boo");
    });

    it("must detect an active block with selection on the first of multiple words separated by tab", () => {
        expect.assertions(2);

        const [firstWord = ""] = wordMultiTab.split("\t");
        const anchor = Math.floor(firstWord.length / 2);
        const result = checkBlock(getEditor(wordMultiTab, { anchor }), character);
        expect(result).toBeTruthy();
        expect(result?.content).toBe("foo");
    });

    it("must detect an active block with selection on the second of multiple words separated by tab", () => {
        expect.assertions(2);

        const [firstWord = "", secondWord = ""] = wordMultiTab.split("\t");
        const anchor = Math.floor(secondWord.length / 2) + firstWord.length;
        const result = checkBlock(getEditor(wordMultiTab, { anchor }), character);
        expect(result).toBeTruthy();
        expect(result?.content).toBe("boo");
    });

    it("must detect an active block with selection at the end of multiple words separated by tab", () => {
        expect.assertions(2);

        const anchor = wordMultiTab.length;
        const result = checkBlock(getEditor(wordMultiTab, { anchor }), character);
        expect(result).toBeTruthy();
        expect(result?.content).toBe("boo");
    });

    it("must detect an active block with selection on the first of a multi-word text", () => {
        expect.assertions(2);

        const [firstWord = ""] = wordMultiWords.split(" ");
        const anchor = Math.floor(firstWord.length / 2);
        const result = checkBlock(getEditor(wordMultiWords, { anchor }), character);
        expect(result).toBeTruthy();
        expect(result?.content).toBe("foo boo");
    });

    it("must detect an active block with selection on the second of a multi-word text", () => {
        expect.assertions(2);

        const [firstWord = "", secondWord = ""] = wordMultiWords.split(" ");
        const anchor = Math.floor(secondWord.length / 2) + firstWord.length;
        const result = checkBlock(getEditor(wordMultiWords, { anchor }), character);
        expect(result).toBeTruthy();
        expect(result?.content).toBe("foo boo");
    });
});

describe("checkBlock special cases", () => {
    it("must not detect an active block when another markdown block is used with more of the same characters", () => {
        expect.assertions(1);

        const result = checkBlock(getEditor("**foo**", { anchor: 4 }), "*");
        expect(result).toBeFalsy();
    });

    it("must not detect an active block when another markdown block is used with more of the same characters in a bigger context", () => {
        expect.assertions(1);

        const result = checkBlock(getEditor("Some text **foo** more text", { anchor: 14 }), "*");
        expect(result).toBeFalsy();
    });

    it("must detect an active block in a bigger context", () => {
        expect.assertions(2);

        const result = checkBlock(getEditor("Some text **foo** more text", { anchor: 14 }), "**");
        expect(result).toBeTruthy();
        expect(result?.content).toBe("foo");
    });

    it("must detect an active block when another markdown block is used with different characters", () => {
        expect.assertions(1);

        const result = checkBlock(getEditor("__*foo*__", { anchor: 6 }), "*");
        expect(result).toBeTruthy();
    });

    it("must not detect an active block when another markdown block is used with less of the same characters", () => {
        expect.assertions(1);

        const result = checkBlock(getEditor("*foo*", { anchor: 3 }), "**");
        expect(result).toBeFalsy();
    });

    it.each(["*", "**"])(
        "must detect an active block when the characters are part of another styling block",
        (c) => {
            expect.assertions(1);

            const result = checkBlock(getEditor("***foo***", { anchor: 5 }), c);
            expect(result).toBeTruthy();
        },
    );
});

describe("toggleBlock", () => {
    it("must toggle a single word on with the selection at the start", () => {
        expect.assertions(1);

        const editor = getEditor("Word", { anchor: 0 });
        toggleBlock(editor, "*");
        expect(editor.state.doc.toString()).toBe("*Word*");
    });

    it("must toggle a single word on with the selection in the middle", () => {
        expect.assertions(1);

        const editor = getEditor("Word", { anchor: 2 });
        toggleBlock(editor, "*");
        expect(editor.state.doc.toString()).toBe("*Word*");
    });

    it("must toggle a single word on with the selection at the end", () => {
        expect.assertions(1);

        const editor = getEditor("Word", { anchor: 4 });
        toggleBlock(editor, "*");
        expect(editor.state.doc.toString()).toBe("*Word*");
    });

    it("must toggle a single word on in between other words", () => {
        expect.assertions(1);

        const editor = getEditor("Many words are typed here", { anchor: 7 });
        toggleBlock(editor, "*");
        expect(editor.state.doc.toString()).toBe("Many *words* are typed here");
    });

    it("must toggle a single word on in between other words big selection", () => {
        expect.assertions(1);

        const editor = getEditor("Many words are typed here", {
            anchor: 5,
            head: 10,
        });
        toggleBlock(editor, "*");
        expect(editor.state.doc.toString()).toBe("Many *words* are typed here");
    });

    it("must toggle a single word off with the selection at the start", () => {
        expect.assertions(1);

        const editor = getEditor("*Word*", { anchor: 0 });
        toggleBlock(editor, "*");
        expect(editor.state.doc.toString()).toBe("Word");
    });

    it("must toggle a single word off with the selection in the middle", () => {
        expect.assertions(1);

        const editor = getEditor("*Word*", { anchor: 3 });
        toggleBlock(editor, "*");
        expect(editor.state.doc.toString()).toBe("Word");
    });

    it("must toggle a single word off with the selection at the end", () => {
        expect.assertions(1);

        const editor = getEditor("*Word*", { anchor: 6 });
        toggleBlock(editor, "*");
        expect(editor.state.doc.toString()).toBe("Word");
    });

    it("must toggle a single word off in between other words", () => {
        expect.assertions(1);

        const editor = getEditor("Many *words* are typed here", { anchor: 8 });
        toggleBlock(editor, "*");
        expect(editor.state.doc.toString()).toBe("Many words are typed here");
    });

    it("must toggle a single word off in between other words big selection", () => {
        expect.assertions(1);

        const editor = getEditor("Many *words* are typed here", {
            anchor: 6,
            head: 11,
        });
        toggleBlock(editor, "*");
        expect(editor.state.doc.toString()).toBe("Many words are typed here");
    });

    it("must toggle a formatted sentence off", () => {
        expect.assertions(1);

        const editor = getEditor("*Many words are typed here*", { anchor: 8 });
        toggleBlock(editor, "*");
        expect(editor.state.doc.toString()).toBe("Many words are typed here");
    });

    it("must toggle a formatted sentence off in a big selection", () => {
        expect.assertions(1);

        const editor = getEditor("*Many words are typed here*", {
            anchor: 6,
            head: 11,
        });
        toggleBlock(editor, "*");
        expect(editor.state.doc.toString()).toBe("Many words are typed here");
    });

    it.each([
        { character: "*", expectedDoc: "**", expectedCursor: 1 },
        { character: "**", expectedDoc: "****", expectedCursor: 2 },
        { character: "`", expectedDoc: "``", expectedCursor: 1 },
        { character: "~~", expectedDoc: "~~~~", expectedCursor: 2 },
    ])(
        "must place the cursor between markers in an empty document for $character",
        ({ character, expectedDoc, expectedCursor }) => {
            expect.assertions(3);

            const editor = getEditor("", { anchor: 0 });
            toggleBlock(editor, character);
            expect(editor.state.doc.toString()).toBe(expectedDoc);
            expect(editor.state.selection.main.from).toBe(expectedCursor);
            expect(editor.state.selection.main.to).toBe(expectedCursor);
        },
    );

    it("must place the cursor between markers when cursor follows trailing whitespace", () => {
        expect.assertions(3);

        const editor = getEditor("hello ", { anchor: 6 });
        toggleBlock(editor, "*");
        expect(editor.state.doc.toString()).toBe("hello **");
        expect(editor.state.selection.main.from).toBe(7);
        expect(editor.state.selection.main.to).toBe(7);
    });

    it("must keep the wrapped word selected when cursor is inside a word", () => {
        expect.assertions(3);

        const editor = getEditor("Word", { anchor: 2 });
        toggleBlock(editor, "*");
        expect(editor.state.doc.toString()).toBe("*Word*");
        expect(editor.state.selection.main.from).toBe(0);
        expect(editor.state.selection.main.to).toBe(6);
    });
});

describe("empty delimiter pairs", () => {
    it.each<[string, string, number, string, BlockMatch | null]>([
        ["bold pair", "****", 2, "**", { from: 0, to: 4, content: "" }],
        ["bold pair is not italic", "****", 2, "*", null],
        ["strikethrough pair", "~~~~", 2, "~~", { from: 0, to: 4, content: "" }],
        ["underscore bold pair", "____", 2, "__", { from: 0, to: 4, content: "" }],
        ["underscore bold pair is not italic", "____", 2, "_", null],
        ["bold pair in text", "a **** b", 4, "**", { from: 2, to: 6, content: "" }],
        ["bold pair in text is not italic", "a **** b", 4, "*", null],
        ["strikethrough pair in text", "a ~~~~ b", 4, "~~", { from: 2, to: 6, content: "" }],
        ["italic pair after trailing space", "hello **", 7, "*", { from: 6, to: 8, content: "" }],
        ["code pair in text", "a `` b", 3, "`", { from: 2, to: 4, content: "" }],
        ["bold pair on its own line", "foo\n****\nbar", 6, "**", { from: 4, to: 8, content: "" }],
        ["bold pair in parentheses", "(****)", 3, "**", { from: 1, to: 5, content: "" }],
        ["bold pair in parentheses is not italic", "(****)", 3, "*", null],
        ["stacked italic pair", "******", 3, "*", { from: 2, to: 4, content: "" }],
        ["stacked bold pair", "******", 3, "**", { from: 1, to: 5, content: "" }],
        ["strikethrough nested in bold", "**~~~~**", 4, "~~", { from: 2, to: 6, content: "" }],
    ])("must detect the empty pair (%s)", (_name, document, anchor, characters, expected) => {
        expect.assertions(1);

        const result = checkBlock(getEditor(document, { anchor }), characters);
        expect(result).toEqual(expected);
    });

    it.each<[string, string, number, string]>([
        ["letter before and after", "a****b", 3, "**"],
        ["accented letters before and after", "é****é", 3, "**"],
        ["digits before and after", "1~~~~2", 3, "~~"],
        ["cursor between the opening stars of bold text", "Some text **foo** more text", 11, "*"],
        ["cursor between the stars of a closing bold marker", "foo**", 4, "*"],
    ])("must not detect an empty pair with %s", (_name, document, anchor, characters) => {
        expect.assertions(1);

        const result = checkBlock(getEditor(document, { anchor }), characters);
        expect(result).toBeNull();
    });

    it.each<[string, string, number, string, BlockMatch]>([
        ["italic", "*foo**bar*", 5, "*", { from: 0, to: 10, content: "foo**bar" }],
        ["bold", "**foo****bar**", 7, "**", { from: 0, to: 14, content: "foo****bar" }],
    ])(
        "must prefer a non-empty %s match over an empty pair at the cursor",
        (_name, document, anchor, characters, expected) => {
            expect.assertions(1);

            const result = checkBlock(getEditor(document, { anchor }), characters);
            expect(result).toEqual(expected);
        },
    );

    it.each<[string, string, string]>([
        ["strikethrough", "~~~~", "~~"],
        ["bold", "****", "**"],
    ])(
        "must not use the empty-pair rule for a non-empty %s selection",
        (_name, document, characters) => {
            expect.assertions(1);

            const result = checkBlock(getEditor(document, { anchor: 1, head: 3 }), characters);
            expect(result).toBeNull();
        },
    );

    it.each(["**", "~~"])("must remove an empty %s pair when toggled twice", (characters) => {
        expect.assertions(5);

        const editor = getEditor("", { anchor: 0 });
        toggleBlock(editor, characters);
        expect(editor.state.doc.toString()).toBe(characters.repeat(2));
        expect(editor.state.selection.main.from).toBe(characters.length);
        toggleBlock(editor, characters);
        expect(editor.state.doc.toString()).toBe("");
        expect(editor.state.selection.main.from).toBe(0);
        expect(editor.state.selection.main.to).toBe(0);
    });

    it.each([
        ["**", "a **** b"],
        ["~~", "a ~~~~ b"],
    ])("must remove an empty %s pair in the middle of text", (characters, document) => {
        expect.assertions(3);

        const editor = getEditor(document, { anchor: 4 });
        toggleBlock(editor, characters);
        expect(editor.state.doc.toString()).toBe("a  b");
        expect(editor.state.selection.main.from).toBe(2);
        expect(editor.state.selection.main.to).toBe(2);
    });

    it.each<[string, string, number, string, string, number]>([
        ["italic pair from stacked stars", "******", 3, "*", "****", 2],
        ["bold pair from stacked stars", "******", 3, "**", "**", 1],
        ["strikethrough pair nested in bold", "**~~~~**", 4, "~~", "****", 2],
    ])("must remove the %s", (_name, document, anchor, characters, expectedDoc, expectedCursor) => {
        expect.assertions(3);

        const editor = getEditor(document, { anchor });
        toggleBlock(editor, characters);
        expect(editor.state.doc.toString()).toBe(expectedDoc);
        expect(editor.state.selection.main.from).toBe(expectedCursor);
        expect(editor.state.selection.main.to).toBe(expectedCursor);
    });
});

describe("nesting inside an empty pair of another style", () => {
    it.each<[string, string, number, string, string, number]>([
        ["italic in bold pair", "****", 2, "*", "******", 3],
        ["strikethrough in bold pair", "****", 2, "~~", "**~~~~**", 4],
        ["bold in strikethrough pair", "~~~~", 2, "**", "~~****~~", 4],
        ["italic in strikethrough pair", "~~~~", 2, "*", "~~**~~", 3],
        ["bold in italic pair", "**", 1, "**", "******", 3],
        ["italic in bold pair in text", "a **** b", 4, "*", "a ****** b", 5],
        ["italic in bold pair on its own line", "foo\n****\nbar", 6, "*", "foo\n******\nbar", 7],
        ["italic in underscore pair", "____", 2, "*", "__**__", 3],
        ["bold in code pair", "``", 1, "**", "`****`", 3],
        ["strikethrough in bold pair in parentheses", "(****)", 3, "~~", "(**~~~~**)", 5],
        ["italic in strikethrough pair nested in bold", "**~~~~**", 4, "*", "**~~**~~**", 5],
        ["bold in empty brackets", "()", 1, "**", "(****)", 3],
    ])(
        "must insert the new pair at the cursor (%s)",
        (_name, document, anchor, characters, expectedDoc, expectedCursor) => {
            expect.assertions(3);

            const editor = getEditor(document, { anchor });
            toggleBlock(editor, characters);
            expect(editor.state.doc.toString()).toBe(expectedDoc);
            expect(editor.state.selection.main.from).toBe(expectedCursor);
            expect(editor.state.selection.main.to).toBe(expectedCursor);
        },
    );

    it("must put typed text between the new markers", () => {
        expect.assertions(1);

        const editor = getEditor("****", { anchor: 2 });
        toggleBlock(editor, "*");
        editor.dispatch(editor.state.replaceSelection("x"));
        expect(editor.state.doc.toString()).toBe("***x***");
    });

    it.each<[string, number, string, string, BlockMatch | null]>([
        ["****", 2, "*", "*", { from: 2, to: 4, content: "" }],
        ["****", 2, "*", "**", { from: 1, to: 5, content: "" }],
        ["****", 2, "~~", "~~", { from: 2, to: 6, content: "" }],
        ["****", 2, "~~", "**", { from: 0, to: 8, content: "~~~~" }],
        ["****", 2, "~~", "*", null],
        ["~~~~", 2, "**", "**", { from: 2, to: 6, content: "" }],
        ["~~~~", 2, "**", "~~", { from: 0, to: 8, content: "****" }],
        ["~~~~", 2, "**", "*", null],
        ["~~~~", 2, "*", "*", { from: 2, to: 4, content: "" }],
        ["a **** b", 4, "*", "*", { from: 4, to: 6, content: "" }],
        ["____", 2, "*", "*", { from: 2, to: 4, content: "" }],
        ["(****)", 3, "~~", "~~", { from: 3, to: 7, content: "" }],
    ])(
        "must read the new style as active afterwards (%s, cursor %i, toggled %s, checked %s)",
        (document, anchor, toggled, checked, expected) => {
            expect.assertions(1);

            const editor = getEditor(document, { anchor });
            toggleBlock(editor, toggled);
            expect(checkBlock(editor, checked)).toEqual(expected);
        },
    );

    it.each<[string, number, string]>([
        ["****", 2, "*"],
        ["****", 2, "~~"],
        ["~~~~", 2, "**"],
        ["**", 1, "**"],
    ])(
        "must remove only the new pair when toggled twice (%s, cursor %i, %s)",
        (document, anchor, characters) => {
            expect.assertions(3);

            const editor = getEditor(document, { anchor });
            toggleBlock(editor, characters);
            toggleBlock(editor, characters);
            expect(editor.state.doc.toString()).toBe(document);
            expect(editor.state.selection.main.from).toBe(anchor);
            expect(editor.state.selection.main.to).toBe(anchor);
        },
    );

    it("must nest inside an empty pair of punctuation that is not a style", () => {
        expect.assertions(3);

        const editor = getEditor('""', { anchor: 1 });
        toggleBlock(editor, "**");
        expect(editor.state.doc.toString()).toBe('"****"');
        expect(editor.state.selection.main.from).toBe(3);
        expect(editor.state.selection.main.to).toBe(3);
    });

    it.each<[string, string, number, number | undefined, string, string, number, number]>([
        ["letters touch the run", "a****b", 3, undefined, "~~", "~~a****b~~", 0, 10],
        [
            "letters touch the run in bold text",
            "**foo****bar**",
            7,
            undefined,
            "~~",
            "~~**foo****bar**~~",
            0,
            18,
        ],
        [
            "letter right of the run",
            "Some text **foo** more text",
            11,
            undefined,
            "~~",
            "Some text **~~foo~~** more text",
            12,
            19,
        ],
        ["selection not collapsed (thematic break, unchanged)", "****", 1, 3, "~~", "****", 1, 3],
        ["nothing after the cursor", "\u{1F600}", 2, undefined, "**", "**\u{1F600}**", 0, 6],
        ["letters at the cursor", "Word", 2, undefined, "*", "*Word*", 0, 6],
    ])(
        "must keep wrapping when the rule does not apply (%s)",
        (_name, document, anchor, head, characters, expectedDoc, expectedFrom, expectedTo) => {
            expect.assertions(3);

            const editor = getEditor(document, { anchor, head });
            toggleBlock(editor, characters);
            expect(editor.state.doc.toString()).toBe(expectedDoc);
            expect(editor.state.selection.main.from).toBe(expectedFrom);
            expect(editor.state.selection.main.to).toBe(expectedTo);
        },
    );
});

describe("a single-character style inside a doubled pair", () => {
    it.each<[string, string, number, number | undefined, string, BlockMatch]>([
        [
            "cursor after the content",
            "**a *x* b**",
            6,
            undefined,
            "*",
            { from: 4, to: 7, content: "x" },
        ],
        [
            "cursor before the closing marker",
            "**a *x* b**",
            7,
            undefined,
            "*",
            { from: 4, to: 7, content: "x" },
        ],
        ["selection of the content", "**a *x* b**", 5, 6, "*", { from: 4, to: 7, content: "x" }],
        [
            "cursor after an opening marker with text before it",
            "**a *x* b**",
            5,
            undefined,
            "*",
            { from: 4, to: 7, content: "x" },
        ],
        [
            "inside bold and strikethrough",
            "**~~*x*~~**",
            6,
            undefined,
            "*",
            { from: 4, to: 7, content: "x" },
        ],
        [
            "two-character content, cursor in the middle",
            "**a *xy* b**",
            6,
            undefined,
            "*",
            { from: 4, to: 8, content: "xy" },
        ],
        [
            "two-character content, cursor at the end",
            "**a *xy* b**",
            7,
            undefined,
            "*",
            { from: 4, to: 8, content: "xy" },
        ],
        ["underscore", "__a _x_ b__", 6, undefined, "_", { from: 4, to: 7, content: "x" }],
        [
            "underscore inside strikethrough",
            "__~~_x_~~__",
            6,
            undefined,
            "_",
            { from: 4, to: 7, content: "x" },
        ],
        [
            "italic pair before the bold",
            "*y* **a *x* b**",
            10,
            undefined,
            "*",
            { from: 8, to: 11, content: "x" },
        ],
        [
            "italic pair after the bold",
            "**a *x* b** and *y*",
            6,
            undefined,
            "*",
            { from: 4, to: 7, content: "x" },
        ],
    ])(
        "must read the style as active (%s)",
        (_name, document, anchor, head, characters, expected) => {
            expect.assertions(1);

            const editor = getEditor(document, { anchor, head });
            expect(checkBlock(editor, characters)).toEqual(expected);
        },
    );

    it.each<[string, string, number, string, string, number, number]>([
        ["italic in bold", "**a *x* b**", 6, "*", "**a x b**", 5, 5],
        ["italic in bold and strikethrough", "**~~*x*~~**", 6, "*", "**~~x~~**", 5, 5],
        ["two-character content", "**a *xy* b**", 6, "*", "**a xy b**", 5, 5],
        ["underscore in underscore bold", "__a _x_ b__", 6, "_", "__a x b__", 5, 5],
        ["underscore in strikethrough", "__~~_x_~~__", 6, "_", "__~~x~~__", 5, 5],
    ])(
        "must remove only the single-character pair (%s)",
        (_name, document, anchor, characters, expectedDoc, expectedFrom, expectedTo) => {
            expect.assertions(3);

            const editor = getEditor(document, { anchor });
            toggleBlock(editor, characters);
            expect(editor.state.doc.toString()).toBe(expectedDoc);
            expect(editor.state.selection.main.from).toBe(expectedFrom);
            expect(editor.state.selection.main.to).toBe(expectedTo);
        },
    );

    it("must toggle off and back on", () => {
        expect.assertions(8);

        const editor = getEditor("**a *x* b**", { anchor: 6 });
        toggleBlock(editor, "*");
        expect(editor.state.doc.toString()).toBe("**a x b**");
        expect(editor.state.selection.main.from).toBe(5);
        expect(editor.state.selection.main.to).toBe(5);
        expect(checkBlock(editor, "*")).toBeNull();

        toggleBlock(editor, "*");
        expect(editor.state.doc.toString()).toBe("**a *x* b**");
        expect(editor.state.selection.main.from).toBe(4);
        expect(editor.state.selection.main.to).toBe(7);
        expect(checkBlock(editor, "*")).toEqual({ from: 4, to: 7, content: "x" });
    });

    it.each<[string, string, number, string, string, number]>([
        ["italic in strikethrough in bold", "**~~**~~**", 5, "*", "**~~~~**", 4],
        ["underscore in strikethrough in underscore bold", "__~~__~~__", 5, "_", "__~~~~__", 4],
        ["empty pair between spaces in bold", "**a ** b**", 5, "*", "**a  b**", 4],
    ])(
        "must read an empty pair mirrored by other characters as its own pair (%s)",
        (_name, document, anchor, characters, expectedDoc, expectedCursor) => {
            expect.assertions(4);

            const editor = getEditor(document, { anchor });
            expect(checkBlock(editor, characters)).toEqual({ from: 4, to: 6, content: "" });
            toggleBlock(editor, characters);
            expect(editor.state.doc.toString()).toBe(expectedDoc);
            expect(editor.state.selection.main.from).toBe(expectedCursor);
            expect(editor.state.selection.main.to).toBe(expectedCursor);
        },
    );

    it("must round trip the empty italic pair nested in strikethrough in bold", () => {
        expect.assertions(8);

        const editor = getEditor("**~~~~**", { anchor: 4 });
        toggleBlock(editor, "*");
        expect(editor.state.doc.toString()).toBe("**~~**~~**");
        expect(editor.state.selection.main.from).toBe(5);
        expect(editor.state.selection.main.to).toBe(5);
        expect(checkBlock(editor, "*")).toEqual({ from: 4, to: 6, content: "" });

        toggleBlock(editor, "*");
        expect(editor.state.doc.toString()).toBe("**~~~~**");
        expect(editor.state.selection.main.from).toBe(4);
        expect(editor.state.selection.main.to).toBe(4);
        expect(checkBlock(editor, "*")).toBeNull();
    });

    it.each<[string, string, number, number | undefined, string]>([
        ["bold text, cursor in the word", "**foo**", 4, undefined, "*"],
        ["bold text in a sentence", "Some text **foo** more text", 14, undefined, "*"],
        ["bold text, whole selection", "**foo**", 0, 7, "*"],
        ["bold text, cursor after the opening marker", "**foo**", 2, undefined, "*"],
        ["bold text, cursor before the closing marker", "**foo**", 5, undefined, "*"],
        ["underscore bold text", "__foo__", 4, undefined, "_"],
        ["empty bold pair", "****", 2, undefined, "*"],
        ["empty strikethrough pair in bold", "**~~~~**", 4, undefined, "*"],
        ["empty pair that is not mirrored", "**~**", 4, undefined, "*"],
        ["cursor splitting the closing bold marker", "**(foo)**", 8, undefined, "*"],
    ])("must not read the style as active (%s)", (_name, document, anchor, head, characters) => {
        expect.assertions(1);

        const editor = getEditor(document, { anchor, head });
        expect(checkBlock(editor, characters)).toBeNull();
    });

    it.each<[string, string, number, string, number, number]>([
        ["empty pair that is not mirrored", "**~**", 4, "***~***", 0, 7],
        ["cursor splitting the closing bold marker", "**(foo)**", 8, "***(foo)***", 0, 11],
    ])(
        "must wrap the whole bold span (%s)",
        (_name, document, anchor, expectedDoc, expectedFrom, expectedTo) => {
            expect.assertions(3);

            const editor = getEditor(document, { anchor });
            toggleBlock(editor, "*");
            expect(editor.state.doc.toString()).toBe(expectedDoc);
            expect(editor.state.selection.main.from).toBe(expectedFrom);
            expect(editor.state.selection.main.to).toBe(expectedTo);
        },
    );

    it("must keep the triple marker content for bold italic", () => {
        expect.assertions(1);

        const editor = getEditor("***foo***", { anchor: 5 });
        expect(checkBlock(editor, "*")).toEqual({ from: 0, to: 9, content: "**foo**" });
    });

    it.each<[string, string, number, string, BlockMatch]>([
        ["bold around italic", "**a *x* b**", 6, "**", { from: 0, to: 11, content: "a *x* b" }],
        [
            "bold around strikethrough and italic",
            "**~~*x*~~**",
            6,
            "**",
            { from: 0, to: 11, content: "~~*x*~~" },
        ],
        [
            "strikethrough around italic in bold",
            "**~~*x*~~**",
            6,
            "~~",
            { from: 2, to: 9, content: "*x*" },
        ],
        [
            "underscore bold around italic",
            "__a _x_ b__",
            6,
            "__",
            { from: 0, to: 11, content: "a _x_ b" },
        ],
    ])(
        "must still read the outer style as active (%s)",
        (_name, document, anchor, characters, expected) => {
            expect.assertions(1);

            const editor = getEditor(document, { anchor });
            expect(checkBlock(editor, characters)).toEqual(expected);
        },
    );
});

describe("multiple selection ranges", () => {
    it.each<
        [string, string, [number, number][], number, string, BlockMatch | null, string, number[][]]
    >([
        [
            "two cursors, bold",
            "a b",
            [
                [0, 0],
                [2, 2],
            ],
            0,
            "**",
            null,
            "**a** **b**",
            [
                [0, 5],
                [6, 11],
            ],
        ],
        [
            "two selections, strikethrough",
            "foo bar",
            [
                [0, 3],
                [4, 7],
            ],
            0,
            "~~",
            null,
            "~~foo~~ ~~bar~~",
            [
                [0, 7],
                [8, 15],
            ],
        ],
        [
            "two italic words, both off",
            "*a* *b*",
            [
                [1, 1],
                [5, 5],
            ],
            0,
            "*",
            { from: 0, to: 3, content: "a" },
            "a b",
            [
                [0, 0],
                [2, 2],
            ],
        ],
        [
            "first range toggles off, second on",
            "**a** b",
            [
                [3, 3],
                [6, 6],
            ],
            0,
            "**",
            { from: 0, to: 5, content: "a" },
            "a **b**",
            [
                [1, 1],
                [2, 7],
            ],
        ],
        [
            "two cursors, code",
            "x y",
            [
                [0, 0],
                [2, 2],
            ],
            0,
            "`",
            null,
            "`x` `y`",
            [
                [0, 3],
                [4, 7],
            ],
        ],
        [
            "cursors on two lines",
            "hello world\nfoo bar",
            [
                [8, 8],
                [17, 17],
            ],
            0,
            "*",
            null,
            "hello *world*\nfoo *bar*",
            [
                [6, 13],
                [18, 23],
            ],
        ],
        [
            "main range is the second one",
            "*a* b",
            [
                [1, 1],
                [5, 5],
            ],
            1,
            "*",
            null,
            "a *b*",
            [
                [0, 0],
                [2, 5],
            ],
        ],
    ])(
        "must toggle every range on its own (%s)",
        (_name, document, ranges, main, style, expectedCheck, expectedDoc, expectedRanges) => {
            expect.assertions(3);

            const editor = getMultiEditor(document, ranges, main);
            expect(checkBlock(editor, style)).toEqual(expectedCheck);
            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDoc);
            expect(editor.state.selection.ranges.map((r) => [r.from, r.to])).toEqual(
                expectedRanges,
            );
        },
    );

    it.each<[string, string, number, BlockMatch | null, string, number, number]>([
        ["cursor after a word", "a b", 1, null, "*a* b", 0, 3],
        ["cursor in italic", "*a*", 1, { from: 0, to: 3, content: "a" }, "a", 0, 0],
        ["cursor inside an empty bold pair", "****", 2, null, "******", 3, 3],
        ["cursor after trailing space", "hello ", 6, null, "hello **", 7, 7],
    ])(
        "must not change a single range (%s)",
        (_name, document, anchor, expectedCheck, expectedDoc, from, to) => {
            expect.assertions(4);

            const editor = getEditor(document, { anchor });
            expect(checkBlock(editor, "*")).toEqual(expectedCheck);
            toggleBlock(editor, "*");
            expect(editor.state.doc.toString()).toBe(expectedDoc);
            expect(editor.state.selection.main.from).toBe(from);
            expect(editor.state.selection.main.to).toBe(to);
        },
    );
});

describe("reading styles from the markdown parse", () => {
    it.each<
        [
            string,
            string,
            number,
            number | undefined,
            string,
            BlockMatch | null,
            string,
            number,
            number,
        ]
    >([
        [
            "spaced code span",
            "` foo `",
            3,
            undefined,
            "`",
            { from: 0, to: 7, content: " foo " },
            " foo ",
            2,
            2,
        ],
        [
            "italic in bold italic",
            "***foo***",
            5,
            undefined,
            "*",
            { from: 0, to: 9, content: "**foo**" },
            "**foo**",
            4,
            4,
        ],
        [
            "italic after an opening marker with text before it",
            "**a *x* b**",
            5,
            undefined,
            "*",
            { from: 4, to: 7, content: "x" },
            "**a x b**",
            4,
            4,
        ],
        [
            "cursor between two italic-looking spans",
            "*foo**bar*",
            5,
            undefined,
            "*",
            { from: 0, to: 10, content: "foo**bar" },
            "foo**bar",
            4,
            4,
        ],
        [
            "code span next to the cursor inside bold",
            "**`a`**",
            0,
            undefined,
            "`",
            { from: 2, to: 5, content: "a" },
            "**a**",
            0,
            0,
        ],
        [
            "custom style with the cursor before the pair",
            "x ==a== y",
            2,
            undefined,
            "==",
            { from: 2, to: 7, content: "a" },
            "x a y",
            2,
            2,
        ],
        [
            "italic across two lines",
            "*a\nb*",
            4,
            undefined,
            "*",
            { from: 0, to: 5, content: "a\nb" },
            "a\nb",
            3,
            3,
        ],
    ])(
        "must read and remove the parsed span (%s)",
        (_name, document, anchor, head, style, expectedCheck, expectedDoc, from, to) => {
            expect.assertions(4);

            const editor = getEditor(document, { anchor, head });
            expect(checkBlock(editor, style)).toEqual(expectedCheck);
            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDoc);
            expect(editor.state.selection.main.from).toBe(from);
            expect(editor.state.selection.main.to).toBe(to);
        },
    );

    it("must not read an intraword underscore pair as italic", () => {
        expect.assertions(1);

        expect(checkBlock(getEditor("my_var_name", { anchor: 4 }), "_")).toBeNull();
    });

    it.each<
        [
            string,
            string,
            number,
            number | undefined,
            string,
            BlockMatch | null,
            string,
            number,
            number,
        ]
    >([
        [
            "bold",
            "Some text **foo** more",
            13,
            undefined,
            "**",
            { from: 10, to: 17, content: "foo" },
            "Some text foo more",
            11,
            11,
        ],
        [
            "empty strikethrough pair in bold",
            "**~~~~**",
            4,
            undefined,
            "~~",
            { from: 2, to: 6, content: "" },
            "****",
            2,
            2,
        ],
        ["empty bold pair is not italic", "****", 2, undefined, "*", null, "******", 3, 3],
        ["cursor in a plain word", "Word", 2, undefined, "*", null, "*Word*", 0, 6],
        [
            "selection of a whole bold italic",
            "***a***",
            0,
            7,
            "*",
            { from: 0, to: 7, content: "**a**" },
            "**a**",
            0,
            5,
        ],
        [
            "custom style with the cursor at the start of the pair",
            "==a== b",
            0,
            undefined,
            "==",
            { from: 0, to: 5, content: "a" },
            "a b",
            0,
            0,
        ],
    ])(
        "must keep unchanged behaviour (%s)",
        (_name, document, anchor, head, style, expectedCheck, expectedDoc, from, to) => {
            expect.assertions(4);

            const editor = getEditor(document, { anchor, head });
            expect(checkBlock(editor, style)).toEqual(expectedCheck);
            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDoc);
            expect(editor.state.selection.main.from).toBe(from);
            expect(editor.state.selection.main.to).toBe(to);
        },
    );

    it.each<[string, string, number, string, string, number]>([
        ["italic", "*.*", 3, "*", ".", 1],
        ["code", "`!`", 3, "`", "!", 1],
        ["bold around an empty strikethrough pair", "**~~~~**", 8, "**", "~~~~", 4],
        ["italic in a sentence", "x *.* y", 5, "*", "x . y", 3],
    ])(
        "must keep the cursor in the document when removing a span without letters from after it (%s)",
        (_name, document, anchor, characters, expectedDoc, expectedCursor) => {
            expect.assertions(3);

            const editor = getEditor(document, { anchor });
            toggleBlock(editor, characters);
            expect(editor.state.doc.toString()).toBe(expectedDoc);
            expect(editor.state.selection.main.from).toBe(expectedCursor);
            expect(editor.state.selection.main.to).toBe(expectedCursor);
        },
    );
});

describe("what a new pair wraps", () => {
    it.each<
        [
            string,
            string,
            number,
            number | undefined,
            string,
            BlockMatch | null,
            string,
            number,
            number,
        ]
    >([
        ["cursor between brackets", "()", 1, undefined, "**", null, "(****)", 3, 3],
        [
            "selection inside a word in brackets",
            "(foo bar)",
            2,
            4,
            "**",
            null,
            "(**foo** bar)",
            1,
            8,
        ],
        [
            "cursor before italic text",
            "*a *b* c*",
            0,
            undefined,
            "~~",
            null,
            "~~*a *b* c*~~",
            0,
            13,
        ],
        [
            "cursor in link text",
            "see [link](http://x.y) now",
            7,
            undefined,
            "**",
            null,
            "see [**link**](http://x.y) now",
            5,
            13,
        ],
        ["cursor in a code span", "x `a b` y", 4, undefined, "**", null, "x **`a b`** y", 2, 11],
        [
            "cursor in an opening tag",
            "a <b>x y</b> z",
            3,
            undefined,
            "*",
            null,
            "a *<b>x y</b>* z",
            2,
            14,
        ],
        [
            "cursor in a closing tag",
            "a <b>x y</b> z",
            11,
            undefined,
            "*",
            null,
            "a *<b>x y</b>* z",
            2,
            14,
        ],
        [
            "cursor in an intraword underscore word",
            "my_var_name",
            4,
            undefined,
            "_",
            null,
            "_my_var_name_",
            0,
            13,
        ],
        ["cursor after a bracket", "(a)", 1, undefined, "==", null, "(==a==)", 1, 6],
        [
            "selection inside a marker run (thematic break, unchanged)",
            "****",
            1,
            3,
            "~~",
            null,
            "****",
            1,
            3,
        ],
        [
            "opening tag whose closing tag is on another line",
            "a <b> c\n</b> d",
            3,
            undefined,
            "*",
            null,
            "a *<b>* c\n</b> d",
            2,
            7,
        ],
        ["cursor after a trailing space", "hello ", 6, undefined, "*", null, "hello **", 7, 7],
        ["cursor inside an empty bold pair", "****", 2, undefined, "~~", null, "**~~~~**", 4, 4],
        [
            "cursor in a link URL",
            "see [link](http://x.y) now",
            14,
            undefined,
            "**",
            null,
            "see **[link](http://x.y)** now",
            4,
            26,
        ],
        [
            "cursor in a bold word",
            "Some text **foo** more",
            13,
            undefined,
            "**",
            { from: 10, to: 17, content: "foo" },
            "Some text foo more",
            11,
            11,
        ],
    ])(
        "must wrap the right target (%s)",
        (_name, document, anchor, head, style, expectedCheck, expectedDoc, from, to) => {
            expect.assertions(4);

            const editor = getEditor(document, { anchor, head });
            expect(checkBlock(editor, style)).toEqual(expectedCheck);
            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDoc);
            expect(editor.state.selection.main.from).toBe(from);
            expect(editor.state.selection.main.to).toBe(to);
        },
    );
});

describe("a new pair must parse", () => {
    it.each<
        [
            string,
            string,
            number,
            number | undefined,
            string,
            BlockMatch | null,
            string,
            number,
            number,
        ]
    >([
        ["**a**`b`", "**a**`b`", 7, undefined, "*", null, "***a**`b`*", 0, 10],
        ["`a`*b*", "`a`*b*", 1, undefined, "**", null, "**`a`*b***", 0, 10],
        ["**Note**`x`", "**Note**`x`", 10, undefined, "**", null, "**Note`x`**", 0, 11],
        ["_a_`b`", "_a_`b`", 5, undefined, "_", null, "_a`b`_", 0, 6],
        ["(~~*a*~~)", "(~~*a*~~)", 0, undefined, "~~", null, "~~(*a*)~~", 0, 9],
        ["(`a`)", "(`a`)", 0, undefined, "`", null, "`(a)`", 0, 5],
        ["a*b*c", "a*b*c", 0, undefined, "*", null, "*ab*c", 0, 4],
        ["(a)", "(a)", 0, 1, "*", null, "*(a)*", 0, 5],
        ["a <b>c d", "a <b>c d", 3, undefined, "*", null, "a *<b>c* d", 2, 8],
        ["x a y", "x a y", 2, undefined, "*", null, "x *a* y", 2, 5],
        ["a **b** c", "a **b** c", 0, undefined, "**", null, "**a** **b** c", 0, 5],
        ["see [link](u)", "see [link](u)", 7, undefined, "**", null, "see [**link**](u)", 5, 13],
        ["*a *b* c*", "*a *b* c*", 0, undefined, "~~", null, "~~*a *b* c*~~", 0, 13],
        ["*a*_b_", "*a*_b_", 5, undefined, "*", { from: 3, to: 6, content: "b" }, "*a*b", 4, 4],
    ])(
        "must give a pair that parses (%s)",
        (_name, document, anchor, head, style, expectedCheck, expectedDoc, from, to) => {
            expect.assertions(4);

            const editor = getEditor(document, { anchor, head });
            expect(checkBlock(editor, style)).toEqual(expectedCheck);
            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDoc);
            expect(editor.state.selection.main.from).toBe(from);
            expect(editor.state.selection.main.to).toBe(to);
        },
    );
});

describe("styling per block", () => {
    it.each<
        [
            string,
            string,
            number,
            number | undefined,
            string,
            [number, number] | null,
            string,
            number,
            number,
        ]
    >([
        [
            "cursor at the end of a thematic break",
            "a\n\n---",
            6,
            undefined,
            "**",
            null,
            "a\n\n---",
            6,
            6,
        ],
        ["cursor after a bare list marker", "- a\n-", 5, undefined, "**", null, "- a\n-****", 7, 7],
        [
            "selection of padding in an empty table cell",
            "| a | b |\n| - | - |\n|  | x |",
            21,
            23,
            "**",
            null,
            "| a | b |\n| - | - |\n|****  | x |",
            23,
            23,
        ],
        [
            "cursor after a star thematic break",
            "a\n\n***\n\nb",
            6,
            undefined,
            "**",
            null,
            "a\n\n***\n\nb",
            6,
            6,
        ],
        ["code style after a bare list marker", "-", 1, undefined, "`", null, "-``", 2, 2],
        [
            "code style on an inner pipe",
            "| a |  | b |\n|---|---|---|",
            7,
            undefined,
            "`",
            null,
            "| a |  ``| b |\n|---|---|---|",
            8,
            8,
        ],
        [
            "cursor at the end of a quoted thematic break",
            "> ---",
            5,
            undefined,
            "**",
            null,
            "> ---",
            5,
            5,
        ],
        [
            "selection over bold paragraphs around a thematic break",
            "**a**\n\n* * *\n\n**b**",
            0,
            19,
            "**",
            [0, 5],
            "a\n\n* * *\n\nb",
            0,
            11,
        ],
        [
            "cursor after a bare quote marker",
            "> a\n>\n> b",
            5,
            undefined,
            "*",
            null,
            "> a\n>**\n> b",
            6,
            6,
        ],
        ["cursor touching a word before a space", "a b", 1, undefined, "*", null, "*a* b", 0, 3],
        ["cursor after a trailing space", "hello ", 6, undefined, "*", null, "hello **", 7, 7],
        [
            "cursor touching a cell's text",
            "| a | b |\n| - | - |\n| cell | x |",
            22,
            undefined,
            "**",
            null,
            "| a | b |\n| - | - |\n| **cell** | x |",
            22,
            30,
        ],
        ["selected word", "one two", 0, 3, "`", null, "`one` two", 0, 5],
        [
            "empty line above a fenced block",
            "\n\n~~~~\ncode\n~~~~",
            0,
            undefined,
            "~~",
            null,
            "~~~~\n\n~~~~\ncode\n~~~~",
            2,
            2,
        ],
        [
            "empty pair above a fenced block",
            "~~~~\n\n~~~~\ncode\n~~~~",
            2,
            undefined,
            "~~",
            [0, 4],
            "\n\n~~~~\ncode\n~~~~",
            0,
            0,
        ],
    ])(
        "must style each block on its own (%s)",
        (_name, document, anchor, head, style, expectedCheck, expectedDoc, from, to) => {
            expect.assertions(4);

            const editor = getEditor(document, { anchor, head });
            const result = checkBlock(editor, style);
            expect(result === null ? null : [result.from, result.to]).toEqual(expectedCheck);
            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDoc);
            expect(editor.state.selection.main.from).toBe(from);
            expect(editor.state.selection.main.to).toBe(to);
        },
    );
});

describe("overlapping ranges", () => {
    it.each<
        [
            string,
            string,
            [number, number][],
            number,
            string,
            [number, number] | null,
            string,
            number[][],
        ]
    >([
        [
            "a cursor and a selection inside an empty bold pair",
            "**",
            [
                [1, 2],
                [1, 1],
            ],
            0,
            "_",
            null,
            "_**_",
            [[0, 4]],
        ],
        [
            "cursors and a selection around an entity and a code span start",
            "`--&amp;",
            [
                [2, 2],
                [5, 5],
                [6, 8],
            ],
            0,
            "*",
            null,
            "`-**-*&amp;*",
            [
                [3, 3],
                [5, 12],
            ],
        ],
        [
            "cursors and a selection around an entity, bold",
            "`--&amp;",
            [
                [2, 2],
                [5, 5],
                [6, 8],
            ],
            0,
            "**",
            null,
            "`-****-**&amp;**",
            [
                [4, 4],
                [7, 16],
            ],
        ],
        [
            "cursors and a selection around an entity, underscore",
            "`--&amp;",
            [
                [2, 2],
                [5, 5],
                [6, 8],
            ],
            0,
            "_",
            null,
            "`-__-_&amp;_",
            [
                [3, 3],
                [5, 12],
            ],
        ],
        [
            "two cursors in one word, italic",
            "hello world",
            [
                [1, 1],
                [3, 3],
            ],
            0,
            "*",
            null,
            "*hello* world",
            [[0, 7]],
        ],
        [
            "two cursors in one word, bold",
            "hello world",
            [
                [1, 1],
                [3, 3],
            ],
            0,
            "**",
            null,
            "**hello** world",
            [[0, 9]],
        ],
        [
            "cursors in a link's text and its URL, bold",
            "[foo](u) x",
            [
                [2, 2],
                [6, 6],
            ],
            0,
            "**",
            null,
            "**[foo](u)** x",
            [[0, 12]],
        ],
        [
            "a selection and a cursor around a code span, italic",
            "a `b` c",
            [
                [0, 3],
                [4, 4],
            ],
            0,
            "*",
            null,
            "*a `b`* c",
            [[0, 7]],
        ],
        [
            "three selections in one word, bold",
            "banana split",
            [
                [1, 2],
                [3, 4],
                [5, 6],
            ],
            0,
            "**",
            null,
            "**banana** split",
            [[0, 10]],
        ],
        [
            "two cursors around punctuation, bold",
            "foo, bar",
            [
                [1, 1],
                [4, 4],
            ],
            0,
            "**",
            null,
            "**foo,** bar",
            [[0, 8]],
        ],
        [
            "a cursor reads italic, an overlapping selection does not",
            "x *a* y *b* z",
            [
                [2, 2],
                [3, 7],
            ],
            0,
            "*",
            [2, 5],
            "x *a y* *b* z",
            [[2, 7]],
        ],
        [
            "must not change: a cursor after a word",
            "a b",
            [[1, 1]],
            0,
            "*",
            null,
            "*a* b",
            [[0, 3]],
        ],
        [
            "must not change: a cursor after a trailing space",
            "hello ",
            [[6, 6]],
            0,
            "*",
            null,
            "hello **",
            [[7, 7]],
        ],
        [
            "must not change: a cursor touching a cell's text",
            "| a | b |\n| - | - |\n| cell | x |",
            [[22, 22]],
            0,
            "**",
            null,
            "| a | b |\n| - | - |\n| **cell** | x |",
            [[22, 30]],
        ],
        [
            "must not change: two cursors in two words",
            "a b",
            [
                [0, 0],
                [2, 2],
            ],
            0,
            "**",
            null,
            "**a** **b**",
            [
                [0, 5],
                [6, 11],
            ],
        ],
    ])(
        "must toggle overlapping ranges as one (%s)",
        (_name, document, ranges, main, style, expectedCheck, expectedDoc, expectedRanges) => {
            expect.assertions(3);

            const editor = getMultiEditor(document, ranges, main);
            const result = checkBlock(editor, style);
            expect(result === null ? null : [result.from, result.to]).toEqual(expectedCheck);
            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDoc);
            expect(editor.state.selection.ranges.map((r) => [r.from, r.to])).toEqual(
                expectedRanges,
            );
        },
    );
});

describe("marker forms and code spans", () => {
    it.each<
        [
            string,
            string,
            number,
            number | undefined,
            string,
            [number, number] | null,
            string,
            number,
            number,
        ]
    >([
        [
            "empty code pair between blocks",
            "a\n\n````\n\nb",
            5,
            undefined,
            "`",
            [3, 7],
            "a\n\n\n\nb",
            3,
            3,
        ],
        [
            "bold selection around a thematic break and underscore bold",
            "**a**\n\n___\n\n__b__",
            0,
            17,
            "**",
            [0, 5],
            "a\n\n___\n\nb",
            0,
            9,
        ],
        [
            "cursor in a bold opener with a closer after a paren",
            "x (**(a)**) y",
            4,
            undefined,
            "*",
            null,
            "x *(**(a)**)* y",
            2,
            13,
        ],
        ["empty underscore italic pair", "a ** b", 3, undefined, "_", [2, 4], "a  b", 2, 2],
        [
            "strikethrough off inside italic",
            "a *~~*word*~~* b",
            5,
            11,
            "~~",
            [3, 13],
            "a *word* b",
            3,
            7,
        ],
        ["empty underscore bold pair", "a ____ b", 4, undefined, "**", [2, 6], "a  b", 2, 2],
        [
            "empty underscore italic pair, star style",
            "a __ b",
            3,
            undefined,
            "*",
            [2, 4],
            "a  b",
            2,
            2,
        ],
        ["empty code pair of two backticks", "a ```` b", 4, undefined, "`", [2, 6], "a  b", 2, 2],
        [
            "cursor in a bold opener before a code span",
            "x **`code`** y",
            3,
            undefined,
            "~~",
            null,
            "x ~~**`code`**~~ y",
            2,
            16,
        ],
        [
            "cursor in an italic opener before a link",
            "**[link](u)** y",
            1,
            undefined,
            "*",
            null,
            "***[link](u)*** y",
            0,
            15,
        ],
        [
            "cursor in a strikethrough marker",
            "x ~~(a)~~ y",
            3,
            undefined,
            "**",
            null,
            "x **~~(a)~~** y",
            2,
            13,
        ],
        [
            "cursor in an italic opener at the start of parens",
            "(**(a)**)",
            2,
            undefined,
            "*",
            null,
            "*(**(a)**)*",
            0,
            11,
        ],
        [
            "stars inside a code span",
            "use `x ** 2` here",
            8,
            undefined,
            "*",
            null,
            "use *`x ** 2`* here",
            4,
            14,
        ],
        [
            "cursor between spaces in a code span",
            "x `a  b` y",
            5,
            undefined,
            "**",
            null,
            "x **`a  b`** y",
            2,
            12,
        ],
        ["cursor at the end of a word", "a b", 1, undefined, "*", null, "*a* b", 0, 3],
        ["cursor at the end of the document", "hello ", 6, undefined, "*", null, "hello **", 7, 7],
        [
            "cursor in a table cell",
            "| a | b |\n| - | - |\n| cell | x |",
            22,
            undefined,
            "**",
            null,
            "| a | b |\n| - | - |\n| **cell** | x |",
            22,
            30,
        ],
    ])(
        "must read and toggle marker forms and code spans (%s)",
        (_name, document, anchor, head, style, expectedCheck, expectedDoc, from, to) => {
            expect.assertions(4);

            const editor = getEditor(document, { anchor, head });
            const result = checkBlock(editor, style);
            expect(result === null ? null : [result.from, result.to]).toEqual(expectedCheck);
            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDoc);
            expect(editor.state.selection.main.from).toBe(from);
            expect(editor.state.selection.main.to).toBe(to);
        },
    );

    it.each<
        [string, string, [number, number][], string, [number, number] | null, string, number[][]]
    >([
        [
            "cursors in two words",
            "a b",
            [
                [0, 0],
                [2, 2],
            ],
            "**",
            null,
            "**a** **b**",
            [
                [0, 5],
                [6, 11],
            ],
        ],
    ])(
        "must toggle several ranges (%s)",
        (_name, document, ranges, style, expectedCheck, expectedDoc, expectedRanges) => {
            expect.assertions(3);

            const editor = getMultiEditor(document, ranges);
            const result = checkBlock(editor, style);
            expect(result === null ? null : [result.from, result.to]).toEqual(expectedCheck);
            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDoc);
            expect(editor.state.selection.ranges.map((r) => [r.from, r.to])).toEqual(
                expectedRanges,
            );
        },
    );
});

describe("words and inline atoms", () => {
    it.each<
        [
            string,
            string,
            number,
            number | undefined,
            string,
            [number, number] | null,
            string,
            number,
            number,
        ]
    >([
        [
            "end of a word with a backslash escape",
            "a snake\\_case",
            13,
            undefined,
            "**",
            null,
            "a **snake\\_case**",
            2,
            17,
        ],
        [
            "middle of a word with a backslash escape",
            "a snake\\_case b",
            11,
            undefined,
            "**",
            null,
            "a **snake\\_case** b",
            2,
            17,
        ],
        [
            "digits joined by a comma",
            "costs 3,50 eur",
            9,
            undefined,
            "**",
            null,
            "costs **3,50** eur",
            6,
            14,
        ],
        [
            "italic on a word with a backslash escape",
            "a snake\\_case b",
            13,
            undefined,
            "*",
            null,
            "a *snake\\_case* b",
            2,
            15,
        ],
        [
            "italic on a word with an escaped star",
            "x 2\\*3 y",
            6,
            undefined,
            "*",
            null,
            "x *2\\*3* y",
            2,
            8,
        ],
        [
            "bare URL",
            "go https://a.com now",
            4,
            undefined,
            "**",
            null,
            "go **https://a.com** now",
            3,
            20,
        ],
        [
            "bare email",
            "mail me@example.com now",
            12,
            undefined,
            "**",
            null,
            "mail **me@example.com** now",
            5,
            23,
        ],
        [
            "inline HTML comment",
            "a <!-- note --> b",
            8,
            undefined,
            "**",
            null,
            "a **<!-- note -->** b",
            2,
            19,
        ],
        ["emoji shortcode", "a :smile: e", 4, undefined, "**", null, "a **:smile:** e", 2, 13],
        [
            "URL in a link text",
            "[http://x.y](u)",
            11,
            undefined,
            "*",
            null,
            "[*http://x.y*](u)",
            1,
            13,
        ],
        [
            "word with combining marks in Devanagari",
            "हिन्दी",
            2,
            undefined,
            "**",
            null,
            "**हिन्दी**",
            0,
            10,
        ],
        [
            "selection ending before a combining mark",
            "Han̈sel und",
            0,
            3,
            "**",
            null,
            "**Han̈sel** und",
            0,
            11,
        ],
        [
            "astral characters after a bracket",
            "(\u{20000}\u{20001})",
            1,
            undefined,
            "**",
            null,
            "(**\u{20000}\u{20001}**)",
            1,
            9,
        ],
        [
            "trailing backslash stays outside the pair",
            "foo\\\nbar",
            4,
            undefined,
            "*",
            null,
            "*foo*\\\nbar",
            0,
            5,
        ],
    ])(
        "must wrap the whole word or atom (%s)",
        (_name, document, anchor, head, style, expectedCheck, expectedDoc, from, to) => {
            expect.assertions(4);

            const editor = getEditor(document, { anchor, head });
            const result = checkBlock(editor, style);
            expect(result === null ? null : [result.from, result.to]).toEqual(expectedCheck);
            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDoc);
            expect(editor.state.selection.main.from).toBe(from);
            expect(editor.state.selection.main.to).toBe(to);
        },
    );

    it.each<
        [string, string, [number, number][], string, [number, number] | null, string, number[][]]
    >([
        [
            "cursors in two words",
            "a b",
            [
                [0, 0],
                [2, 2],
            ],
            "**",
            null,
            "**a** **b**",
            [
                [0, 5],
                [6, 11],
            ],
        ],
    ])(
        "must keep wrapping several ranges (%s)",
        (_name, document, ranges, style, expectedCheck, expectedDoc, expectedRanges) => {
            expect.assertions(3);

            const editor = getMultiEditor(document, ranges);
            const result = checkBlock(editor, style);
            expect(result === null ? null : [result.from, result.to]).toEqual(expectedCheck);
            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDoc);
            expect(editor.state.selection.ranges.map((r) => [r.from, r.to])).toEqual(
                expectedRanges,
            );
        },
    );
});

describe("merging and escaping in new pairs", () => {
    it.each<[string, string, number, number | undefined, string, string, number, number]>([
        [
            "same-style span cut by the selection merges",
            "a **bold** and plain more",
            6,
            17,
            "**",
            "a **bold and plain** more",
            2,
            20,
        ],
        [
            "literal marker before the target is escaped",
            "2*3 = 6",
            3,
            undefined,
            "*",
            "2\\**3* = 6",
            3,
            6,
        ],
        [
            "literal marker right before the target is escaped",
            "2*3",
            2,
            undefined,
            "*",
            "2\\**3*",
            3,
            6,
        ],
        [
            "code outside a stray backtick takes a longer run",
            "Press ` to open the console, then type help",
            39,
            43,
            "`",
            "Press ` to open the console, then type ``help``",
            39,
            47,
        ],
        ["other marker form of the same style merges", "__a__ b", 0, 7, "**", "**a b**", 0, 7],
        [
            "span cut by the selection merges into one pair",
            "say **hello** there",
            4,
            16,
            "**",
            "say **hello there**",
            4,
            19,
        ],
        ["other marker form of italic merges", "x _a_ b y", 2, 7, "*", "x *a b* y", 2, 7],
        ["merging across a line break", "one\n**two** x", 0, 11, "**", "**one\ntwo** x", 0, 11],
        [
            "marker characters in a code span are never escaped",
            "*(`**b `",
            2,
            undefined,
            "*",
            "*\\*(`**b `*",
            0,
            11,
        ],
        [
            "two italic spans in the selection merge",
            "*alpha* *beta*",
            0,
            14,
            "*",
            "*alpha beta*",
            0,
            12,
        ],
        ["a plain word is wrapped as before", "a b", 1, undefined, "*", "*a* b", 0, 3],
        ["a cursor after text gives an empty pair", "hello ", 6, undefined, "*", "hello **", 7, 7],
        [
            "table cell is wrapped as before",
            "| a | b |\n| - | - |\n| cell | x |",
            22,
            undefined,
            "**",
            "| a | b |\n| - | - |\n| **cell** | x |",
            22,
            30,
        ],
    ])(
        "must merge and escape (%s)",
        (_name, document, anchor, head, style, expectedDoc, from, to) => {
            expect.assertions(4);

            const editor = getEditor(document, { anchor, head });
            expect(checkBlock(editor, style)).toBeNull();
            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDoc);
            expect(editor.state.selection.main.from).toBe(from);
            expect(editor.state.selection.main.to).toBe(to);
        },
    );

    it.each<[string, string, [number, number][], string, string, number[][]]>([
        [
            "literal marker run is escaped, not joined",
            "~~def() )- x",
            [
                [4, 4],
                [9, 10],
            ],
            "~~",
            "\\~\\~~~def~~() ~~)-~~ x",
            [
                [4, 11],
                [14, 20],
            ],
        ],
        [
            "cursors in two words",
            "a b",
            [
                [0, 0],
                [2, 2],
            ],
            "**",
            "**a** **b**",
            [
                [0, 5],
                [6, 11],
            ],
        ],
    ])(
        "must merge and escape several ranges (%s)",
        (_name, document, ranges, style, expectedDoc, expectedRanges) => {
            expect.assertions(3);

            const editor = getMultiEditor(document, ranges);
            expect(checkBlock(editor, style)).toBeNull();
            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDoc);
            expect(editor.state.selection.ranges.map((r) => [r.from, r.to])).toEqual(
                expectedRanges,
            );
        },
    );
});

describe("custom markers", () => {
    it.each<
        [
            string,
            string,
            number,
            number | undefined,
            string,
            [number, number] | null,
            string,
            number,
            number,
        ]
    >([
        [
            "marker text inside a code span is not paired",
            "a `x==y==z` b",
            5,
            undefined,
            "==",
            null,
            "a ==`x==y==z`== b",
            2,
            15,
        ],
        [
            "a heading underline of an empty pair is read as the pair",
            "Title\n====",
            8,
            undefined,
            "==",
            [6, 10],
            "Title\n",
            6,
            6,
        ],
        [
            "a single-tilde span next to text is merged into strikethrough",
            "x ~a~b y",
            6,
            undefined,
            "~~",
            null,
            "x ~~ab~~ y",
            2,
            8,
        ],
        [
            "a single tilde around a code span merges into strikethrough",
            "x ~`~a~` y",
            8,
            undefined,
            "~~",
            null,
            "x ~~`a~`~~ y",
            2,
            10,
        ],
        [
            "marker text in a code span is wrapped whole",
            "`==a==`",
            4,
            undefined,
            "==",
            null,
            "==`==a==`==",
            0,
            11,
        ],
        [
            "a selection ending inside a closing bracket widens to the bracket pair",
            "(a)",
            2,
            3,
            "==",
            null,
            "==(a)==",
            0,
            7,
        ],
        [
            "a second click on an empty pair removes it",
            "a ==== b",
            4,
            undefined,
            "==",
            [2, 6],
            "a  b",
            2,
            2,
        ],
        [
            "a pair across a line break is removed",
            "==foo\nbar==",
            8,
            undefined,
            "==",
            [0, 11],
            "foo\nbar",
            6,
            6,
        ],
        [
            "a single-tilde span is read as strikethrough and loses its tildes",
            "a ~b~ c",
            3,
            undefined,
            "~~",
            [2, 5],
            "a b c",
            2,
            2,
        ],
        [
            "a configured single tilde pairs by its text",
            "a ~foo bar~ c",
            6,
            undefined,
            "~",
            [2, 11],
            "a foo bar c",
            5,
            5,
        ],
        [
            "a caret after an italic span is merged into it",
            "a *x*^b^",
            6,
            undefined,
            "*",
            null,
            "a *x^b^*",
            2,
            8,
        ],
        [
            "an unpaired longer run of the marker character is literal",
            "a ==== b (==c==)",
            16,
            undefined,
            "==",
            null,
            "a ==== b ==(c)==",
            9,
            16,
        ],
    ])(
        "must pair custom markers by their text (%s)",
        (_name, document, anchor, head, style, expectedCheck, expectedDoc, from, to) => {
            expect.assertions(4);

            const editor = getEditor(document, { anchor, head });
            const check = checkBlock(editor, style);
            expect(check ? [check.from, check.to] : null).toEqual(expectedCheck);
            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDoc);
            expect(editor.state.selection.main.from).toBe(from);
            expect(editor.state.selection.main.to).toBe(to);
        },
    );

    it.each<[string, string, [number, number][], string, number[][]]>([
        [
            "a cursor and a selection around a tag join into one pair",
            "bc</b>bc-",
            [
                [5, 5],
                [8, 9],
            ],
            "==bc</b>bc-==",
            [[0, 13]],
        ],
    ])(
        "must pair custom markers by their text with several ranges (%s)",
        (_name, document, ranges, expectedDoc, expectedRanges) => {
            expect.assertions(3);

            const editor = getMultiEditor(document, ranges);
            expect(checkBlock(editor, "==")).toBeNull();
            toggleBlock(editor, "==");
            expect(editor.state.doc.toString()).toBe(expectedDoc);
            expect(editor.state.selection.ranges.map((r) => [r.from, r.to])).toEqual(
                expectedRanges,
            );
        },
    );
});

describe("ranges whose changes interact", () => {
    it.each<[string, string, [number, number][], string, string, number[][]]>([
        [
            "a code-span backtick and an entity beside two cursors",
            "`--&amp;",
            [
                [2, 2],
                [5, 5],
                [6, 8],
            ],
            "~~",
            "`-~~-&amp;~~",
            [[2, 12]],
        ],
        [
            "two cursors and a selected underscore next to a backtick",
            "a&amp;-_`_ ",
            [
                [1, 1],
                [2, 2],
                [9, 10],
            ],
            "_",
            "_a&amp;_-_`_ ",
            [
                [0, 8],
                [9, 12],
            ],
        ],
        [
            "a cursor in a tag and a selected dash join into one pair",
            "**</b>.-_ ",
            [
                [3, 3],
                [7, 8],
            ],
            "*",
            "***</b>.-*_ ",
            [[2, 10]],
        ],
        [
            "a cursor in a word and a selected dash join into one italic pair",
            "**def() )- _)",
            [
                [4, 4],
                [9, 10],
            ],
            "*",
            "***def() )-* _)",
            [[2, 12]],
        ],
        [
            "a cursor and a selected dash that keep their own pairs once the stray underscores are escaped",
            "__def() )-_)",
            [
                [4, 4],
                [9, 10],
            ],
            "__",
            "\\_\\___def__() __)-_)__",
            [
                [4, 11],
                [14, 22],
            ],
        ],
        [
            "the same after other text before the pair",
            "x __ab cd) )-_)",
            [
                [5, 5],
                [12, 13],
            ],
            "__",
            "x \\_\\___ab__ cd) __)-_)__",
            [
                [6, 12],
                [17, 25],
            ],
        ],
        [
            "ranges that do not interact keep their own pairs",
            "a b",
            [
                [0, 0],
                [2, 2],
            ],
            "**",
            "**a** **b**",
            [
                [0, 5],
                [6, 11],
            ],
        ],
    ])(
        "must plan each range as alone and join pairs that interfere (%s)",
        (_name, document, ranges, style, expectedDoc, expectedRanges) => {
            expect.assertions(3);

            const editor = getMultiEditor(document, ranges);
            expect(checkBlock(editor, style)).toBeNull();
            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDoc);
            expect(editor.state.selection.ranges.map((r) => [r.from, r.to])).toEqual(
                expectedRanges,
            );
        },
    );

    it.each<[string, string, number, string, string, number, number]>([
        ["a cursor after a word", "a b", 1, "*", "*a* b", 0, 3],
        ["a cursor at the end after a space", "hello ", 6, "*", "hello **", 7, 7],
        [
            "a cursor in a table cell",
            "| a | b |\n| - | - |\n| cell | x |",
            22,
            "**",
            "| a | b |\n| - | - |\n| **cell** | x |",
            22,
            30,
        ],
    ])(
        "must keep a single range's result (%s)",
        (_name, document, cursor, style, expectedDoc, from, to) => {
            expect.assertions(4);

            const editor = getEditor(document, { anchor: cursor });
            expect(checkBlock(editor, style)).toBeNull();
            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDoc);
            expect(editor.state.selection.main.from).toBe(from);
            expect(editor.state.selection.main.to).toBe(to);
        },
    );
});

describe("large documents", () => {
    const PARAGRAPHS = "paragraph number one is text\n\n".repeat(100000);
    const LIST_ITEMS = "* xxxxxxxxxxxxxxx\n".repeat(100000);

    it.each<
        [string, string, string, number, number, string, [number, number], string, [number, number]]
    >([
        [
            "bold read and removed in the last paragraph",
            PARAGRAPHS,
            "end **last** word",
            3000008,
            3000008,
            "**",
            [3000004, 3000012],
            "end last word",
            [3000006, 3000006],
        ],
        [
            "bold read and removed in a lazy line after 100000 list items",
            LIST_ITEMS,
            "end **last** word",
            1800008,
            1800008,
            "**",
            [1800004, 1800012],
            "end last word",
            [1800006, 1800006],
        ],
        [
            "italic read and removed across a line break",
            PARAGRAPHS,
            "x *a\nb* y",
            3000003,
            3000003,
            "*",
            [3000002, 3000007],
            "x a\nb y",
            [3000002, 3000002],
        ],
        [
            "a code span read and removed",
            PARAGRAPHS,
            "end `code` word",
            3000007,
            3000007,
            "`",
            [3000004, 3000010],
            "end code word",
            [3000006, 3000006],
        ],
        [
            "a selected strikethrough read and removed",
            PARAGRAPHS,
            "end ~~gone~~ word",
            3000004,
            3000012,
            "~~",
            [3000004, 3000012],
            "end gone word",
            [3000004, 3000008],
        ],
        [
            "italic read and removed",
            PARAGRAPHS,
            "end *it* word",
            3000006,
            3000006,
            "*",
            [3000004, 3000008],
            "end it word",
            [3000005, 3000005],
        ],
    ])(
        "must read and toggle a style the parser has not reached (%s)",
        (
            _name,
            head,
            tail,
            anchor,
            selectionHead,
            style,
            expectedCheck,
            expectedTail,
            expectedRange,
        ) => {
            expect.assertions(6);

            const editor = getEditor(head + tail, { anchor, head: selectionHead });
            const match = checkBlock(editor, style);
            expect(match?.from).toBe(expectedCheck[0]);
            expect(match?.to).toBe(expectedCheck[1]);
            toggleBlock(editor, style);
            const { doc, selection } = editor.state;
            expect(doc.sliceString(head.length)).toBe(expectedTail);
            expect(doc.length).toBe(head.length + expectedTail.length);
            expect(selection.main.from).toBe(expectedRange[0]);
            expect(selection.main.to).toBe(expectedRange[1]);
        },
    );

    it.each<[string, string, [number, number][], string, string, [number, number][]]>([
        ["a cursor after a word", "a b", [[1, 1]], "*", "*a* b", [[0, 3]]],
        ["a cursor at the end after a space", "hello ", [[6, 6]], "*", "hello **", [[7, 7]]],
        [
            "a cursor in a table cell",
            "| a | b |\n| - | - |\n| cell | x |",
            [[22, 22]],
            "**",
            "| a | b |\n| - | - |\n| **cell** | x |",
            [[22, 30]],
        ],
        [
            "two cursors",
            "a b",
            [
                [0, 0],
                [2, 2],
            ],
            "**",
            "**a** **b**",
            [
                [0, 5],
                [6, 11],
            ],
        ],
    ])(
        "must keep the result in a small document (%s)",
        (_name, document, ranges, style, expectedDoc, expectedRanges) => {
            expect.assertions(3);

            const editor = getMultiEditor(document, ranges);
            expect(checkBlock(editor, style)).toBeNull();
            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDoc);
            expect(editor.state.selection.ranges.map((r) => [r.from, r.to])).toEqual(
                expectedRanges,
            );
        },
    );
});

describe("toggling off keeps the cursor", () => {
    it.each<
        [string, string, number, number, string, [number, number] | null, string, number, number]
    >([
        [
            "cursor between the markers of a pair inside bold",
            "**x *a ** b* y**",
            8,
            8,
            "**",
            [0, 16],
            "x *a ** b* y",
            6,
            6,
        ],
        [
            "cursor in a double-backtick code span",
            "x ``a`b`` y",
            5,
            5,
            "`",
            [2, 9],
            "x a`b y",
            3,
            3,
        ],
        [
            "strikethrough between italic markers",
            "a *~~*word*~~* b",
            8,
            8,
            "~~",
            [3, 13],
            "a *word* b",
            5,
            5,
        ],
        [
            "selection around a bold word and a space",
            "x **b** y",
            2,
            8,
            "**",
            [2, 7],
            "x b y",
            2,
            4,
        ],
        [
            "cursor at the end of a bold word",
            "say **hello** there",
            11,
            11,
            "**",
            [4, 13],
            "say hello there",
            9,
            9,
        ],
        [
            "underscore bold read as bold",
            "say __bold__ now",
            7,
            7,
            "**",
            [4, 12],
            "say bold now",
            5,
            5,
        ],
        [
            "custom style after an empty pair",
            "a ==== b (==c==)",
            12,
            12,
            "==",
            [10, 15],
            "a ==== b (c)",
            10,
            10,
        ],
        [
            "strikethrough in a table cell, cursor after the next pipe",
            "| a ~~b~~ | b |\n|-|-|",
            11,
            11,
            "~~",
            [4, 9],
            "| a b | b |\n|-|-|",
            7,
            7,
        ],
        ["italic removed from bold italic", "***a***", 4, 4, "_", [0, 7], "**a**", 3, 3],
    ])(
        "must leave the range where it was in the text (%s)",
        (
            _name,
            document,
            anchor,
            head,
            style,
            expectedCheck,
            expectedDoc,
            expectedFrom,
            expectedTo,
        ) => {
            expect.assertions(4);

            const editor = getEditor(document, { anchor, head });
            const match = checkBlock(editor, style);
            expect(match ? [match.from, match.to] : null).toEqual(expectedCheck);
            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDoc);
            expect(editor.state.selection.main.from).toBe(expectedFrom);
            expect(editor.state.selection.main.to).toBe(expectedTo);
        },
    );

    it("must leave every cursor where it was when two bold words come off", () => {
        expect.assertions(3);

        const editor = getMultiEditor(
            "**ab** and **cd**",
            [
                [3, 3],
                [14, 14],
            ],
            0,
        );
        const match = checkBlock(editor, "**");
        expect(match ? [match.from, match.to] : null).toEqual([0, 6]);
        toggleBlock(editor, "**");
        expect(editor.state.doc.toString()).toBe("ab and cd");
        expect(editor.state.selection.ranges.map((r) => [r.from, r.to])).toEqual([
            [1, 1],
            [8, 8],
        ]);
    });

    it.each<[string, string, number, number, string, string, number, number]>([
        ["a cursor after a word", "a b", 1, 1, "*", "*a* b", 0, 3],
        ["a selection of a word", "foo bar", 4, 7, "~~", "foo ~~bar~~", 4, 11],
        ["a cursor inside a code fence", "```\ncode\n```", 5, 5, "**", "```\ncode\n```", 5, 5],
    ])(
        "must not change what toggling on or a no-op does (%s)",
        (_name, document, anchor, head, style, expectedDoc, expectedFrom, expectedTo) => {
            expect.assertions(4);

            const editor = getEditor(document, { anchor, head });
            expect(checkBlock(editor, style)).toBeNull();
            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDoc);
            expect(editor.state.selection.main.from).toBe(expectedFrom);
            expect(editor.state.selection.main.to).toBe(expectedTo);
        },
    );
});

describe("undo steps", () => {
    type Step = {
        action: string;
        doc: string;
        from: number;
        to: number;
        depth?: number;
    };

    const getHistoryEditor = (document: string, anchor: number, head = anchor) =>
        new EditorView({
            state: EditorState.create({
                doc: document,
                selection: { anchor, head },
                extensions: [markdown({ base: markdownLanguage }), history()],
            }),
        });

    const run = (editor: EditorView, action: string) => {
        if (action === "undo") {
            undo(editor);
        } else if (action.startsWith("toggle ")) {
            toggleBlock(editor, action.slice("toggle ".length));
        } else {
            for (const ch of action.slice("type ".length)) {
                const { head } = editor.state.selection.main;
                editor.dispatch({
                    changes: { from: head, insert: ch },
                    selection: { anchor: head + 1 },
                    userEvent: "input.type",
                });
            }
        }
    };

    it.each<[string, string, number, number, Step[]]>([
        [
            "typing, then bold",
            "",
            0,
            0,
            [
                { action: "type hello", doc: "hello", from: 5, to: 5, depth: 1 },
                { action: "toggle **", doc: "**hello**", from: 0, to: 9, depth: 2 },
                { action: "undo", doc: "hello", from: 5, to: 5 },
                { action: "undo", doc: "", from: 0, to: 0, depth: 0 },
            ],
        ],
        [
            "bold, then italic",
            "make this stand out",
            5,
            9,
            [
                { action: "toggle **", doc: "make **this** stand out", from: 5, to: 13 },
                {
                    action: "toggle *",
                    doc: "make ***this*** stand out",
                    from: 5,
                    to: 15,
                    depth: 2,
                },
                { action: "undo", doc: "make **this** stand out", from: 5, to: 13 },
                { action: "undo", doc: "make this stand out", from: 5, to: 9, depth: 0 },
            ],
        ],
        [
            "bold, then typing",
            "a\n\nb",
            2,
            2,
            [
                { action: "toggle **", doc: "a\n****\nb", from: 4, to: 4 },
                { action: "type hi", doc: "a\n**hi**\nb", from: 6, to: 6, depth: 2 },
                { action: "undo", doc: "a\n****\nb", from: 4, to: 4 },
                { action: "undo", doc: "a\n\nb", from: 2, to: 2, depth: 0 },
            ],
        ],
        [
            "typing a word, then italic at its end",
            "hello",
            5,
            5,
            [
                { action: "type  x", doc: "hello x", from: 7, to: 7, depth: 1 },
                { action: "toggle *", doc: "hello *x*", from: 6, to: 9, depth: 2 },
                { action: "undo", doc: "hello x", from: 7, to: 7 },
                { action: "undo", doc: "hello", from: 5, to: 5 },
            ],
        ],
        [
            "a toggle on its own",
            "make this stand out",
            5,
            9,
            [
                {
                    action: "toggle **",
                    doc: "make **this** stand out",
                    from: 5,
                    to: 13,
                    depth: 1,
                },
                { action: "undo", doc: "make this stand out", from: 5, to: 9, depth: 0 },
            ],
        ],
        [
            "typing joining typing",
            "",
            0,
            0,
            [
                { action: "type ab", doc: "ab", from: 2, to: 2, depth: 1 },
                { action: "undo", doc: "", from: 0, to: 0 },
            ],
        ],
    ])("must make each toggle its own undo step (%s)", (_name, document, anchor, head, steps) => {
        expect.assertions(steps.length * 3 + steps.filter((s) => s.depth !== undefined).length);

        const editor = getHistoryEditor(document, anchor, head);
        for (const step of steps) {
            run(editor, step.action);
            expect(editor.state.doc.toString()).toBe(step.doc);
            expect(editor.state.selection.main.from).toBe(step.from);
            expect(editor.state.selection.main.to).toBe(step.to);
            if (step.depth !== undefined) {
                expect(undoDepth(editor.state)).toBe(step.depth);
            }
        }
    });

    it("must give the toggled document back on redo", () => {
        expect.assertions(1);

        const editor = getHistoryEditor("make this stand out", 5, 9);
        toggleBlock(editor, "**");
        undo(editor);
        redo(editor);
        expect(editor.state.doc.toString()).toBe("make **this** stand out");
    });

    it("must toggle the same without the history extension", () => {
        expect.assertions(3);

        const editor = getEditor("one two three", { anchor: 4, head: 7 });
        toggleBlock(editor, "**");
        expect(editor.state.doc.toString()).toBe("one **two** three");
        expect(editor.state.selection.main.from).toBe(4);
        expect(editor.state.selection.main.to).toBe(11);
    });
});

describe("selection direction", () => {
    it.each<
        [
            string,
            string,
            [number, number][],
            string,
            BlockMatch | null,
            string,
            [number, number][],
            boolean,
        ]
    >([
        [
            "a backward word selection with bold",
            "one two three",
            [[7, 4]],
            "**",
            null,
            "one **two** three",
            [[11, 4]],
            true,
        ],
        [
            "a backward word selection with code",
            "one two three",
            [[7, 4]],
            "`",
            null,
            "one `two` three",
            [[9, 4]],
            true,
        ],
        [
            "two backward ranges with italic",
            "one two three",
            [
                [3, 0],
                [13, 8],
            ],
            "*",
            null,
            "*one* two *three*",
            [
                [5, 0],
                [17, 10],
            ],
            true,
        ],
        [
            "a backward range inside a word that widens to the word",
            "one two three",
            [[6, 5]],
            "**",
            null,
            "one **two** three",
            [[11, 4]],
            true,
        ],
        [
            "a backward range over two blocks",
            "one\n\ntwo",
            [[8, 1]],
            "*",
            null,
            "*one*\n\n*two*",
            [[12, 0]],
            true,
        ],
        [
            "a forward word selection with bold",
            "one two three",
            [[4, 7]],
            "**",
            null,
            "one **two** three",
            [[4, 11]],
            true,
        ],
        [
            "a cursor in a word with bold",
            "one two three",
            [[5, 5]],
            "**",
            null,
            "one **two** three",
            [[4, 11]],
            true,
        ],
        [
            "removing bold from a backward selection",
            "one **two** three",
            [[11, 4]],
            "**",
            { from: 4, to: 11, content: "two" },
            "one two three",
            [[7, 4]],
            false,
        ],
        [
            "removing bold from a forward selection",
            "one **two** three",
            [[4, 11]],
            "**",
            { from: 4, to: 11, content: "two" },
            "one two three",
            [[4, 7]],
            false,
        ],
    ])(
        "must keep the direction of the ranges for %s",
        (_name, document, ranges, style, before, expected, expectedRanges, active) => {
            expect.assertions(expectedRanges.length * 2 + 5);

            const editor =
                ranges.length === 1
                    ? getEditor(document, { anchor: ranges[0]?.[0] ?? 0, head: ranges[0]?.[1] })
                    : getMultiEditor(document, ranges);
            expect(checkBlock(editor, style)).toEqual(before);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expected);
            expect(editor.state.selection.ranges).toHaveLength(expectedRanges.length);
            for (const [index, [anchor, head]] of expectedRanges.entries()) {
                const range = editor.state.selection.ranges[index];
                expect(range?.anchor).toBe(anchor);
                expect(range?.head).toBe(head);
            }
            if (active) {
                expect(checkBlock(editor, style)).not.toBeNull();
            } else {
                expect(checkBlock(editor, style)).toBeNull();
            }

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(active ? document : "one **two** three");
        },
    );
});

describe("bounded parses for the pressed state", () => {
    const pre = "some text **bold** more text\n\n".repeat(100000);
    const words = (count: number) =>
        Array.from({ length: count }, (_, index) =>
            index % 7 === 0 ? `**w${index}**` : `w${index}`,
        ).join(" ");

    it.each<[string, string, number, number, number]>([
        [
            "paragraphs",
            "some text **bold** more text\n\n".repeat(100000) + "end **last** word",
            3000010,
            3000004,
            3000012,
        ],
        [
            "list items",
            "- item **bold** x\n".repeat(166667) + "end **last** word",
            3000016,
            3000010,
            3000018,
        ],
        [
            "quotes",
            "> quote *it* here\n>\n".repeat(150000) + "end **last** word",
            3000010,
            3000004,
            3000012,
        ],
    ])(
        "must read the pressed state quickly in a large document with a partial tree: %s",
        (_name, document, cursor, from, to) => {
            expect.assertions(3);

            const editor = getEditor(document, { anchor: cursor });
            const start = performance.now();
            const result = checkBlock(editor, "**");
            const elapsed = performance.now() - start;
            expect(result?.from).toBe(from);
            expect(result?.to).toBe(to);
            expect(elapsed).toBeLessThan(200);
        },
    );

    it.each<[string, number, number]>([
        ["a paragraph of 60000 words", 60000, 100],
        ["a paragraph of 20000 words", 20000, 40],
    ])(
        "must read the four toolbar styles quickly with the cursor in a marker of %s",
        (_name, count, limit) => {
            expect.assertions(4);

            const editor = getEditor(words(count), { anchor: 26 });
            const read = () => {
                const start = performance.now();
                const results = ["**", "*", "~~", "`"].map((style) => checkBlock(editor, style));
                return { results, elapsed: performance.now() - start };
            };

            for (let update = 0; update < 2; update++) {
                const { results, elapsed } = read();
                expect(results.map((result) => result && [result.from, result.to])).toEqual([
                    [25, 31],
                    null,
                    null,
                    null,
                ]);
                expect(elapsed).toBeLessThan(limit);
                editor.dispatch({ changes: { from: editor.state.doc.length, insert: "x" } });
            }
        },
    );

    it.each<[string, string, number, { from: number; to: number } | null, string, number]>([
        [
            "a fence with the cursor inside it",
            pre + "```\ncode\n\nlet **x** = 1;\n```\n\ntext",
            3000017,
            null,
            "```\ncode\n\nlet **x** = 1;\n```\n\ntext",
            3000017,
        ],
        [
            "a bold span across a quote",
            pre + "text\n\n> q **a\n> b** r",
            3000013,
            { from: 3000010, to: 3000019 },
            "text\n\n> q a\n> b r",
            3000011,
        ],
        [
            "a bold span across a paragraph line",
            pre + "para **one\ntwo** end",
            3000012,
            { from: 3000005, to: 3000016 },
            "para one\ntwo end",
            3000010,
        ],
        [
            "indented code",
            pre + "    code **x**\n\n    more",
            3000012,
            null,
            "    code **x**\n\n    more",
            3000012,
        ],
    ])(
        "must keep the readings past a partial tree for %s",
        (_name, document, cursor, expectedMatch, expectedTail, expectedCursor) => {
            expect.assertions(4);

            const editor = getEditor(document, { anchor: cursor });
            const result = checkBlock(editor, "**");
            expect(result && { from: result.from, to: result.to }).toEqual(expectedMatch);

            toggleBlock(editor, "**");
            expect(editor.state.doc.sliceString(pre.length)).toBe(expectedTail);
            expect(editor.state.selection.main.anchor).toBe(expectedCursor);
            expect(editor.state.selection.main.head).toBe(expectedCursor);
        },
    );
});

describe("empty pairs after bare block markers", () => {
    it.each<[string, string, number, string, string, number]>([
        ["a bare heading marker", "#", 1, "**", "#****", 3],
        ["a bare level two heading marker", "##", 2, "**", "##****", 4],
        ["a heading marker in a quote", "> #", 3, "~~", "> #~~~~", 5],
        ["a heading marker in a list item", "- #", 3, "**", "- #****", 5],
        ["a bare star bullet with strikethrough", "* a\n*", 5, "~~", "* a\n*~~~~", 7],
        ["a bare star bullet with underscore", "* a\n*", 5, "_", "* a\n*__", 6],
        ["a bare star bullet with code", "* a\n*", 5, "`", "* a\n*``", 6],
        ["a lone backslash token", "a \\ c", 2, "**", "a ****\\ c", 4],
        ["a lone backslash line", "a\n\\\nb", 2, "**", "a\n****\\\nb", 4],
        ["a bare ordered marker", "1.", 2, "**", "1.****", 4],
        ["a bare dash bullet on a second line", "- a\n-", 5, "**", "- a\n-****", 7],
        ["tildes inside a run of stars", "x ******** y", 6, "~~", "x ****~~~~**** y", 8],
    ])(
        "must read the empty pair as active and restore it with %s",
        (_name, document, cursor, style, expectedDocument, expectedCursor) => {
            expect.assertions(7);

            const editor = getEditor(document, { anchor: cursor });
            expect(checkBlock(editor, style)).toBeNull();

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDocument);
            expect(editor.state.selection.main.anchor).toBe(expectedCursor);
            expect(editor.state.selection.main.head).toBe(expectedCursor);
            expect(checkBlock(editor, style)).not.toBeNull();

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(document);
            expect(editor.state.selection.main.anchor).toBe(cursor);
        },
    );

    it.each<[string, string, number, string, { from: number; to: number }, string, number]>([
        ["a pair after a bare heading marker", "#****", 3, "**", { from: 1, to: 5 }, "#", 1],
        ["a pair before a lone backslash", "a ****\\ c", 4, "**", { from: 2, to: 6 }, "a \\ c", 2],
    ])(
        "must read %s as active and remove it",
        (_name, document, cursor, style, expectedMatch, expectedDocument, expectedCursor) => {
            expect.assertions(5);

            const editor = getEditor(document, { anchor: cursor });
            const result = checkBlock(editor, style);
            expect(result && { from: result.from, to: result.to }).toEqual(expectedMatch);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDocument);
            expect(editor.state.selection.main.anchor).toBe(expectedCursor);
            expect(editor.state.selection.main.head).toBe(expectedCursor);
            expect(checkBlock(editor, style)).toBeNull();
        },
    );

    it.each<[string, string, number, string]>([
        ["bold after a bare star bullet", "* a\n*", 5, "**"],
        ["bold on a lone star", "*", 1, "**"],
        ["italic in a run of stars", "x ******** y", 6, "*"],
        ["bold in a run of stars", "x ******** y", 6, "**"],
        ["strikethrough in a run of tildes", "~~~~~~", 3, "~~"],
        ["italic on a thematic break between paragraphs", "**a**\n\n***\n\n_b_", 9, "*"],
    ])("must insert nothing and keep the cursor for %s", (_name, document, cursor, style) => {
        expect.assertions(4);

        const editor = getEditor(document, { anchor: cursor });
        expect(checkBlock(editor, style)).toBeNull();

        toggleBlock(editor, style);
        expect(editor.state.doc.toString()).toBe(document);
        expect(editor.state.selection.main.anchor).toBe(cursor);
        expect(editor.state.selection.main.head).toBe(cursor);
    });
});

describe("markers of nested blocks", () => {
    const quotedTable = "> | a | b |\n> |---|---|\n> | c | d |";
    const quotedTableCellC = "> | a | b |\n> |---|---|\n> | **c** | d |";
    const listQuoteTable = "- > | a | b |\n  > |---|---|\n  > | c | d |";
    const nestedQuoteTable = "> > | a | b |\n> > |---|---|\n> > | c | d |";

    it.each<[string, string, number, string, string, number, number]>([
        [
            "a quoted table, cursor at the row start",
            quotedTable,
            24,
            "**",
            quotedTableCellC,
            28,
            33,
        ],
        [
            "a quoted table, cursor after the first pipe",
            quotedTable,
            26,
            "**",
            quotedTableCellC,
            28,
            33,
        ],
        [
            "a quoted table, cursor at the start of the first line",
            quotedTable,
            0,
            "**",
            "> | **a** | b |\n> |---|---|\n> | c | d |",
            4,
            9,
        ],
        [
            "a table in a quote in a list item, cursor at the quote marker",
            listQuoteTable,
            2,
            "**",
            "- > | **a** | b |\n  > |---|---|\n  > | c | d |",
            6,
            11,
        ],
        [
            "a table in a quote in a list item, cursor after the quote marker",
            listQuoteTable,
            4,
            "**",
            "- > | **a** | b |\n  > |---|---|\n  > | c | d |",
            6,
            11,
        ],
        [
            "a table on the first line of a list item, cursor at the line start",
            "- | a | b |\n  |---|---|\n  | c | d |",
            0,
            "**",
            "- | **a** | b |\n  |---|---|\n  | c | d |",
            4,
            9,
        ],
        [
            "a table in nested quotes, cursor at the row start",
            nestedQuoteTable,
            28,
            "**",
            "> > | a | b |\n> > |---|---|\n> > | **c** | d |",
            34,
            39,
        ],
        ["a list item whose text starts below, bold", "-\n  a", 1, "**", "-\n  **a**", 4, 9],
        [
            "a list item whose text starts below, italic at the line start",
            "-\n  a",
            0,
            "*",
            "-\n  *a*",
            4,
            7,
        ],
        [
            "an ordered list item whose text starts below",
            "1.\n   a",
            2,
            "**",
            "1.\n   **a**",
            6,
            11,
        ],
        [
            "a nested list item whose text starts below",
            "- -\n    a",
            1,
            "**",
            "- -\n    **a**",
            8,
            13,
        ],
        [
            "a quoted list item whose text starts below",
            "> -\n>   a",
            3,
            "**",
            "> -\n>   **a**",
            8,
            13,
        ],
    ])(
        "must act in the content for %s and restore it on a second toggle",
        (_name, document, cursor, style, expectedDocument, expectedAnchor, expectedHead) => {
            expect.assertions(8);

            const editor = getEditor(document, { anchor: cursor });
            expect(checkBlock(editor, style)).toBeNull();

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDocument);
            expect(editor.state.selection.main.anchor).toBe(expectedAnchor);
            expect(editor.state.selection.main.head).toBe(expectedHead);
            expect(checkBlock(editor, style)).not.toBeNull();

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(document);
            expect(editor.state.selection.main.anchor).toBeGreaterThanOrEqual(0);
            expect(editor.state.selection.main.head).toBeLessThanOrEqual(document.length);
        },
    );

    it.each<[string, string, number, string, string, number, number]>([
        [
            "an empty list item followed by text below a blank line",
            "-\n\n  a",
            1,
            "**",
            "-****\n\n  a",
            3,
            3,
        ],
        ["a bare list marker on the last line", "- a\n-", 5, "**", "- a\n-****", 7, 7],
        [
            "a plain table row",
            "| a | b |\n|---|---|\n| c | d |",
            20,
            "**",
            "| a | b |\n|---|---|\n| **c** | d |",
            22,
            27,
        ],
        ["a quoted table row after its marker", quotedTable, 28, "**", quotedTableCellC, 28, 33],
    ])(
        "must keep the result for %s",
        (_name, document, cursor, style, expectedDocument, expectedAnchor, expectedHead) => {
            expect.assertions(6);

            const editor = getEditor(document, { anchor: cursor });
            expect(checkBlock(editor, style)).toBeNull();

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDocument);
            expect(editor.state.selection.main.anchor).toBe(expectedAnchor);
            expect(editor.state.selection.main.head).toBe(expectedHead);
            expect(checkBlock(editor, style)).not.toBeNull();

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(document);
        },
    );
});

describe("unmatched brackets", () => {
    it.each<[string, string, number, string, string, number, number]>([
        ["a task box without a trailing space (bold)", "- [ ]", 5, "**", "- **[ ]**", 2, 9],
        ["a task box without a trailing space (italic)", "- [ ]", 5, "*", "- *[ ]*", 2, 7],
        [
            "a task box without a trailing space (strikethrough)",
            "- [ ]",
            5,
            "~~",
            "- ~~[ ]~~",
            2,
            9,
        ],
        ["a checked task box", "- [x]", 5, "**", "- **[x]**", 2, 9],
        ["a task box without a trailing space (code)", "- [ ]", 5, "`", "- [ `]`", 4, 7],
        ["a task box followed by text", "- [ ] task", 8, "**", "- [ ] **task**", 6, 14],
        ["a link", "see [a](b) now", 7, "**", "see **[a](b)** now", 4, 14],
    ])(
        "must wrap %s so that it reads and restores",
        (_name, document, cursor, style, expectedDocument, expectedAnchor, expectedHead) => {
            expect.assertions(6);

            const editor = getEditor(document, { anchor: cursor });
            expect(checkBlock(editor, style)).toBeNull();

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDocument);
            expect(editor.state.selection.main.anchor).toBe(expectedAnchor);
            expect(editor.state.selection.main.head).toBe(expectedHead);
            expect(checkBlock(editor, style)).not.toBeNull();

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(document);
        },
    );

    it.each<[string, string, [number, number][], string, string, [number, number][]]>([
        [
            "ranges among stray stars (strikethrough)",
            "a*b c*d e*",
            [
                [5, 5],
                [9, 10],
            ],
            "~~",
            "~~a*b c*d e*~~",
            [[0, 14]],
        ],
        [
            "ranges among stray stars (underscores)",
            "2*3 x*y *",
            [
                [5, 5],
                [8, 9],
            ],
            "__",
            "__2*3 x*y *__",
            [[0, 13]],
        ],
    ])(
        "must wrap the whole run for %s so that it reads and restores",
        (_name, document, ranges, style, expectedDocument, expectedRanges) => {
            expect.assertions(5);

            const editor = getMultiEditor(document, ranges);
            expect(checkBlock(editor, style)).toBeNull();

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDocument);
            expect(editor.state.selection.ranges.map((r) => [r.from, r.to])).toEqual(
                expectedRanges,
            );
            expect(checkBlock(editor, style)).not.toBeNull();

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(document);
        },
    );
});

describe("joined targets of several ranges", () => {
    type Span = [number, number];

    it.each<[string, string, Span[], string, Span | null, string, Span[], string]>([
        [
            "cursors and a selection among stray stars (emphasis)",
            "b  *-)é",
            [
                [2, 2],
                [3, 4],
                [5, 6],
            ],
            "_",
            null,
            "b  _*-)é_",
            [[3, 9]],
            "b  *-)é",
        ],
        [
            "cursors and a selection among stray stars (strong)",
            "😀  c;c&",
            [
                [3, 3],
                [5, 5],
                [7, 8],
            ],
            "*",
            null,
            "😀  *c;c&*",
            [[4, 10]],
            "😀  c;c&",
        ],
        [
            "five ranges among stray stars (strikethrough)",
            "2*b*u a~~*a** x*~x",
            [
                [2, 2],
                [4, 4],
                [8, 9],
                [11, 11],
                [16, 17],
            ],
            "~~",
            null,
            "~~2*b*u a\\~\\~*a** x*\\~x~~",
            [[0, 25]],
            "2*b*u a\\~\\~*a** x*\\~x",
        ],
        [
            "a code span that stays so that its backtick cannot close the new code",
            "``>`-``é`",
            [
                [4, 4],
                [8, 9],
            ],
            "`",
            [0, 7],
            "``>`-``é`` ` ``",
            [
                [0, 7],
                [8, 15],
            ],
            "\\>`-é`",
        ],
        [
            "a removal that would break the pair of another range",
            "~*~~\n\\e*",
            [
                [2, 3],
                [5, 5],
                [6, 7],
            ],
            "~~",
            [0, 3],
            "~*~~\n~~\\e*~~",
            [
                [0, 3],
                [5, 12],
            ],
            "*~\n\\e*",
        ],
        [
            "nine ranges over three lines (strikethrough)",
            "a;é~x\n😀 😀\nc)m 😀 ~~~==",
            [
                [1, 1],
                [2, 3],
                [4, 5],
                [6, 6],
                [9, 9],
                [12, 12],
                [14, 15],
                [18, 18],
                [23, 24],
            ],
            "~~",
            null,
            "~~a~~;~~é~~\\~~~x~~\n~~😀~~ ~~😀~~\n~~c~~)~~m~~ ~~😀~~ ~~\\~\\~\\~==~~",
            [
                [0, 5],
                [6, 11],
                [13, 18],
                [19, 25],
                [26, 32],
                [33, 38],
                [39, 44],
                [45, 51],
                [52, 64],
            ],
            "a;é\\~x\n😀 😀\nc)m 😀 \\~\\~\\~==",
        ],
        [
            "three ranges around a stray closer (emphasis)",
            "😀~~c ~~*~~ 2😀é<b>",
            [
                [8, 9],
                [12, 13],
                [18, 18],
            ],
            "*",
            null,
            "*😀~~c ~~\\*~~ 2😀é<b>*",
            [[0, 22]],
            "😀~~c ~~\\*~~ 2😀é<b>",
        ],
    ])(
        "must join the targets for %s so that every range reads and it restores",
        (
            _name,
            document,
            ranges,
            style,
            expectedCheck,
            expectedDocument,
            expectedRanges,
            expectedAgain,
        ) => {
            expect.assertions(5 + expectedRanges.length);

            const editor = getMultiEditor(document, ranges);
            const before = checkBlock(editor, style);
            expect(before === null ? null : [before.from, before.to]).toEqual(expectedCheck);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDocument);
            expect(editor.state.selection.ranges.map((r) => [r.from, r.to])).toEqual(
                expectedRanges,
            );
            for (const [from, to] of expectedRanges) {
                const single = getEditor(expectedDocument, { anchor: from, head: to });
                expect(checkBlock(single, style)).not.toBeNull();
            }
            expect(checkBlock(editor, style)).not.toBeNull();

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedAgain);
        },
    );

    it.each<[string, string, Span, string, string, Span, string]>([
        [
            "a selection spanning stray stars (strikethrough)",
            "2*b*u a~~*a** x*~x",
            [2, 17],
            "~~",
            "~~2*b*u a\\~\\~*a** x*\\~x~~",
            [0, 25],
            "2*b*u a\\~\\~*a** x*\\~x",
        ],
        [
            "a selection over a stray closer when no wrap renders (emphasis)",
            "😀~~c ~~*~~ 2😀é<b>",
            [8, 19],
            "*",
            "*😀~~c ~~\\*~~ 2😀é<b>*",
            [0, 22],
            "😀~~c ~~\\*~~ 2😀é<b>",
        ],
    ])(
        "must wrap %s so that it reads and restores",
        (
            _name,
            document,
            [anchor, head],
            style,
            expectedDocument,
            expectedRange,
            expectedAgain,
        ) => {
            expect.assertions(5);

            const editor = getEditor(document, { anchor, head });
            expect(checkBlock(editor, style)).toBeNull();

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDocument);
            const { from, to } = editor.state.selection.main;
            expect([from, to]).toEqual(expectedRange);
            expect(checkBlock(editor, style)).not.toBeNull();

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedAgain);
        },
    );

    it.each<[string, string, Span[], string, Span | null, string, Span[], string]>([
        [
            "two cursors in separate words",
            "one two three",
            [
                [1, 1],
                [9, 9],
            ],
            "**",
            null,
            "**one** two **three**",
            [
                [0, 7],
                [12, 21],
            ],
            "one two three",
        ],
    ])(
        "must keep the separate pairs for %s",
        (
            _name,
            document,
            ranges,
            style,
            expectedCheck,
            expectedDocument,
            expectedRanges,
            expectedAgain,
        ) => {
            expect.assertions(5);

            const editor = getMultiEditor(document, ranges);
            const before = checkBlock(editor, style);
            expect(before === null ? null : [before.from, before.to]).toEqual(expectedCheck);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDocument);
            expect(editor.state.selection.ranges.map((r) => [r.from, r.to])).toEqual(
                expectedRanges,
            );
            expect(checkBlock(editor, style)).not.toBeNull();

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedAgain);
        },
    );

    it("must not join ranges that do not interact", () => {
        expect.assertions(5);

        const editor = getMultiEditor("`a` b c", [
            [1, 1],
            [6, 6],
        ]);
        const before = checkBlock(editor, "`");
        expect(before === null ? null : [before.from, before.to]).toEqual([0, 3]);

        toggleBlock(editor, "`");
        expect(editor.state.doc.toString()).toBe("a b `c`");
        expect(editor.state.selection.ranges.map((r) => [r.from, r.to])).toEqual([
            [0, 0],
            [4, 7],
        ]);

        toggleBlock(editor, "`");
        expect(editor.state.doc.toString()).toBe("`a` b c");
        expect(editor.state.selection.ranges).toHaveLength(2);
    });

    it("must escape the loose run of a configured marker instead of a whole-line wrap", () => {
        expect.assertions(3);

        const editor = getEditor("x == a == y", { anchor: 9 });
        expect(checkBlock(editor, "==")).toBeNull();

        toggleBlock(editor, "==");
        expect(editor.state.doc.toString()).toBe("x == a ==\\=\\=== y");
        const { from, to } = editor.state.selection.main;
        expect([from, to]).toEqual([7, 15]);
    });
});

describe("configured and custom markers", () => {
    it.each<
        [
            string,
            string,
            [number, number],
            string,
            [number, number] | null,
            string,
            [number, number],
            boolean,
            string,
        ]
    >([
        [
            "a ~~b~~ span read by a configured ~ (cursor)",
            "a ~~b~~ c",
            [5, 5],
            "~",
            [2, 7],
            "a b c",
            [3, 3],
            false,
            "a ~b~ c",
        ],
        [
            "a ~~b~~ span read by a configured ~ (selection)",
            "a ~~b~~ c",
            [2, 7],
            "~",
            [2, 7],
            "a b c",
            [2, 3],
            false,
            "a ~b~ c",
        ],
        [
            "a ~~b~~ span inside a ~ pair",
            "~a ~~b~~ c~",
            [6, 6],
            "~",
            [3, 8],
            "~a b c~",
            [4, 4],
            true,
            "a b c",
        ],
        [
            "a ~b~ span inside a ~~ pair",
            "~~a ~b~ c~~",
            [6, 6],
            "~",
            [4, 7],
            "~~a b c~~",
            [5, 5],
            true,
            "a b c",
        ],
        [
            "a ~~ span merged into a new ~ pair",
            "~~a~~ b",
            [0, 7],
            "~",
            null,
            "~a b~",
            [0, 5],
            true,
            "a b",
        ],
        [
            "a ~~ span and a ~ pair merged into a new ~ pair",
            "x ~~a~~ b ~c~ d",
            [0, 15],
            "~",
            null,
            "~x a b c d~",
            [0, 11],
            true,
            "x a b c d",
        ],
        [
            "a custom pair cut at its start",
            "x ==a y== z",
            [0, 5],
            "==",
            null,
            "==x a y== z",
            [0, 9],
            true,
            "x a y z",
        ],
        [
            "a custom pair cut at its end",
            "x ==a y== z w",
            [6, 11],
            "==",
            null,
            "x ==a y z== w",
            [2, 11],
            true,
            "x a y z w",
        ],
        [
            "a custom pair cut next to a parsed span",
            "p ==a **b== c** d",
            [0, 5],
            "==",
            null,
            "==p a **b c**== d",
            [0, 15],
            true,
            "p a **b c** d",
        ],
        [
            "a custom ^ pair cut at its start",
            "x ^a y^ z",
            [0, 3],
            "^",
            null,
            "^x a y^ z",
            [0, 7],
            true,
            "x a y z",
        ],
    ])(
        "must widen and read %s",
        (
            _name,
            document,
            [anchor, head],
            style,
            expectedCheck,
            expectedDocument,
            expectedRange,
            expectedActive,
            expectedAgain,
        ) => {
            expect.assertions(5);

            const editor = getEditor(document, { anchor, head });
            const before = checkBlock(editor, style);
            expect(before === null ? null : [before.from, before.to]).toEqual(expectedCheck);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDocument);
            const { from, to } = editor.state.selection.main;
            expect([from, to]).toEqual(expectedRange);
            if (expectedActive) {
                expect(checkBlock(editor, style)).not.toBeNull();
            } else {
                expect(checkBlock(editor, style)).toBeNull();
            }

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedAgain);
        },
    );

    it("must insert nothing for an empty == pair next to a single =", () => {
        expect.assertions(3);

        const editor = getEditor("a == b", { anchor: 3 });
        expect(checkBlock(editor, "==")).toBeNull();

        toggleBlock(editor, "==");
        expect(editor.state.doc.toString()).toBe("a == b");
        const { from, to } = editor.state.selection.main;
        expect([from, to]).toEqual([3, 3]);
    });

    it.each<
        [
            string,
            string,
            [number, number],
            string,
            [number, number] | null,
            string,
            [number, number],
            boolean,
            string,
        ]
    >([
        [
            "a ~b~ pair with a configured ~",
            "a ~b~ c",
            [3, 3],
            "~",
            [2, 5],
            "a b c",
            [2, 2],
            false,
            "a ~b~ c",
        ],
        [
            "a ~~b~~ span inside code with a configured ~",
            "`~~b~~` c",
            [3, 3],
            "~",
            null,
            "~`~~b~~`~ c",
            [0, 9],
            true,
            "`~~b~~` c",
        ],
        [
            "two custom pairs with a selection across both",
            "p ==a== q ==b== r",
            [5, 13],
            "==",
            null,
            "p ==a q b== r",
            [2, 11],
            true,
            "p a q b r",
        ],
        [
            "an empty custom pair between spaces",
            "a  b",
            [2, 2],
            "==",
            null,
            "a ==== b",
            [4, 4],
            true,
            "a  b",
        ],
    ])(
        "must not change %s",
        (
            _name,
            document,
            [anchor, head],
            style,
            expectedCheck,
            expectedDocument,
            expectedRange,
            expectedActive,
            expectedAgain,
        ) => {
            expect.assertions(5);

            const editor = getEditor(document, { anchor, head });
            const before = checkBlock(editor, style);
            expect(before === null ? null : [before.from, before.to]).toEqual(expectedCheck);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDocument);
            const { from, to } = editor.state.selection.main;
            expect([from, to]).toEqual(expectedRange);
            if (expectedActive) {
                expect(checkBlock(editor, style)).not.toBeNull();
            } else {
                expect(checkBlock(editor, style)).toBeNull();
            }

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedAgain);
        },
    );
});

describe("configured marker escapes", () => {
    it.each<
        [
            string,
            string,
            [number, number],
            string,
            [number, number] | null,
            string,
            [number, number],
            boolean,
            string,
        ]
    >([
        [
            "a loose = next to the pair",
            "a = b",
            [2, 3],
            "==",
            null,
            "a ==\\=== b",
            [2, 8],
            true,
            "a \\= b",
        ],
        [
            "a loose == next to the pair",
            "use == to compare",
            [4, 6],
            "==",
            null,
            "use ==\\=\\=== to compare",
            [4, 12],
            true,
            "use \\=\\= to compare",
        ],
        [
            "a cursor between two loose ==",
            "x == a == y",
            [9, 9],
            "==",
            null,
            "x == a ==\\=\\=== y",
            [7, 15],
            true,
            "x == a \\=\\= y",
        ],
        [
            "a loose = after a finished pair",
            "see ==a== and b=",
            [14, 16],
            "==",
            null,
            "see ==a== and ==b\\===",
            [14, 21],
            true,
            "see ==a== and b\\=",
        ],
        ["a lone = with a cursor", "=", [0, 0], "==", null, "==\\===", [0, 6], true, "\\="],
        [
            "a configured ~ before a path",
            "~/path",
            [0, 6],
            "~",
            null,
            "~\\~/path~",
            [0, 9],
            true,
            "\\~/path",
        ],
        [
            "loose == between emoji, read as a whole token",
            "\u{1F600}==\u{1F600}",
            [2, 4],
            "==",
            null,
            "==\u{1F600}\\=\\=\u{1F600}==",
            [0, 12],
            true,
            "\u{1F600}\\=\\=\u{1F600}",
        ],
        [
            "an escaped = is text, not half of a marker",
            "a ==b\\== c",
            [4, 4],
            "==",
            null,
            "a \\=\\===b==\\== c",
            [6, 11],
            true,
            "a \\=\\=b\\== c",
        ],
        [
            "a pair that starts after an escaped =",
            "\\===b== c",
            [5, 5],
            "==",
            [2, 7],
            "\\=b c",
            [3, 3],
            false,
            "\\===b== c",
        ],
        [
            "a whole selection wrapped as before",
            "a == b",
            [0, 6],
            "==",
            null,
            "==a == b==",
            [0, 10],
            true,
            "a == b",
        ],
        [
            "a ==b== pair removed as before",
            "a ==b== c",
            [4, 4],
            "==",
            [2, 7],
            "a b c",
            [2, 2],
            false,
            "a ==b== c",
        ],
        [
            "a ~a~ pair removed as before",
            "x ~a~ y",
            [3, 3],
            "~",
            [2, 5],
            "x a y",
            [2, 2],
            false,
            "x ~a~ y",
        ],
        [
            "a = inside a word wrapped as before",
            "the x=1 case",
            [4, 7],
            "==",
            null,
            "the ==x=1== case",
            [4, 11],
            true,
            "the x=1 case",
        ],
    ])(
        "must toggle %s",
        (
            _name,
            document,
            [anchor, head],
            style,
            expectedCheck,
            expectedDocument,
            expectedRange,
            expectedActive,
            expectedAgain,
        ) => {
            expect.assertions(5);

            const editor = getEditor(document, { anchor, head });
            const before = checkBlock(editor, style);
            expect(before === null ? null : [before.from, before.to]).toEqual(expectedCheck);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDocument);
            const { from, to } = editor.state.selection.main;
            expect([from, to]).toEqual(expectedRange);
            if (expectedActive) {
                expect(checkBlock(editor, style)).not.toBeNull();
            } else {
                expect(checkBlock(editor, style)).toBeNull();
            }

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedAgain);
        },
    );
});

describe("pairs that share a marker character", () => {
    it.each<[string, string, [number, number], string, string, [number, number], string]>([
        [
            "a cursor after a token of marker characters",
            "about ~*",
            [8, 8],
            "**",
            "about **~\\***",
            [6, 13],
            "about ~\\*",
        ],
        [
            "a selected token of marker characters",
            "see ~*",
            [4, 6],
            "**",
            "see **~\\***",
            [4, 11],
            "see ~\\*",
        ],
        ["a token inside brackets", "(~*)", [1, 3], "**", "(**~\\***)", [1, 8], "(~\\*)"],
        ["an underscore token", "path ~_", [5, 7], "__", "path __~\\___", [5, 12], "path ~\\_"],
        [
            "a code span followed by a star",
            "a `*`*",
            [2, 6],
            "**",
            "a **`*`\\***",
            [2, 11],
            "a `*`\\*",
        ],
        ["a loose underscore before a backtick", "_`", [0, 2], "__", "__\\_`__", [0, 7], "\\_`"],
        [
            "a shared star that still reads is joined",
            "*a**b*",
            [0, 0],
            "**",
            "***a\\*\\*b***",
            [0, 12],
            "*a\\*\\*b*",
        ],
        [
            "a trailing star after a word",
            "see note*",
            [9, 9],
            "**",
            "see **note***",
            [4, 13],
            "see note*",
        ],
        [
            "a trailing underscore on a word",
            "snake_",
            [0, 6],
            "__",
            "__snake___",
            [0, 10],
            "snake_",
        ],
    ])(
        "must toggle %s",
        (
            _name,
            document,
            [anchor, head],
            style,
            expectedDocument,
            expectedRange,
            expectedAgain,
        ) => {
            expect.assertions(5);

            const editor = getEditor(document, { anchor, head });
            expect(checkBlock(editor, style)).toBeNull();

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDocument);
            const { from, to } = editor.state.selection.main;
            expect([from, to]).toEqual(expectedRange);
            expect(checkBlock(editor, style)).not.toBeNull();

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedAgain);
        },
    );
});

describe("the parse check reads blocks as the document does", () => {
    it.each<[string, string, [number, number], string, string, [number, number], string]>([
        [
            "an indented star line after a paragraph line, both selected",
            "Text\n    * not a list",
            [0, 20],
            "**",
            "**Text\n    * not a list**",
            [0, 25],
            "Text\n    * not a list",
        ],
        [
            "a tilde and underscore before an escaped line break",
            "~_\\\n ~",
            [1, 1],
            "_",
            "_~\\__\\\n ~",
            [0, 5],
            "~\\_\\\n ~",
        ],
        [
            "a tilde pair across a quoted escaped line break",
            "> ~a\\\n> b~",
            [3, 3],
            "**",
            "> ~**a**\\\n> b~",
            [3, 8],
            "> ~a\\\n> b~",
        ],
        [
            "a task item with a lazy equals line",
            "- [ ] *!  \n=\n  *\\=\n- x",
            [16, 16],
            "__",
            "- [ ] __*!  \n=\n  *\\=__\n- x",
            [6, 22],
            "- [ ] *!  \n=\n  *\\=\n- x",
        ],
        [
            "a quoted block with dash lines and a fence",
            "> ___-bc `` _)](u)\n-\n-\n  - \n```\n__",
            [19, 22],
            "``",
            "> ```___-bc `` _)](u)\n-\n-\n  -``` \n```\n__",
            [2, 32],
            "> ___-bc `` _)](u)\n-\n-\n  - \n```\n__",
        ],
        [
            "a cursor in the first line before an indented star line",
            "Text\n    * not a list",
            [2, 2],
            "**",
            "**Text**\n    * not a list",
            [0, 8],
            "Text\n    * not a list",
        ],
        [
            "an indented quote line after a paragraph line",
            "one\n    > two",
            [0, 13],
            "**",
            "**one\n    > two**",
            [0, 17],
            "one\n    > two",
        ],
        [
            "a list item with a continuation line",
            "- item\n  text",
            [2, 13],
            "**",
            "- **item\n  text**",
            [2, 17],
            "- item\n  text",
        ],
    ])(
        "must toggle %s",
        (
            _name,
            document,
            [anchor, head],
            style,
            expectedDocument,
            expectedRange,
            expectedAgain,
        ) => {
            expect.assertions(5);

            const editor = getEditor(document, { anchor, head });
            expect(checkBlock(editor, style)).toBeNull();

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDocument);
            const { from, to } = editor.state.selection.main;
            expect([from, to]).toEqual(expectedRange);
            expect(checkBlock(editor, style)).not.toBeNull();

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedAgain);
        },
    );
});

describe("pairs that never render", () => {
    it.each<[string, string, [number, number], string, string, [number, number], string]>([
        [
            "a bold and an underscore italic selected as one span",
            "*one*__two__",
            [0, 12],
            "_",
            "_*one*__two___",
            [0, 14],
            "*one*__two__",
        ],
        [
            "an underscore bold and a star italic selected as one span",
            "__one__*two*",
            [0, 12],
            "_",
            "___one__*two*_",
            [0, 14],
            "__one__*two*",
        ],
        [
            "a cursor after a star italic and an underscore bold",
            "*a*__b__",
            [8, 8],
            "_",
            "_*a*__b___",
            [0, 10],
            "*a*__b__",
        ],
        [
            "an italic that merges into a pair that parses",
            "say *a* __b__ now",
            [4, 13],
            "_",
            "say _a __b___ now",
            [4, 13],
            "say a __b__ now",
        ],
        ["a cursor after an italic", "*a* b", [4, 4], "**", "*a* **b**", [4, 9], "*a* b"],
        ["a cursor after a bare bullet", "* ", [0, 0], "*", "* **", [3, 3], "* "],
    ])(
        "must toggle %s so that it reads and restores",
        (
            _name,
            document,
            [anchor, head],
            style,
            expectedDocument,
            expectedRange,
            expectedAgain,
        ) => {
            expect.assertions(5);

            const editor = getEditor(document, { anchor, head });
            expect(checkBlock(editor, style)).toBeNull();

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDocument);
            const { from, to } = editor.state.selection.main;
            expect([from, to]).toEqual(expectedRange);
            expect(checkBlock(editor, style)).not.toBeNull();

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedAgain);
        },
    );

    it.each<[string, string, [number, number], string]>([
        ["a star italic next to an emoji and a slash", "*a*😀_*/*", [0, 0], "**"],
        ["a star pair split over two lines", "**x*\n*(***)", [8, 8], "**"],
        ["a bare bullet marker", "*", [0, 0], "*"],
        ["a cursor after an underscore run inside an italic", "___c_.<b>=_!", [8, 8], "__"],
    ])(
        "must insert nothing and keep the selection for %s",
        (_name, document, [anchor, head], style) => {
            expect.assertions(4);

            const editor = getEditor(document, { anchor, head });
            expect(checkBlock(editor, style)).toBeNull();

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(document);
            const { from, to } = editor.state.selection.main;
            expect([from, to]).toEqual([anchor, head]);
            expect(checkBlock(editor, style)).toBeNull();
        },
    );

    it.each<
        [
            string,
            string,
            [number, number][],
            string,
            { from: number; to: number } | null,
            string,
            [number, number][],
            string,
        ]
    >([
        [
            "a range that gets nothing next to a range that gets a pair",
            "*a*😀_*/* x",
            [
                [11, 11],
                [0, 0],
            ],
            "**",
            null,
            "*a*😀_*/* **x**",
            [
                [0, 0],
                [10, 15],
            ],
            "*a*😀_*/* x",
        ],
        [
            "a range that gets nothing next to a pair coming off",
            "***(*=**f**😀*😀",
            [
                [6, 11],
                [14, 14],
            ],
            "**",
            { from: 6, to: 11 },
            "***(*=f😀*😀",
            [
                [6, 7],
                [10, 10],
            ],
            "***(*=**f**😀*😀",
        ],
    ])(
        "must handle %s",
        (
            _name,
            document,
            ranges,
            style,
            expectedBefore,
            expectedDocument,
            expectedRanges,
            expectedAgain,
        ) => {
            expect.assertions(5);

            const editor = getMultiEditor(document, ranges);
            const before = checkBlock(editor, style);
            if (expectedBefore === null) {
                expect(before).toBeNull();
            } else {
                expect(before).toMatchObject(expectedBefore);
            }

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDocument);
            expect(editor.state.selection.ranges.map(({ from, to }) => [from, to])).toEqual(
                expectedRanges,
            );
            expect(checkBlock(editor, style) === null).toBe(expectedBefore !== null);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedAgain);
        },
    );
});

describe("table header rows", () => {
    it.each<[string, string, [number, number], string]>([
        [
            "the delimiter row of a table that a setext line follows",
            "| a | b |\n|---|---|\n| 1 | 2 |\n===",
            [10, 19],
            "~~",
        ],
        [
            "the whole of a table that a setext line follows",
            "| a | b |\n|---|---|\n| 1 | 2 |\n===",
            [0, 29],
            "**",
        ],
        [
            "a header cell of a table that a setext line follows",
            "| a | b |\n|---|---|\n| 1 | 2 |\n===",
            [6, 7],
            "*",
        ],
        [
            "a delimiter row with a wider table around it",
            "2~x\n| )` | a |  |\n|---|---|---|\n| http://x.y | :<!-- c -->http://x.yx |   |\n|  '&amp; | \\~.2( | <b><!-- c -->( \n ''2'\n&amp;a\n===",
            [26, 34],
            "~",
        ],
        [
            "a delimiter row that needs escapes in the header row above it",
            "| <http://x.y>:___ |  _*= | http://x.y *! \n|---|---|---|\n*<!-- c -->``<http://x.y>-``\n===",
            [74, 76],
            "_",
        ],
    ])("must insert nothing into %s", (_name, document, [anchor, head], style) => {
        expect.assertions(4);

        const editor = getEditor(document, { anchor, head });
        expect(checkBlock(editor, style)).toBeNull();

        toggleBlock(editor, style);
        expect(editor.state.doc.toString()).toBe(document);
        expect(editor.state.selection.main.from).toBe(anchor);
        expect(editor.state.selection.main.to).toBe(head);
    });

    it.each<[string, string, [number, number], string, string, [number, number]]>([
        [
            "a cell of a real table",
            "| a | b |\n|---|---|\n| 1 | 2 |",
            [2, 3],
            "**",
            "| **a** | b |\n|---|---|\n| 1 | 2 |",
            [2, 7],
        ],
        [
            "a body row of a table that a setext line follows",
            "| a | b |\n|---|---|\n| 1 | 2 |\n===",
            [22, 23],
            "*",
            "| a | b |\n|---|---|\n| *1* | 2 |\n===",
            [22, 25],
        ],
        ["a setext heading's text", "a\n---", [0, 1], "**", "**a**\n---", [0, 5]],
    ])(
        "must still style %s and take it off again",
        (_name, document, [anchor, head], style, expectedDocument, [expectedFrom, expectedTo]) => {
            expect.assertions(6);

            const editor = getEditor(document, { anchor, head });
            expect(checkBlock(editor, style)).toBeNull();

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDocument);
            expect(editor.state.selection.main.from).toBe(expectedFrom);
            expect(editor.state.selection.main.to).toBe(expectedTo);
            expect(checkBlock(editor, style)).not.toBeNull();

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(document);
        },
    );
});

describe("merges that would split a paragraph", () => {
    it.each<[string, string, [number, number], string, string, [number, number], string]>([
        [
            "a code span whose closing backtick is alone on a line",
            "Use `x\n`\nhere",
            [0, 13],
            "`",
            "``Use `x\n`\nhere``",
            [0, 17],
            "Use `x\n`\nhere",
        ],
        [
            "a code span whose merge would leave a fence",
            "*(`\n`\n``*",
            [1, 1],
            "`",
            "```*(`\n`\n``*```",
            [0, 15],
            "*(`\n`\n``*",
        ],
        [
            "a code span between emoji and brackets",
            "😀😀[\n`\n`]😀",
            [4, 6],
            "`",
            "😀😀``[\n`\n`]``😀",
            [4, 14],
            "😀😀[\n`\n`]😀",
        ],
        [
            "a code span after emphasis markers and emoji",
            "😀😀***x\n`\n`*<😀",
            [5, 5],
            "`",
            "``😀😀***x\n`\n`*``<😀",
            [0, 17],
            "😀😀***x\n`\n`*<😀",
        ],
        [
            "a code span whose merge leaves text on the line",
            "Use `x\n` and\nhere",
            [0, 17],
            "`",
            "`Use x\n and\nhere`",
            [0, 17],
            "Use x\n and\nhere",
        ],
        [
            "a bold span whose merge is harmless",
            "say **hi**\nthere",
            [0, 16],
            "**",
            "**say hi\nthere**",
            [0, 16],
            "say hi\nthere",
        ],
    ])(
        "must keep the span or merge it for %s, read it as active and take it off again",
        (
            _name,
            document,
            [anchor, head],
            style,
            expectedDocument,
            [expectedFrom, expectedTo],
            restored,
        ) => {
            expect.assertions(6);

            const editor = getEditor(document, { anchor, head });
            expect(checkBlock(editor, style)).toBeNull();

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDocument);
            expect(editor.state.selection.main.from).toBe(expectedFrom);
            expect(editor.state.selection.main.to).toBe(expectedTo);
            expect(checkBlock(editor, style)).not.toBeNull();

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(restored);
        },
    );

    it("must insert nothing where merging would open a fence and nesting does not parse", () => {
        expect.assertions(4);

        const document = "**~\n`**``\n``";
        const editor = getEditor(document, { anchor: 10, head: 10 });
        expect(checkBlock(editor, "**")).toBeNull();

        toggleBlock(editor, "**");
        expect(editor.state.doc.toString()).toBe(document);
        expect(editor.state.selection.main.from).toBe(10);
        expect(editor.state.selection.main.to).toBe(10);
    });
});

describe("empty pairs closing stray markers", () => {
    it.each<[string, string, number, string]>([
        ["a stray bold run before brackets", "**note () here", 8, "*"],
        ["a stray underscore run before brackets", "__init () more", 8, "_"],
        ["a stray underscore run after an emoji and an equals run", "==😀x__&😀", 1, "_"],
    ])("must insert nothing for %s", (_name, document, cursor, style) => {
        expect.assertions(4);

        const editor = getEditor(document, { anchor: cursor });
        expect(checkBlock(editor, style)).toBeNull();

        toggleBlock(editor, style);
        expect(editor.state.doc.toString()).toBe(document);
        expect(editor.state.selection.main.from).toBe(cursor);
        expect(editor.state.selection.main.to).toBe(cursor);
    });

    it.each<[string, string, number, string, string, number]>([
        ["a pair with no stray marker", "a () b", 3, "_", "a (__) b", 4],
        ["a pair after a closed bold span", "**a** () b", 7, "*", "**a** (**) b", 8],
        [
            "a pair beside a closed underscore span",
            "call __init__ () now",
            15,
            "_",
            "call __init__ (__) now",
            16,
        ],
        ["a strikethrough pair after a stray run", "~~old () new", 7, "~~", "~~old (~~~~) new", 9],
        ["a code pair after a stray code run", "``c ", 4, "`", "``c ````", 6],
        ["a code pair after a stray code run and a tag", "``</b>é  ", 8, "`", "``</b>é ```` ", 10],
    ])(
        "must still insert the empty pair, read it as active and take it off again for %s",
        (_name, document, cursor, style, expectedDocument, expectedCursor) => {
            expect.assertions(6);

            const editor = getEditor(document, { anchor: cursor });
            expect(checkBlock(editor, style)).toBeNull();

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDocument);
            expect(editor.state.selection.main.from).toBe(expectedCursor);
            expect(editor.state.selection.main.to).toBe(expectedCursor);
            expect(checkBlock(editor, style)).not.toBeNull();

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(document);
        },
    );
});

describe("shared markers read through an outer span", () => {
    it.each<
        [
            string,
            string,
            [number, number][],
            string,
            [number, number] | null,
            string,
            [number, number][],
            boolean,
            string,
        ]
    >([
        [
            "two ranges where the second would share a marker inside an outer bold",
            "a**/2_ f**",
            [
                [0, 0],
                [4, 6],
            ],
            "__",
            null,
            "__a**/2___ f**",
            [[0, 10]],
            true,
            "a**/2_ f**",
        ],
        [
            "one range sharing a marker inside an outer bold",
            "a**/2_ f**",
            [[4, 6]],
            "__",
            null,
            "a**/__2___ f**",
            [[4, 10]],
            true,
            "a**/2_ f**",
        ],
        [
            "one range read through the bold around it",
            "**a 2_ b**",
            [[4, 6]],
            "__",
            [0, 10],
            "a 2_ b",
            [[2, 4]],
            false,
            "a __2___ b",
        ],
        [
            "a cursor after a token of marker characters",
            "~*",
            [[2, 2]],
            "**",
            null,
            "**~\\***",
            [[0, 7]],
            true,
            "~\\*",
        ],
    ])(
        "must toggle %s",
        (
            _name,
            document,
            ranges,
            style,
            expectedCheck,
            expectedDoc,
            expectedRanges,
            expectedActive,
            expectedAgain,
        ) => {
            expect.assertions(6);

            const editor = getMultiEditor(document, ranges);
            const before = checkBlock(editor, style);
            expect(before === null ? null : [before.from, before.to]).toEqual(expectedCheck);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDoc);
            expect(editor.state.selection.ranges.map((r) => [r.from, r.to])).toEqual(
                expectedRanges,
            );
            expect(checkBlock(editor, style) !== null).toBe(expectedActive);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedAgain);
            expect(editor.state.selection.ranges.length).toBeGreaterThan(0);
        },
    );
});

describe("empty code pairs and fences", () => {
    it.each<
        [string, string, [number, number][], string, string, [number, number][], boolean, string]
    >([
        [
            "two cursors whose code pairs cannot pair with each other",
            "a  *b*  c",
            [
                [2, 2],
                [7, 7],
            ],
            "`",
            "a `` *b* ```` c",
            [
                [3, 3],
                [11, 11],
            ],
            true,
            "a  *b*  c",
        ],
        [
            "two cursors whose code pairs around plain text still pair",
            "a  b  c",
            [
                [2, 2],
                [5, 5],
            ],
            "`",
            "a `` b `` c",
            [
                [3, 3],
                [8, 8],
            ],
            true,
            "a  b  c",
        ],
        [
            "a cursor at the end of a stray code run",
            "``c ",
            [[4, 4]],
            "`",
            "``c ````",
            [[6, 6]],
            true,
            "``c ",
        ],
        [
            "a cursor before a backslash line that would open a tilde fence",
            "\\ x",
            [[0, 0]],
            "~~",
            "~~\\ x~~",
            [[0, 7]],
            true,
            "\\ x",
        ],
        [
            "a cursor before a backslash in a list item that would open a tilde fence",
            "- \\ x",
            [[2, 2]],
            "~~",
            "- ~~\\ x~~",
            [[2, 9]],
            true,
            "- \\ x",
        ],
        [
            "a cursor before a backslash line with a stray code run on a later line",
            "\\ a\n``b``",
            [[0, 0]],
            "`",
            "`\\ a`\n``b``",
            [[0, 5]],
            true,
            "\\ a\n``b``",
        ],
        [
            "a code cursor before a closed code run",
            "a `` b",
            [[1, 1]],
            "`",
            "`a` `` b",
            [[0, 3]],
            true,
            "a `` b",
        ],
        [
            "a strikethrough cursor after leading spaces",
            "  ,",
            [[1, 1]],
            "~~",
            "  ~~,~~",
            [[2, 7]],
            true,
            "  ,",
        ],
        [
            "an empty pair on a blank line between two code runs",
            "`\n\n`",
            [[2, 2]],
            "*",
            "`\n\n`",
            [[2, 2]],
            false,
            "`\n\n`",
        ],
        [
            "an empty configured pair inside a backtick run",
            "``",
            [[1, 1]],
            "==",
            "``",
            [[1, 1]],
            false,
            "``",
        ],
        [
            "two underscore pairs that escape one character once",
            "😀_é f_",
            [
                [0, 2],
                [4, 4],
            ],
            "_",
            "_😀_\\__é_ f_",
            [
                [0, 4],
                [6, 9],
            ],
            true,
            "😀\\_é f_",
        ],
        [
            "three ranges each keeping their own bold pair",
            "****c😀~;*<x*",
            [
                [5, 5],
                [8, 9],
                [11, 12],
            ],
            "**",
            "******c**😀~;*<**x***",
            [
                [4, 9],
                [12, 13],
                [15, 20],
            ],
            true,
            "****c😀~;*<x*",
        ],
    ])(
        "must toggle %s",
        (
            _name,
            document,
            ranges,
            style,
            expectedDoc,
            expectedRanges,
            expectedActive,
            expectedAgain,
        ) => {
            expect.assertions(6);

            const editor =
                ranges.length === 1 && ranges[0]
                    ? getEditor(document, { anchor: ranges[0][0], head: ranges[0][1] })
                    : getMultiEditor(document, ranges);
            expect(checkBlock(editor, style)).toBeNull();

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDoc);
            expect(editor.state.selection.ranges.map((r) => [r.from, r.to])).toEqual(
                expectedRanges,
            );
            expect(checkBlock(editor, style) !== null).toBe(expectedActive);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedAgain);
            expect(editor.state.selection.ranges.length).toBeGreaterThan(0);
        },
    );
});

describe("open fences, task text and empty cells", () => {
    it.each<
        [string, string, [number, number][], string, string, [number, number][], boolean, string]
    >([
        [
            "a cursor on the empty last line of an unclosed backtick fence",
            "```js\nlet a\n",
            [[12, 12]],
            "**",
            "```js\nlet a\n",
            [[12, 12]],
            false,
            "```js\nlet a\n",
        ],
        [
            "a cursor on the empty last line of an unclosed bare fence",
            "```\nx\n",
            [[6, 6]],
            "*",
            "```\nx\n",
            [[6, 6]],
            false,
            "```\nx\n",
        ],
        [
            "a cursor in a task marker whose text starts on the next line",
            "- [ ] \n  buy milk",
            [[2, 2]],
            "**",
            "- [ ] \n  **buy** milk",
            [[9, 16]],
            true,
            "- [ ] \n  buy milk",
        ],
        [
            "a cursor at the start of a task whose text starts on the next line",
            "- [ ] \n  ab cd",
            [[0, 0]],
            "**",
            "- [ ] \n  **ab** cd",
            [[9, 15]],
            true,
            "- [ ] \n  ab cd",
        ],
        [
            "a task marker with trailing spaces and text on the next line",
            "- [ ]   \n  2 \n",
            [[4, 4]],
            "_",
            "- [ ]   \n  _2_ \n",
            [[11, 14]],
            true,
            "- [ ]   \n  2 \n",
        ],
        [
            "a cursor in a table row of one pipe and padding",
            "| x |\n|---|\n|   \n| ( |",
            [[12, 12]],
            "__",
            "| x |\n|---|\n|____   \n| ( |",
            [[15, 15]],
            true,
            "| x |\n|---|\n|   \n| ( |",
        ],
        [
            "a cursor on the line after a closed fence",
            "```\nx\n```\n",
            [[10, 10]],
            "*",
            "```\nx\n```\n**",
            [[11, 11]],
            true,
            "```\nx\n```\n",
        ],
        [
            "a cursor at the start of a task with text on its own line",
            "- [ ] buy",
            [[0, 0]],
            "**",
            "- [ ] **buy**",
            [[6, 13]],
            true,
            "- [ ] buy",
        ],
        [
            "a cursor in an empty table cell after other cells",
            "| a | b |\n|---|---|\n| 1 |  |",
            [[25, 25]],
            "**",
            "| a | b |\n|---|---|\n| 1 |****  |",
            [[27, 27]],
            true,
            "| a | b |\n|---|---|\n| 1 |  |",
        ],
    ])(
        "must toggle %s",
        (
            _name,
            document,
            ranges,
            style,
            expectedDoc,
            expectedRanges,
            expectedActive,
            expectedAgain,
        ) => {
            expect.assertions(6);

            const editor =
                ranges.length === 1 && ranges[0]
                    ? getEditor(document, { anchor: ranges[0][0], head: ranges[0][1] })
                    : getMultiEditor(document, ranges);
            expect(checkBlock(editor, style)).toBeNull();

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDoc);
            expect(editor.state.selection.ranges.map((r) => [r.from, r.to])).toEqual(
                expectedRanges,
            );
            expect(checkBlock(editor, style) !== null).toBe(expectedActive);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedAgain);
            expect(editor.state.selection.ranges.length).toBeGreaterThan(0);
        },
    );
});

describe("empty pairs on blank lines", () => {
    it.each<[string, string, number, string, string, number]>([
        [
            "a blank line under a paragraph with a stray double backtick",
            "a ``b\n",
            6,
            "`",
            "a ``b\n````",
            8,
        ],
        [
            "a blank quote line under a list item with a stray double backtick",
            "> - *éx ``_\n>\n\nz",
            13,
            "`",
            "> - *éx ``_\n>````\n\nz",
            15,
        ],
        [
            "a blank line below a stray double backtick after a closed fence",
            "````\n***\n\n\n````\n😀__``[](u)\n",
            28,
            "`",
            "````\n***\n\n\n````\n😀__``[](u)\n````",
            30,
        ],
        ["a blank line after a paragraph", "text\n\n", 5, "**", "text\n****\n", 7],
        ["a bare list marker line", "- a\n-", 5, "*", "- a\n-**", 6],
        ["a bare ordered marker with padding", "1.     ", 7, "**", "1.     ****", 9],
        [
            "a blank line joining an HTML block",
            "<div>\n\n(a\n</div>",
            6,
            "**",
            "<div>\n****\n(a\n</div>",
            8,
        ],
    ])("must toggle %s", (_name, document, position, style, expectedDoc, expectedCursor) => {
        expect.assertions(6);

        const editor = getEditor(document, { anchor: position, head: position });
        expect(checkBlock(editor, style)).toBeNull();

        toggleBlock(editor, style);
        expect(editor.state.doc.toString()).toBe(expectedDoc);
        expect(editor.state.selection.ranges.map((r) => [r.from, r.to])).toEqual([
            [expectedCursor, expectedCursor],
        ]);
        expect(checkBlock(editor, style)).not.toBeNull();

        toggleBlock(editor, style);
        expect(editor.state.doc.toString()).toBe(document);
        expect(editor.state.selection.ranges.length).toBeGreaterThan(0);
    });

    it.each<[string, string, number, string]>([
        ["a blank indented line in an indented code block", "    code\n    ", 13, "**"],
        [
            "a blank line that would join a code span through a backslash line",
            "x `\\\n\n1.\n1.\n1.`def",
            5,
            "~",
        ],
        [
            "a bare ordered marker that would close a stray pair above",
            "* x\n  1. ~~<b>x**\n1.",
            20,
            "~",
        ],
        ["a tilde pair inside indented code after a dash", "\n    -~~", 7, "~"],
        [
            "an indented blank line continuing the code block above",
            "## )\n\n    def\n    )\n    \n.)",
            24,
            "__",
        ],
    ])("must insert nothing for %s", (_name, document, position, style) => {
        expect.assertions(3);

        const editor = getEditor(document, { anchor: position, head: position });
        expect(checkBlock(editor, style)).toBeNull();

        toggleBlock(editor, style);
        expect(editor.state.doc.toString()).toBe(document);
        expect(editor.state.selection.ranges.map((r) => [r.from, r.to])).toEqual([
            [position, position],
        ]);
    });
});

describe("configured markers read like parsed spans", () => {
    it.each<
        [
            string,
            string,
            [number, number],
            string,
            [number, number] | null,
            string,
            [number, number],
            boolean,
            string,
        ]
    >([
        [
            "a cursor before an italic highlight",
            "x *==a==* y",
            [2, 2],
            "==",
            [3, 8],
            "x *a* y",
            [2, 2],
            false,
            "x ==*a*== y",
        ],
        [
            "a cursor at the start of an italic highlight",
            "*==a==*",
            [0, 0],
            "==",
            [1, 6],
            "*a*",
            [0, 0],
            false,
            "==*a*==",
        ],
        [
            "a selection over an italic single-tilde pair",
            "*~a~*",
            [0, 3],
            "~",
            [1, 4],
            "*a*",
            [0, 2],
            false,
            "~*a*~",
        ],
        [
            "a cursor after a tilde pair that Lezer reads as subscript",
            "x ~ab~~ y",
            [4, 4],
            "~",
            null,
            "x \\~~ab~\\~\\~ y",
            [4, 8],
            true,
            "x \\~ab\\~\\~ y",
        ],
        [
            "a cursor before a tilde literal with an HTML tag",
            "~def</b>.~~",
            [0, 0],
            "~",
            null,
            "~\\~def</b>.\\~\\~~",
            [0, 16],
            true,
            "\\~def</b>.\\~\\~",
        ],
        [
            "a bare bold marker line above a stray highlight line",
            "x\n\n**\n==",
            [7, 7],
            "==",
            null,
            "x\n\n==**==\n==",
            [3, 9],
            true,
            "x\n\n**\n==",
        ],
        [
            "a selection in a table header row",
            "|  |   \n|---|---|\n| . | x |",
            [1, 5],
            "==",
            null,
            "==|  |==   \n|---|---|\n| . | x |",
            [0, 8],
            true,
            "|  |   \n|---|---|\n| . | x |",
        ],
        [
            "a selection across quoted lines",
            ">~😀\n>]-<http://x.y>=*\n>\n> - a",
            [7, 22],
            "~",
            null,
            ">~😀\n>~]-<http://x.y>=*~\n>\n> - a",
            [6, 24],
            true,
            ">~😀\n>]-<http://x.y>=*\n>\n> - a",
        ],
        [
            "a cursor inside a plain highlight",
            "a ==b== c",
            [4, 4],
            "==",
            [2, 7],
            "a b c",
            [2, 2],
            false,
            "a ==b== c",
        ],
        [
            "a cursor inside a plain single-tilde pair",
            "x ~a~ y",
            [3, 3],
            "~",
            [2, 5],
            "x a y",
            [2, 2],
            false,
            "x ~a~ y",
        ],
        [
            "a cursor after an escaped equals sign before a highlight",
            "a\\==b== c",
            [5, 5],
            "==",
            null,
            "a\\=\\===b==\\=\\= c",
            [5, 10],
            true,
            "a\\=\\=b\\=\\= c",
        ],
    ])(
        "must read and toggle %s",
        (
            _name,
            document,
            [anchor, head],
            style,
            expectedCheck,
            expectedDoc,
            expectedSelection,
            activeAfter,
            expectedAgain,
        ) => {
            expect.assertions(5);

            const editor = getEditor(document, { anchor, head });
            const before = checkBlock(editor, style);
            expect(before === null ? null : [before.from, before.to]).toEqual(expectedCheck);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDoc);
            expect(editor.state.selection.ranges.map((r) => [r.from, r.to])).toEqual([
                expectedSelection,
            ]);
            expect(checkBlock(editor, style) !== null).toBe(activeAfter);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedAgain);
        },
    );

    it.each<[string, string, [number, number], string]>([
        ["a stray double tilde that a new pair would close", "> ~~<b>😀 ==\n>", [11, 11], "~"],
    ])("must insert nothing for %s", (_name, document, [anchor, head], style) => {
        expect.assertions(3);

        const editor = getEditor(document, { anchor, head });
        expect(checkBlock(editor, style)).toBeNull();

        toggleBlock(editor, style);
        expect(editor.state.doc.toString()).toBe(document);
        expect(editor.state.selection.ranges.map((r) => [r.from, r.to])).toEqual([[anchor, head]]);
    });
});

describe("lone backslashes", () => {
    it.each<
        [
            string,
            string,
            [number, number],
            string,
            [number, number] | null,
            string,
            [number, number],
            boolean,
            string,
        ]
    >([
        [
            "a hard break whose empty pair would close a stray double underscore",
            "| -\\~def \n|---|\n\n\\\n!\\~\n'x** http://x.y!\\bc__\\_",
            [17, 19],
            "_",
            null,
            "| -\\~def \n|---|\n\n_\\\n!\\~\n'x** http://x.y!\\bc\\_\\_\\__",
            [17, 50],
            true,
            "| -\\~def \n|---|\n\n\\\n!\\~\n'x** http://x.y!\\bc\\_\\_\\_",
        ],
        [
            "a lone backslash whose empty code pair would land in code",
            "> bc\\\n \n2) x[l](u)\\=\n2) \\\n  x- ==\\=  \n\\\n  ``",
            [24, 24],
            "`",
            null,
            "> bc\\\n \n2) x[l](u)\\=\n2) ` \\\n  x- ==\\=  \n\\\n  `` `",
            [24, 48],
            true,
            "> bc\\\n \n2) x[l](u)\\=\n2) \\\n  x- ==\\=  \n\\\n  ``",
        ],
        [
            "a lone backslash below a line of one no-break space",
            "> bc\\\n\u00a0\n2) x[l](u)\\=\n2) \\\n  x- ==\\=  \n\\\n  ``",
            [24, 24],
            "`",
            null,
            "> bc\\\n\u00a0\n2) x[l](u)\\=\n2) ````\\\n  x- ==\\=  \n\\\n  ``",
            [26, 26],
            true,
            "> bc\\\n\u00a0\n2) x[l](u)\\=\n2) \\\n  x- ==\\=  \n\\\n  ``",
        ],
        [
            "a lone backslash whose empty pair reads",
            "a\n\\\nb __c",
            [2, 3],
            "_",
            null,
            "a\n__\\\nb __c",
            [3, 3],
            true,
            "a\n\\\nb __c",
        ],
        [
            "a cursor on a line before a hard break",
            "line one\\\nline two",
            [8, 8],
            "**",
            null,
            "line **one**\\\nline two",
            [5, 12],
            true,
            "line one\\\nline two",
        ],
        [
            "a backslash between spaces",
            "see \\ here **x",
            [4, 4],
            "*",
            null,
            "see **\\ here **x",
            [5, 5],
            true,
            "see \\ here **x",
        ],
    ])(
        "must read and toggle %s",
        (
            _name,
            document,
            [anchor, head],
            style,
            expectedCheck,
            expectedDoc,
            expectedSelection,
            activeAfter,
            expectedAgain,
        ) => {
            expect.assertions(5);

            const editor = getEditor(document, { anchor, head });
            const before = checkBlock(editor, style);
            expect(before === null ? null : [before.from, before.to]).toEqual(expectedCheck);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDoc);
            expect(editor.state.selection.ranges.map((r) => [r.from, r.to])).toEqual([
                expectedSelection,
            ]);
            expect(checkBlock(editor, style) !== null).toBe(activeAfter);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedAgain);
        },
    );
});

describe("list markers with text below", () => {
    it.each<
        [
            name: string,
            document: string,
            cursor: number,
            style: string,
            expectedDoc: string,
            expectedSelection: [number, number],
        ]
    >([
        ["a nested empty item's marker", "- -\n  b", 2, "**", "- -\n  **b**", [6, 11]],
        [
            "a nested empty item's marker with a blank line",
            "- -\n\n  b",
            2,
            "**",
            "- -\n\n  **b**",
            [7, 12],
        ],
        ["a quote marker before the list marker", "> -\n>   a", 0, "**", "> -\n>   **a**", [8, 13]],
        ["a quote marker's space", "> -\n>   a", 1, "**", "> -\n>   **a**", [8, 13]],
        ["a quoted nested list item", "> - -\n>     a", 0, "*", "> - -\n>     *a*", [12, 15]],
        ["the first marker of nested empty items", "- -\n  b", 0, "**", "- -\n  **b**", [6, 11]],
        ["a lone list marker", "-\n  a", 0, "**", "-\n  **a**", [4, 9]],
        ["an item with text on the marker line", "- a\n  b", 0, "**", "- **a**\n  b", [2, 7]],
        ["a task item without text", "- [ ] \n  buy", 2, "**", "- [ ] \n  **buy**", [9, 16]],
    ])(
        "must act in the text of %s",
        (_name, document, cursor, style, expectedDoc, expectedSelection) => {
            expect.assertions(5);

            const editor = getEditor(document, { anchor: cursor });
            expect(checkBlock(editor, style)).toBeNull();

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDoc);
            expect(editor.state.selection.ranges.map((r) => [r.from, r.to])).toEqual([
                expectedSelection,
            ]);
            expect(checkBlock(editor, style) !== null).toBe(true);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(document);
        },
    );
});

describe("very long lines", () => {
    const LINE_LENGTH = 3_000_000;
    const LIMIT_MS = 16;
    const STYLES = ["**", "*", "`", "~~"];
    const unit = "word **bold** and *it* `code` ~~s~~ x ";

    const longLine = `${unit.repeat(Math.ceil(LINE_LENGTH / unit.length)).slice(0, LINE_LENGTH)} end **last** word`;

    const paragraphs = Array.from({ length: 20_000 }, () => "some text **bold** more\n\n").join("");
    const quoteLines = `${Array.from(
        { length: 20_000 },
        (_unused, index) => ["> q", ">", "> "][index % 3],
    ).join("\n")}\n\n`;

    it.each<[name: string, before: string]>([
        ["20,000 paragraphs", paragraphs],
        ["nothing (a complete tree)", ""],
        ["20,000 quote lines", quoteLines],
    ])("must read the pressed state quickly after %s", (_name, before) => {
        expect.assertions(3);

        const document = `${before}${longLine}\n\nafter`;
        const lastStart = document.indexOf("**last**");
        const editor = getEditor(document, { anchor: lastStart + 4 });

        expect(checkBlock(editor, "**")).toEqual({
            from: lastStart,
            to: lastStart + 8,
            content: "last",
        });

        const lineStart = before.length;
        let best = Infinity;
        for (let round = 0; round < 3 && best >= LIMIT_MS; round++) {
            let slowest = 0;
            for (let edit = 0; edit < 4; edit++) {
                const cursor = editor.state.selection.main.head + 1;
                editor.dispatch({
                    changes: { from: lineStart + 5, insert: "x" },
                    selection: { anchor: cursor },
                });
                for (const style of STYLES) {
                    const started = performance.now();
                    checkBlock(editor, style);
                    slowest = Math.max(slowest, performance.now() - started);
                }
            }
            best = Math.min(best, slowest);
        }
        expect(best).toBeLessThan(LIMIT_MS);

        // the edits stay above the cursor's span, which still reads active
        expect(checkBlock(editor, "**")?.content).toBe("last");
    });

    it.each<
        [
            name: string,
            document: string,
            cursor: number,
            style: string,
            match: BlockMatch | null,
            expectedDoc: string,
            expectedSelection: [number, number],
            activeAfter: boolean,
        ]
    >([
        [
            "a span in a word",
            "word **bold** end",
            7,
            "**",
            { from: 5, to: 13, content: "bold" },
            "word bold end",
            [5, 5],
            false,
        ],
        ["a list item's marker line", "- a\n  b", 0, "**", null, "- **a**\n  b", [2, 7], true],
    ])(
        "must still toggle %s",
        (_name, document, cursor, style, match, expectedDoc, expectedSelection, activeAfter) => {
            expect.assertions(5);

            const editor = getEditor(document, { anchor: cursor });
            expect(checkBlock(editor, style)).toEqual(match);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDoc);
            expect(editor.state.selection.ranges.map((r) => [r.from, r.to])).toEqual([
                expectedSelection,
            ]);
            expect(checkBlock(editor, style) !== null).toBe(activeAfter);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(document);
        },
    );
});

describe("blank-line empty pairs with several ranges", () => {
    it.each<
        [
            name: string,
            document: string,
            ranges: [number, number][],
            style: string,
            match: [number, number] | null,
            expectedDoc: string,
            expectedRanges: [number, number][],
            activeAfter: boolean,
            doc2: string,
        ]
    >([
        [
            "a code span and the blank line below it",
            "`a`` b`\n\nc",
            [
                [1, 1],
                [8, 8],
            ],
            "`",
            [0, 7],
            "`a`` b`\n``\nc",
            [
                [0, 7],
                [9, 9],
            ],
            true,
            "a`` b\n\nc",
        ],
        [
            "the blank line before the code span in the selection order",
            "`a`` b`\n\nc",
            [
                [8, 8],
                [1, 1],
            ],
            "`",
            null,
            "`a`` b`\n``\nc",
            [
                [0, 7],
                [9, 9],
            ],
            true,
            "a`` b\n\nc",
        ],
        [
            "a code span in a list item and the bare marker line below it",
            "- `a`` b`\n-\nc",
            [
                [3, 3],
                [11, 11],
            ],
            "`",
            [2, 9],
            "- `a`` b`\n-``\nc",
            [
                [2, 9],
                [12, 12],
            ],
            true,
            "- a`` b\n-\nc",
        ],
        [
            "stray backticks that would pair across a new code pair",
            "bc~`**```````__**~~~\n\nd ` e",
            [
                [7, 9],
                [21, 21],
            ],
            "`",
            null,
            "bc~`**`` ``````` ``__**~~~\n\nd ` e",
            [
                [6, 19],
                [27, 27],
            ],
            true,
            "bc~`**```````__**~~~\n````\nd ` e",
        ],
        [
            "a single cursor on a blank line",
            "a\n\nc",
            [[2, 2]],
            "`",
            null,
            "a\n``\nc",
            [[3, 3]],
            true,
            "a\n\nc",
        ],
        [
            "a code span that frees no run to close the pair",
            "`a` b\n\nc",
            [
                [1, 1],
                [6, 6],
            ],
            "`",
            [0, 3],
            "a b\n``\nc",
            [
                [0, 0],
                [5, 5],
            ],
            false,
            "`a` b\n\nc",
        ],
        [
            "two empty pairs around plain text",
            "a  a__\n\nc",
            [
                [2, 2],
                [7, 7],
            ],
            "`",
            null,
            "a `` a__\n``\nc",
            [
                [3, 3],
                [10, 10],
            ],
            true,
            "a  a__\n\nc",
        ],
    ])(
        "must toggle %s",
        (_name, document, ranges, style, match, expectedDoc, expectedRanges, activeAfter, doc2) => {
            expect.assertions(5);

            const [only] = ranges;
            const editor =
                ranges.length === 1 && only
                    ? getEditor(document, { anchor: only[0], head: only[1] })
                    : getMultiEditor(document, ranges);
            const found = checkBlock(editor, style);
            expect(found === null ? null : [found.from, found.to]).toEqual(match);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDoc);
            expect(editor.state.selection.ranges.map((r) => [r.from, r.to])).toEqual(
                expectedRanges,
            );
            expect(checkBlock(editor, style) !== null).toBe(activeAfter);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(doc2);
        },
    );
});

describe("empty pairs under long code blocks", () => {
    it.each<
        [
            name: string,
            document: string,
            at: number,
            style: string,
            pair: string,
            cursor: number,
            active: [number, number],
        ]
    >([
        [
            "a backtick fence of 2005 lines",
            "```\n" + "x\n".repeat(2005) + "```\n\n",
            4019,
            "**",
            "****",
            4021,
            [4019, 4023],
        ],
        [
            "a backtick fence of 2005 lines with a code pair",
            "```\n" + "x\n".repeat(2005) + "```\n\n",
            4019,
            "`",
            "``",
            4020,
            [4019, 4021],
        ],
        [
            "a tilde fence of 2005 lines",
            "~~~\n" + "x\n".repeat(2005) + "~~~\n\n",
            4019,
            "~~",
            "~~~~",
            4021,
            [4019, 4023],
        ],
        [
            "a fence of 1400 lines in a quote",
            "> ```\n" + "> x\n".repeat(1400) + "> ```\n>",
            5613,
            "**",
            "****",
            5615,
            [5613, 5617],
        ],
        [
            "a fence of 1400 lines in a list item",
            "- ```\n" + "  x\n".repeat(1400) + "  ```\n- ",
            5614,
            "**",
            "****",
            5616,
            [5614, 5618],
        ],
        [
            "a fence of 1995 lines, within reach",
            "```\n" + "x\n".repeat(1995) + "```\n\n",
            3999,
            "**",
            "****",
            4001,
            [3999, 4003],
        ],
        ["a short blank line between paragraphs", "a\n\nc", 2, "**", "****", 4, [2, 6]],
    ])("must insert the pair under %s", (_name, document, at, style, pair, cursor, active) => {
        expect.assertions(6);

        const editor = getEditor(document, { anchor: at });
        expect(checkBlock(editor, style)).toBeNull();

        toggleBlock(editor, style);
        expect(editor.state.doc.toString()).toBe(document.slice(0, at) + pair + document.slice(at));
        expect(editor.state.selection.ranges.map((r) => [r.from, r.to])).toEqual([
            [cursor, cursor],
        ]);
        const found = checkBlock(editor, style);
        expect(found === null ? null : [found.from, found.to]).toEqual(active);

        toggleBlock(editor, style);
        expect(editor.state.doc.toString()).toBe(document);
        expect(checkBlock(editor, style)).toBeNull();
    });

    it("must insert the pair on a trailing blank line after text", () => {
        expect.assertions(5);

        const document = "Some text\n\n";
        const editor = getEditor(document, { anchor: 11 });
        expect(checkBlock(editor, "*")).toBeNull();

        toggleBlock(editor, "*");
        expect(editor.state.doc.toString()).toBe("Some text\n\n**");
        expect(editor.state.selection.ranges.map((r) => [r.from, r.to])).toEqual([[12, 12]]);
        const found = checkBlock(editor, "*");
        expect(found === null ? null : [found.from, found.to]).toEqual([11, 13]);

        toggleBlock(editor, "*");
        expect(editor.state.doc.toString()).toBe(document);
    });
});

describe("blocks around the cursor before the parse", () => {
    // A tree "stopped at k": the parser's partial tree, as CodeMirror keeps it while it parses
    // in the background, with the wait for the parser made to fail. Applied again after every
    // dispatch, as a large document looks while the background parse hasn't reached the cursor.
    interface LanguageField {
        tree: ReturnType<typeof syntaxTree>;
        context: { isDone: () => boolean; work: () => boolean };
    }

    const stopTree = (editor: EditorView, stopAt: number) => {
        const field = editor.state.field(
            (Language as unknown as { state: StateField<LanguageField> }).state,
        );
        const parse = markdownLanguage.parser.startParse(editor.state.doc.toString());
        parse.stopAt(stopAt);
        let tree = parse.advance();
        while (!tree) {
            tree = parse.advance();
        }
        field.tree = tree;
        field.context.isDone = () => false;
        field.context.work = () => false;
    };

    const keepTreeStopped = (editor: EditorView, stopAt: number) => {
        const dispatch = editor.dispatch.bind(editor) as (...specs: unknown[]) => void;
        (editor as unknown as { dispatch: (...specs: unknown[]) => void }).dispatch = (
            ...specs: unknown[]
        ) => {
            dispatch(...specs);
            stopTree(editor, stopAt);
        };
        stopTree(editor, stopAt);
    };

    const filler = "Some filler text here.\n\n";
    const para = "para text\n\n";
    const italicLines = Array.from(
        { length: 400 },
        (_, index) => "line " + String(index) + " has *an italic\nspan* across lines and",
    ).join("\n");
    const italicDocument = filler.repeat(140) + italicLines + "\n\nafter";
    const hugeBlocks =
        "# \\)a\\~=`~-\n## éé]def*==\n\n|  | x<!-- c -->\\* | ~ |\n|---|---|---|\n|  |   | - |\n" +
        "| bc | http://x.y=!~ | . |\n<b>\\*  \n==  \n";
    const quoteDocument = (tail: string) => para.repeat(400) + "> " + "word ".repeat(1400) + tail;

    type Edit = [at: number, replaced: string, inserted: string];
    type Range = [number, number];

    const apply = (document: string, [at, replaced, inserted]: Edit) =>
        document.slice(0, at) + inserted + document.slice(at + replaced.length);

    it.each<
        [
            name: string,
            document: string,
            range: Range,
            stopAt: number,
            movedFrom: number | null,
            style: string,
            before: Range | null,
            result: Edit | null,
            selection: Range,
            active: Range | null,
            again: Edit | null,
        ]
    >([
        [
            "a blank line under a fence of 2005 lines",
            "```\n" + "x\n".repeat(2005) + "```\n\n",
            [4019, 4019],
            3,
            null,
            "**",
            null,
            [4019, "", "****"],
            [4021, 4021],
            [4019, 4023],
            null,
        ],
        [
            "a word under an indented code block",
            filler.repeat(122) + "    let a = 1;\n    let b = 2;\n    *ptr = a;\nwhere ptr* is set",
            [2974, 2974],
            2943,
            null,
            "*",
            null,
            [2972, "where", "*where*"],
            [2972, 2979],
            [2972, 2979],
            null,
        ],
        [
            "bold under an indented fence",
            filler.repeat(122) + "    ```js\n    let a = 1;\n    ```\n\nText **bold** here\n\nend",
            [2970, 2970],
            2938,
            null,
            "**",
            [2967, 2975],
            [2967, "**bold**", "bold"],
            [2968, 2968],
            null,
            null,
        ],
        [
            "bold in a list item's text indented four spaces",
            "1.  Step one\n\n" +
                "    Some explanation text that goes on for a while here.\n".repeat(80) +
                "\n    Then **bold** word.\n",
            [4587, 4587],
            4500,
            null,
            "**",
            [4584, 4592],
            [4584, "**bold**", "bold"],
            [4585, 4585],
            null,
            null,
        ],
        [
            "bold in a list item's text after a blank line",
            para.repeat(100000) + "1. a\n2.\n\n   **bold** text",
            [1100006, 1100006],
            1099995,
            null,
            "**",
            [1100012, 1100020],
            [1100012, "**bold**", "bold"],
            [1100006, 1100006],
            null,
            null,
        ],
        [
            "a span going on over lines, after the cursor moved toward the parse's end",
            italicDocument,
            [8393, 8393],
            3000,
            5375,
            "*",
            [8386, 8402],
            [8386, "*an italic\nspan*", "an italic\nspan"],
            [8392, 8392],
            null,
            [8386, "*an italic\nspan*", "an *italic*\nspan"],
        ],
        [
            "a span going on to the next line after a long line",
            filler.repeat(140) + "word ".repeat(1400) + " *starting\nends here* more\n\nafter",
            [10367, 10367],
            3000,
            null,
            "*",
            [10361, 10381],
            [10361, "*starting\nends here*", "starting\nends here"],
            [10366, 10366],
            null,
            [10370, "\nends here*", "*\nends here"],
        ],
        [
            "bold across two cells of a long table row",
            filler.repeat(140) +
                "| h1 | h2 |\n|---|---|\n| " +
                "word ".repeat(1400) +
                " **cell** | **two** |\n\nafter",
            [10385, 10403],
            3000,
            null,
            "**",
            [10385, 10393],
            [10385, "**cell** | **two**", "cell | two"],
            [10385, 10395],
            null,
            null,
        ],
        [
            "bold in a cell after a table row of 300000 characters",
            filler.repeat(140) +
                "| h1 | h2 |\n|---|---|\n| " +
                "word ".repeat(60000).trimEnd() +
                " **cell** | two |\n\nafter",
            [303393, 303393],
            3000,
            null,
            "**",
            [303384, 303392],
            [303384, "**cell**", "cell"],
            [303389, 303389],
            null,
            null,
        ],
        [
            "a cell and an italic inside a long line of a fenced block",
            para.repeat(400) +
                "```\n" +
                "word ".repeat(1400) +
                "x **cell** and *it* y\n```\n\nafter *x*",
            [11409, 11409],
            4397,
            null,
            "**",
            null,
            null,
            [11409, 11409],
            null,
            null,
        ],
        [
            "an italic going on to the next line of a quote after a long line",
            quoteDocument("x *it\n> more* x\n"),
            [11407, 11407],
            4397,
            null,
            "*",
            [11404, 11415],
            [11404, "*it\n> more*", "it\n> more"],
            [11406, 11406],
            null,
            [11407, "\n> more*", "*\n> more"],
        ],
        [
            "bold in a list item's text after a paragraph of 5200 characters",
            para.repeat(300) + "1.  a\n\n    " + "w ".repeat(2600) + "\n\n    more **x** y\n",
            [8523, 8523],
            3297,
            null,
            "**",
            [8522, 8527],
            [8522, "**x**", "x"],
            [8522, 8522],
            null,
            null,
        ],
        [
            "a table cell under headings and a hard break",
            para.repeat(100000) + hugeBlocks,
            [1100073, 1100073],
            1099995,
            null,
            "**",
            null,
            [1100072, "|", "**|**"],
            [1100072, 1100077],
            [1100072, 1100077],
            null,
        ],
        [
            "(unchanged) italic after the cursor moved back inside the kept parse",
            italicDocument,
            [8000, 8000],
            3000,
            8393,
            "*",
            null,
            [7997, "line", "*line*"],
            [7997, 8003],
            [7997, 8003],
            null,
        ],
        [
            "(unchanged) bold in a paragraph right after the parsed text",
            para.repeat(100000) + "Text **bold** here\n",
            [1100007, 1100007],
            1099995,
            null,
            "**",
            [1100005, 1100013],
            [1100005, "**bold**", "bold"],
            [1100005, 1100005],
            null,
            null,
        ],
        [
            "(unchanged) bold in the line after a long quote line",
            quoteDocument("x **cell** and *it* y\n> more *x*\n"),
            [11407, 11407],
            4397,
            null,
            "**",
            [11404, 11412],
            [11404, "**cell**", "cell"],
            [11405, 11405],
            null,
            null,
        ],
        [
            "(unchanged) bold in a paragraph after a long line",
            para.repeat(100000) + "word ".repeat(1400) + "x **cell** y\n",
            [1107005, 1107005],
            1099995,
            null,
            "**",
            [1107002, 1107010],
            [1107002, "**cell**", "cell"],
            [1107003, 1107003],
            null,
            null,
        ],
    ])(
        "must read %s as the complete tree does",
        (
            _name,
            document,
            range,
            stopAt,
            movedFrom,
            style,
            before,
            result,
            selection,
            active,
            again,
        ) => {
            expect.assertions(7);

            const editor = getEditor(
                document,
                movedFrom === null ? { anchor: range[0], head: range[1] } : { anchor: movedFrom },
            );
            keepTreeStopped(editor, stopAt);
            if (movedFrom !== null) {
                checkBlock(editor, style);
                editor.dispatch({ selection: { anchor: range[0], head: range[1] } });
            }
            const reach = editor.state.doc.lineAt(range[1]).to;
            expect(syntaxTree(editor.state).length).toBeLessThan(reach);

            const found = checkBlock(editor, style);
            expect(found === null ? null : [found.from, found.to]).toEqual(before);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(
                result === null ? document : apply(document, result),
            );
            expect(editor.state.selection.ranges.map((r) => [r.anchor, r.head])).toEqual([
                selection,
            ]);
            const after = checkBlock(editor, style);
            expect(after === null ? null : [after.from, after.to]).toEqual(active);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(
                again === null ? document : apply(document, again),
            );
            expect(editor.state.selection.ranges.length).toBe(1);
        },
    );

    it("must toggle two cursors 3 MB apart without one parse over the text between them", () => {
        expect.assertions(4);

        const document = "some text **bold** more text\n\n".repeat(100000) + "end word";
        let best = Infinity;
        let result = "";
        let ranges: number[][] = [];
        for (let run = 0; run < 3; run++) {
            const editor = getMultiEditor(document, [
                [2, 2],
                [3000006, 3000006],
            ]);
            keepTreeStopped(editor, 1000);
            const start = performance.now();
            toggleBlock(editor, "**");
            best = Math.min(best, performance.now() - start);
            result = editor.state.doc.toString();
            ranges = editor.state.selection.ranges.map((r) => [r.anchor, r.head]);
        }

        expect(best).toBeLessThan(100);
        expect(result.slice(0, 8)).toBe("**some**");
        expect(result.slice(3000008)).toBe("**word**");
        expect(ranges).toEqual([
            [0, 8],
            [3000008, 3000016],
        ]);
    });
});

describe("region parses with Lezer's parser", () => {
    // A tree "stopped at k": the parser's partial tree with the wait for the parser made to
    // fail, applied again after every dispatch, as a large document looks while the background
    // parse hasn't reached the cursor.
    interface LanguageField {
        tree: ReturnType<typeof syntaxTree>;
        context: { isDone: () => boolean; work: () => boolean };
    }

    const stopTree = (editor: EditorView, stopAt: number) => {
        const field = editor.state.field(
            (Language as unknown as { state: StateField<LanguageField> }).state,
        );
        const parse = markdownLanguage.parser.startParse(editor.state.doc.toString());
        parse.stopAt(stopAt);
        let tree = parse.advance();
        while (!tree) {
            tree = parse.advance();
        }
        field.tree = tree;
        field.context.isDone = () => false;
        field.context.work = () => false;
    };

    const keepTreeStopped = (editor: EditorView, stopAt: number) => {
        const dispatch = editor.dispatch.bind(editor) as (...specs: unknown[]) => void;
        (editor as unknown as { dispatch: (...specs: unknown[]) => void }).dispatch = (
            ...specs: unknown[]
        ) => {
            dispatch(...specs);
            stopTree(editor, stopAt);
        };
        stopTree(editor, stopAt);
    };

    const para = "para text\n\n";
    const tagLines = "<b>x</b> <i>y</i> *z*\n";
    const tagDocument = para.repeat(100000) + tagLines.repeat(2000);
    const divDocument = para.repeat(100000) + "<div>\n*a*\n</div>\n\nText *b*\n";

    type Edit = [at: number, replaced: string, inserted: string];
    type Range = [number, number];

    const apply = (document: string, [at, replaced, inserted]: Edit) =>
        document.slice(0, at) + inserted + document.slice(at + replaced.length);

    it.each<
        [
            name: string,
            document: string,
            cursor: number,
            stopAt: number,
            style: string,
            result: Edit | null,
            selection: Range,
            active: Range | null,
        ]
    >([
        [
            "a tag pair on a tag-dense line, single style",
            tagDocument,
            1122005,
            1099995,
            "*",
            [1122000, "<b>x</b>", "*<b>x</b>*"],
            [1122000, 1122010],
            [1122000, 1122010],
        ],
        [
            "a tag pair on a tag-dense line, doubled style",
            tagDocument,
            1122005,
            1099995,
            "**",
            [1122000, "<b>x</b>", "**<b>x</b>**"],
            [1122000, 1122012],
            [1122000, 1122012],
        ],
        [
            "a line inside an HTML block",
            divDocument,
            1100008,
            1099995,
            "*",
            null,
            [1100008, 1100008],
            null,
        ],
    ])(
        "must toggle %s as before with the tree stopped",
        (_name, document, cursor, stopAt, style, result, selection, active) => {
            expect.assertions(7);

            const editor = getEditor(document, { anchor: cursor });
            keepTreeStopped(editor, stopAt);
            expect(syntaxTree(editor.state).length).toBeLessThan(
                editor.state.doc.lineAt(cursor).to,
            );

            const found = checkBlock(editor, style);
            expect(found).toBeNull();

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(
                result === null ? document : apply(document, result),
            );
            expect(editor.state.selection.ranges.map((r) => [r.anchor, r.head])).toEqual([
                selection,
            ]);
            const after = checkBlock(editor, style);
            expect(after === null ? null : [after.from, after.to]).toEqual(active);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(document);
            expect(editor.state.selection.ranges.length).toBe(1);
        },
    );
});

describe("custom marker scans near the cursor", () => {
    const LIMIT_MS = 16;
    const line = "word ~a~ ==b== *c* word ~a~ ==b== *c* word ~a~ ==b== *c* word ~";
    const bigDocument = Array.from({ length: 16_000 }, () => line).join("\n");
    const timingLine = "word ~a~ ==b== *c* ".repeat(4).slice(0, 60);
    const timingDocument = Array.from({ length: 16_000 }, () => timingLine).join("\n");

    const replaced = (document: string, from: number, length: number, insert: string) =>
        document.slice(0, from) + insert + document.slice(from + length);

    it.each<
        [
            name: string,
            document: string,
            ranges: [number, number][],
            style: string,
            match: [number, number],
            expectedDoc: string,
            expectedSelection: [number, number][],
        ]
    >([
        [
            "a == pair in the middle of a 976 KB paragraph",
            bigDocument,
            [[488_011, 488_011]],
            "==",
            [488_009, 488_014],
            replaced(bigDocument, 488_009, 5, "b"),
            [[488_009, 488_009]],
        ],
        [
            "a ~ pair in the middle of a 976 KB paragraph",
            bigDocument,
            [[488_025, 488_025]],
            "~",
            [488_024, 488_027],
            replaced(bigDocument, 488_024, 3, "a"),
            [[488_024, 488_024]],
        ],
        [
            "a == pair in a short paragraph",
            "Some ==marked== text",
            [[8, 8]],
            "==",
            [5, 15],
            "Some marked text",
            [[6, 6]],
        ],
        ["a ~ pair in a short paragraph", "a ~b~ c", [[3, 3]], "~", [2, 5], "a b c", [[2, 2]]],
    ])(
        "must still read and toggle %s",
        (_name, document, ranges, style, match, expectedDoc, expectedSelection) => {
            expect.assertions(6);

            const [only] = ranges;
            const editor =
                ranges.length === 1 && only
                    ? getEditor(document, { anchor: only[0], head: only[1] })
                    : getMultiEditor(document, ranges);
            const found = checkBlock(editor, style);
            expect(found === null ? null : [found.from, found.to]).toEqual(match);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString() === expectedDoc).toBe(true);
            expect(editor.state.selection.ranges.map((r) => [r.anchor, r.head])).toEqual(
                expectedSelection,
            );
            expect(checkBlock(editor, style)).toBeNull();

            toggleBlock(editor, style);
            expect(editor.state.doc.toString() === document).toBe(true);
            expect(checkBlock(editor, style) === null).toBe(false);
        },
    );

    it.each<[name: string, style: string, cursor: number]>([
        ["==", "==", 488_011],
        ["~", "~", 488_025],
    ])("must read the %s state quickly in a 976 KB paragraph", (_name, style, start) => {
        expect.assertions(2);

        const editor = getEditor(timingDocument, { anchor: start });
        const first = checkBlock(editor, style);

        let best = Infinity;
        for (let round = 0; round < 3 && best >= LIMIT_MS; round++) {
            let slowest = 0;
            for (let edit = 0; edit < 6; edit++) {
                const cursor = editor.state.selection.main.head;
                editor.dispatch({
                    changes: { from: cursor, insert: "x" },
                    selection: { anchor: cursor + 1 },
                });
                const started = performance.now();
                checkBlock(editor, style);
                slowest = Math.max(slowest, performance.now() - started);
            }
            best = Math.min(best, slowest);
        }

        expect(first).not.toBeNull();
        expect(best).toBeLessThan(LIMIT_MS);
    });
});

describe("bold opening a later line", () => {
    type Row = [
        name: string,
        document: string,
        cursor: number,
        style: string,
        match: [number, number] | null,
        expectedDoc: string,
        expectedCursor: [number, number],
        activeAfter: [number, number] | null,
    ];

    it.each<Row>([
        [
            "a bold on the second line of a paragraph",
            "Intro line\n**Read the docs () first**",
            28,
            "*",
            null,
            "Intro line\n**Read the docs (**) first**",
            [29, 29],
            [28, 30],
        ],
        [
            "the empty pair in a bold on the second line",
            "Intro line\n**Read the docs (**) first**",
            29,
            "*",
            [28, 30],
            "Intro line\n**Read the docs () first**",
            [28, 28],
            null,
        ],
        [
            "a bold on the second line of a quote",
            "> Intro line\n> **Read the docs () first**",
            32,
            "*",
            null,
            "> Intro line\n> **Read the docs (**) first**",
            [33, 33],
            [32, 34],
        ],
        [
            "a bold on the second line of a list item",
            "- Intro line\n  **Read the docs () first**",
            32,
            "*",
            null,
            "- Intro line\n  **Read the docs (**) first**",
            [33, 33],
            [32, 34],
        ],
        [
            "an underscore bold on the second line",
            "x\n__a () b__",
            7,
            "_",
            null,
            "x\n__a (__) b__",
            [8, 8],
            [7, 9],
        ],
        [
            "a bold in a setext heading read as a table",
            "**a | b () c\n-|-\n===",
            9,
            "*",
            null,
            "**a | b () c\n-|-\n===",
            [9, 9],
            null,
        ],
        [
            "a bold in a quoted setext heading read as a table",
            "> **a | b () c\n> -|-\n> ===",
            11,
            "*",
            null,
            "> **a | b () c\n> -|-\n> ===",
            [11, 11],
            null,
        ],
        [
            "a table cell with a code span and a link",
            "| x[`` |  http://x.y** |\n|---|---|",
            9,
            "*",
            null,
            "| x[`` | ** http://x.y** |\n|---|---|",
            [10, 10],
            [9, 11],
        ],
        [
            "a table cell padding before a marker",
            "| Name |  x** |\n|---|---|",
            9,
            "*",
            null,
            "| Name | ** x** |\n|---|---|",
            [10, 10],
            [9, 11],
        ],
        [
            "a table cell padding before a link",
            "| a |  see http://x.y** |\n|---|---|",
            6,
            "*",
            null,
            "| a | ** see http://x.y** |\n|---|---|",
            [7, 7],
            [6, 8],
        ],
        [
            "a bold on the first line",
            "**Read the docs () first**",
            17,
            "*",
            null,
            "**Read the docs (**) first**",
            [18, 18],
            [17, 19],
        ],
        [
            "a bold after text on the second line",
            "Intro line\nok **a () b**",
            19,
            "*",
            null,
            "Intro line\nok **a (**) b**",
            [20, 20],
            [19, 21],
        ],
        ["an unclosed bold", "**a b () c", 7, "*", null, "**a b () c", [7, 7], null],
        [
            "a bold in a setext heading under a rule",
            "**a | b () c\n-|-\n---",
            9,
            "**",
            null,
            "**a | b (****) c\n-|-\n---",
            [11, 11],
            [9, 13],
        ],
        [
            "an empty table cell padding with text after",
            "| Name |  value |\n|---|---|",
            9,
            "*",
            null,
            "| Name | ** value |\n|---|---|",
            [10, 10],
            [9, 11],
        ],
        [
            "a table cell with a word",
            "| Name | value |\n|---|---|",
            9,
            "*",
            null,
            "| Name | *value* |\n|---|---|",
            [9, 16],
            [9, 16],
        ],
        [
            "an empty table cell",
            "| a |  |\n|---|---|",
            5,
            "**",
            null,
            "| a |****  |\n|---|---|",
            [7, 7],
            [5, 9],
        ],
    ])(
        "must toggle %s",
        (_name, document, cursor, style, match, expectedDoc, expectedCursor, activeAfter) => {
            expect.assertions(6);

            const editor = getEditor(document, { anchor: cursor });
            const found = checkBlock(editor, style);
            expect(found === null ? null : [found.from, found.to]).toEqual(match);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString() === expectedDoc).toBe(true);
            expect(editor.state.selection.ranges.map((r) => [r.anchor, r.head])).toEqual([
                expectedCursor,
            ]);
            const after = checkBlock(editor, style);
            expect(after === null ? null : [after.from, after.to]).toEqual(activeAfter);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString() === document).toBe(true);
            const again = checkBlock(editor, style);
            expect(again === null ? null : [again.from, again.to]).toEqual(match);
        },
    );
});

describe("table rows without a leading pipe", () => {
    it.each<
        [string, string, number, number, string, string, [number, number], [number, number] | null]
    >([
        [
            "the end of a body row with a trailing pipe",
            "Fruit | Count |\n------|-------|\nApple | 3 |",
            43,
            43,
            "**",
            "Fruit | Count |\n------|-------|\nApple | **3** |",
            [40, 45],
            [40, 45],
        ],
        [
            "the end of a header row with a trailing pipe",
            "Fruit | Count |\n------|-------|\nApple | 3 |",
            15,
            15,
            "**",
            "Fruit | **Count** |\n------|-------|\nApple | 3 |",
            [8, 17],
            [8, 17],
        ],
        [
            "the end of a body row with a trailing pipe in a quote",
            "> Fruit | Count |\n> ------|-------|\n> Apple | 3 |",
            49,
            49,
            "*",
            "> Fruit | Count |\n> ------|-------|\n> Apple | *3* |",
            [46, 49],
            [46, 49],
        ],
        [
            "the end of a body row with trailing spaces after the pipe",
            "a | b |\n--|--|\nc | d |  ",
            24,
            24,
            "`",
            "a | b |\n--|--|\nc | `d` |  ",
            [19, 22],
            [19, 22],
        ],
        [
            "a selection on a delimiter row under a header with an escaped backslash before a pipe",
            "| a \\\\| b |\n|---|---|\n| 1 | 2 |\n===",
            12,
            21,
            "~~",
            "| a \\\\| b |\n|---|---|\n| 1 | 2 |\n===",
            [12, 21],
            null,
        ],
        [
            "a cursor in the first cell of a header with an escaped backslash before a pipe",
            "| a \\\\| b |\n|---|---|\n| 1 | 2 |\n===",
            2,
            3,
            "*",
            "| a \\\\| b |\n|---|---|\n| 1 | 2 |\n===",
            [2, 3],
            null,
        ],
        [
            "the last cell of a row with a leading pipe",
            "| Fruit | Count |\n|---|---|\n| Apple | 3 |",
            17,
            17,
            "**",
            "| Fruit | **Count** |\n|---|---|\n| Apple | 3 |",
            [10, 19],
            [10, 19],
        ],
        [
            "the end of a row without pipes at its edges and a missing cell",
            "a | b\n--- | ---\n x | ",
            20,
            20,
            "**",
            "a | b\n--- | ---\n x |**** ",
            [22, 22],
            [20, 24],
        ],
        [
            "the end of a row with fewer cells than the header",
            "a | b |\n--|--|\nc |",
            18,
            18,
            "**",
            "a | b |\n--|--|\nc |****",
            [20, 20],
            [18, 22],
        ],
        [
            "a cell after an escaped pipe in a row with a leading pipe",
            "| a \\| b |\n|---|\n| 1 |\n===",
            19,
            20,
            "*",
            "| a \\| b |\n|---|\n| *1* |\n===",
            [19, 22],
            [19, 22],
        ],
    ])(
        "must toggle %s",
        (_name, document, anchor, head, style, expectedDoc, expectedSelection, activeAfter) => {
            expect.assertions(6);

            const editor = getEditor(document, { anchor, head });
            expect(checkBlock(editor, style)).toBeNull();

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDoc);
            expect(editor.state.selection.ranges.map((r) => [r.anchor, r.head])).toEqual([
                expectedSelection,
            ]);
            const after = checkBlock(editor, style);
            expect(after === null ? null : [after.from, after.to]).toEqual(activeAfter);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(document);
            expect(checkBlock(editor, style)).toBeNull();
        },
    );
});

describe("markers four columns into a continuation line", () => {
    it.each<
        [string, string, number, number, string, string, [number, number], [number, number], string]
    >([
        [
            "a selection over text after a quote sign",
            "The value must be\n    >= 5 to pass",
            22,
            26,
            "**",
            "The value must be\n    **>= 5** to pass",
            [22, 30],
            [22, 30],
            "The value must be\n    >= 5 to pass",
        ],
        [
            "a cursor in text after a quote sign",
            "The value must be\n    >= 5 to pass",
            22,
            22,
            "**",
            "The value must be\n    **>=** 5 to pass",
            [22, 28],
            [22, 28],
            "The value must be\n    >= 5 to pass",
        ],
        [
            "a selection after a quote sign in a quote",
            "> The value must be\n>     >= 5 to pass",
            26,
            30,
            "**",
            "> The value must be\n>     **>= 5** to pass",
            [26, 34],
            [26, 34],
            "> The value must be\n>     >= 5 to pass",
        ],
        [
            "a cursor before a lone backslash on a deep line",
            "para\n    \\\nmore",
            9,
            9,
            "~~",
            "para\n    ~~~~\\\nmore",
            [11, 11],
            [9, 13],
            "para\n    \\\nmore",
        ],
        [
            "a cursor before a lone backslash on a deep line in a quote",
            "> para\n>     \\\n> more",
            13,
            13,
            "~~",
            "> para\n>     ~~~~\\\n> more",
            [15, 15],
            [13, 17],
            "> para\n>     \\\n> more",
        ],
        [
            "a merge over a pair on a deep line's start",
            "**a** b\n    **>** c",
            0,
            19,
            "**",
            "**a b\n    > c**",
            [0, 15],
            [0, 15],
            "a b\n    > c",
        ],
        [
            "a quote sign after a list item's indentation",
            "1.  > a\n    > b",
            14,
            15,
            "**",
            "1.  > a\n    > **b**",
            [14, 19],
            [14, 19],
            "1.  > a\n    > b",
        ],
        [
            "a quote sign after a bullet item's indentation",
            "- > a\n  > b",
            10,
            11,
            "**",
            "- > a\n  > **b**",
            [10, 15],
            [10, 15],
            "- > a\n  > b",
        ],
        [
            "a cursor before a lone backslash three columns in",
            "para\n   \\\nmore",
            8,
            8,
            "~~",
            "~~para\n   \\\nmore~~",
            [0, 18],
            [0, 18],
            "para\n   \\\nmore",
        ],
        [
            "a cursor before a lone backslash in a list item",
            "1.  a\n    \\\nmore",
            10,
            10,
            "~~",
            "1.  ~~a\n    \\\nmore~~",
            [4, 20],
            [4, 20],
            "1.  a\n    \\\nmore",
        ],
    ])(
        "must toggle %s",
        (
            _name,
            document,
            anchor,
            head,
            style,
            expectedDoc,
            expectedSelection,
            activeAfter,
            expectedSecond,
        ) => {
            expect.assertions(6);

            const editor = getEditor(document, { anchor, head });
            expect(checkBlock(editor, style)).toBeNull();

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDoc);
            expect(editor.state.selection.ranges.map((r) => [r.anchor, r.head])).toEqual([
                expectedSelection,
            ]);
            const after = checkBlock(editor, style);
            expect(after === null ? null : [after.from, after.to]).toEqual(activeAfter);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedSecond);
            expect(editor.state.selection.ranges.length).toBe(1);
        },
    );
});

describe("empty pairs that would make a thematic break", () => {
    it.each<
        [string, string, number, string, string, [number, number], [number, number] | null, string]
    >([
        ["Italic after two stars", "** ", 3, "*", "** ", [3, 3], null, "** "],
        ["Bold after two stars", "** ", 3, "**", "** ", [3, 3], null, "** "],
        ["Italic after two underscores", "__ ", 3, "_", "__ ", [3, 3], null, "__ "],
        [
            "Italic after two stars on a paragraph's next line",
            "Some text\n** ",
            13,
            "*",
            "Some text\n** ",
            [13, 13],
            null,
            "Some text\n** ",
        ],
        ["Italic after two stars in a list item", "- ** ", 5, "*", "- ** ", [5, 5], null, "- ** "],
        ["Italic after two stars in a quote", "> ** ", 5, "*", "> ** ", [5, 5], null, "> ** "],
        [
            "Italic on a line indented past the paragraph's text",
            "x\n    ** ",
            9,
            "*",
            "x\n    ** **",
            [10, 10],
            [9, 11],
            "x\n    ** ",
        ],
        ["underscores after two stars", "** ", 3, "_", "** __", [4, 4], [3, 5], "** "],
        ["Bold after a single star", "* ", 2, "**", "* ****", [4, 4], [2, 6], "* "],
        ["Bold in an empty document", "", 0, "**", "****", [2, 2], [0, 4], ""],
    ])(
        "must toggle %s",
        (
            _name,
            document,
            cursor,
            style,
            expectedDoc,
            expectedSelection,
            activeAfter,
            expectedSecond,
        ) => {
            expect.assertions(6);

            const editor = getEditor(document, { anchor: cursor, head: cursor });
            expect(checkBlock(editor, style)).toBeNull();

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDoc);
            expect(editor.state.selection.ranges.map((r) => [r.anchor, r.head])).toEqual([
                expectedSelection,
            ]);
            const after = checkBlock(editor, style);
            expect(after === null ? null : [after.from, after.to]).toEqual(activeAfter);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedSecond);
            expect(editor.state.selection.ranges.length).toBe(1);
        },
    );
});

describe("star runs split between marks", () => {
    type Span = [number, number] | null;

    it.each<[string, string, number, string, Span, string, number, Span, string]>([
        [
            "Bold with the cursor in a run whose other run splits to an italic",
            "(****( x(*=****=",
            3,
            "**",
            [2, 13],
            "(*( x(=**=",
            2,
            null,
            "**(*(** x(=**=",
        ],
        [
            "Italic with the cursor in the same run",
            "(****( x(*=****=",
            3,
            "*",
            [1, 14],
            "(***( x(*=***=",
            2,
            [3, 9],
            "(**( x(=***=",
        ],
        [
            "Italic inside the empty pair of a bold",
            "**a (**) b**",
            6,
            "*",
            [5, 7],
            "**a () b**",
            5,
            null,
            "**a (**) b**",
        ],
        [
            "Italic at an empty spot inside a bold",
            "**a () b**",
            5,
            "*",
            null,
            "**a (**) b**",
            6,
            [5, 7],
            "**a () b**",
        ],
        [
            "Bold around a nested bold in brackets",
            "(**(a)**)",
            3,
            "**",
            [1, 8],
            "((a))",
            1,
            null,
            "**((a))**",
        ],
        [
            "Italic in the empty pair inside a bold italic",
            "***a (**) b***",
            7,
            "*",
            [6, 8],
            "***a () b***",
            6,
            [0, 12],
            "**a () b**",
        ],
    ])(
        "must toggle %s",
        (
            _name,
            document,
            cursor,
            style,
            checkedBefore,
            expectedDoc,
            expectedCursor,
            activeAfter,
            expectedSecond,
        ) => {
            expect.assertions(6);

            const editor = getEditor(document, { anchor: cursor, head: cursor });
            const before = checkBlock(editor, style);
            expect(before === null ? null : [before.from, before.to]).toEqual(checkedBefore);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDoc);
            expect(editor.state.selection.ranges.map((r) => [r.anchor, r.head])).toEqual([
                [expectedCursor, expectedCursor],
            ]);
            const after = checkBlock(editor, style);
            expect(after === null ? null : [after.from, after.to]).toEqual(activeAfter);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedSecond);
            expect(editor.state.selection.ranges.length).toBe(1);
        },
    );
});

describe("escapes that round-trip", () => {
    type Span = [number, number] | null;

    it.each<
        [string, string, [number, number][], string, Span, string, [number, number][], Span, string]
    >([
        [
            "Code on a word before a stray backtick pair",
            "`a``b",
            [[0, 2]],
            "`",
            null,
            "``` `a``b ```",
            [[0, 13]],
            [0, 13],
            "`a``b",
        ],
        [
            "Code on a cursor next to a stray backtick pair",
            "`a``b",
            [[1, 1]],
            "`",
            null,
            "``` `a``b ```",
            [[0, 13]],
            [0, 13],
            "`a``b",
        ],
        [
            "Code on a word after a stray backtick pair",
            "x `a``",
            [[2, 4]],
            "`",
            null,
            "x ``` `a`` ```",
            [[2, 14]],
            [2, 14],
            "x `a``",
        ],
        [
            "Bold at a cursor after an underscore run inside an italic",
            "___c_.<b>=_!",
            [[8, 8]],
            "__",
            null,
            "___c_.<b>=_!",
            [[8, 8]],
            null,
            "___c_.<b>=_!",
        ],
        [
            "Bold in an autolink with an underscore run",
            "http://x.y__-http://x.y</b>",
            [[12, 12]],
            "__",
            null,
            "http://x.y__-http://x.y</b>",
            [[12, 12]],
            null,
            "http://x.y__-http://x.y</b>",
        ],
        [
            "Italic with ten ranges that each get their own pair",
            "](u)!**😀==x __.*.-)`` .2****😀**!</b>__",
            [
                [0, 0],
                [3, 3],
                [9, 12],
                [14, 16],
                [19, 19],
                [20, 20],
                [26, 29],
                [32, 32],
                [34, 35],
                [37, 40],
            ],
            "*",
            null,
            "](*u*)!***😀==x* __..-)`` .2***😀**!*</b>__*",
            [
                [0, 0],
                [2, 5],
                [9, 16],
                [18, 20],
                [22, 22],
                [23, 23],
                [28, 31],
                [34, 34],
                [36, 44],
            ],
            null,
            "*](u)!**😀==x __..-)`` .2**😀\\**!</b>__",
        ],
        [
            "Italic on a star between two digits",
            "2*3",
            [[1, 2]],
            "*",
            null,
            "*2\\*3*",
            [[0, 6]],
            [0, 6],
            "2\\*3",
        ],
        [
            "a configured = before a word",
            "=a",
            [[1, 2]],
            "==",
            null,
            "\\===a==",
            [[2, 7]],
            [2, 7],
            "\\=a",
        ],
        [
            "a configured ~ before a word",
            "a ~b",
            [[3, 4]],
            "~",
            null,
            "a \\~~b~",
            [[4, 7]],
            [4, 7],
            "a \\~b",
        ],
        [
            "Code on a finished code span",
            "Use `code` here",
            [[4, 10]],
            "`",
            [4, 10],
            "Use code here",
            [[4, 8]],
            null,
            "Use `code` here",
        ],
    ])(
        "must toggle %s so that it reads and restores",
        (
            _name,
            document,
            ranges,
            style,
            checkedBefore,
            expectedDocument,
            expectedRanges,
            activeAfter,
            expectedAgain,
        ) => {
            expect.assertions(5);

            const [first] = ranges;
            const editor =
                ranges.length === 1 && first
                    ? getEditor(document, { anchor: first[0], head: first[1] })
                    : getMultiEditor(document, ranges);
            const before = checkBlock(editor, style);
            expect(before === null ? null : [before.from, before.to]).toEqual(checkedBefore);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDocument);
            expect(editor.state.selection.ranges.map((r) => [r.anchor, r.head])).toEqual(
                expectedRanges,
            );
            const after = checkBlock(editor, style);
            expect(after === null ? null : [after.from, after.to]).toEqual(activeAfter);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedAgain);
        },
    );
});

describe("merged groups that can't read", () => {
    type Span = [number, number] | null;

    it.each<[string, string, [number, number][], string, string, [number, number][], Span]>([
        [
            "Bold on a cursor, a selection and a cursor where the result would not read",
            "g)_`f) ***)*((f*",
            [
                [0, 0],
                [0, 11],
                [16, 16],
            ],
            "**",
            "g)_`f) ***)*((f*",
            [
                [0, 0],
                [0, 11],
                [16, 16],
            ],
            null,
        ],
        [
            "Bold on a backwards selection and a selection that merge into a result that would not read",
            ")***g==cdf_cd*x*\\\\",
            [
                [6, 4],
                [6, 14],
            ],
            "**",
            ")***g==cdf_cd*x*\\\\",
            [
                [6, 4],
                [6, 14],
            ],
            null,
        ],
        [
            "a configured ~ on two backwards-reaching ranges where the result would not read",
            "\\1a`2\\b~ba (>`_",
            [
                [3, 3],
                [14, 3],
            ],
            "~",
            "\\1a`2\\b~ba (>`_",
            [
                [3, 3],
                [14, 3],
            ],
            null,
        ],
        [
            "a configured ~ on two touching ranges where the result would not read",
            "=`->2~`(())` )",
            [
                [0, 1],
                [1, 14],
            ],
            "~",
            "=`->2~`(())` )",
            [
                [0, 1],
                [1, 14],
            ],
            null,
        ],
    ])(
        "must insert nothing for %s",
        (_name, document, ranges, style, expectedDocument, expectedRanges, activeAfter) => {
            expect.assertions(5);

            const editor = getMultiEditor(document, ranges);
            expect(checkBlock(editor, style)).toBeNull();

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDocument);
            expect(editor.state.selection.ranges.map((r) => [r.anchor, r.head])).toEqual(
                expectedRanges,
            );
            const after = checkBlock(editor, style);
            expect(after === null ? null : [after.from, after.to]).toEqual(activeAfter);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(document);
        },
    );

    it.each<[string, string, [number, number][], string, string, [number, number][], Span]>([
        [
            "Bold on four ranges whose merged group reads and restores",
            "*`2-*-2*a\\(*",
            [
                [2, 2],
                [3, 4],
                [11, 6],
                [12, 12],
            ],
            "**",
            "*`**2-***-**2*a\\(***",
            [
                [2, 8],
                [10, 20],
            ],
            [2, 8],
        ],
        [
            "Bold on a cursor and a selection that merge",
            "x ab cd",
            [
                [2, 2],
                [2, 4],
            ],
            "**",
            "x **ab** cd",
            [[2, 8]],
            [2, 8],
        ],
        [
            "Bold on two cursors in separate words",
            "one two three",
            [
                [1, 1],
                [9, 9],
            ],
            "**",
            "**one** two **three**",
            [
                [0, 7],
                [12, 21],
            ],
            [0, 7],
        ],
    ])(
        "must keep the new pairs for %s",
        (_name, document, ranges, style, expectedDocument, expectedRanges, activeAfter) => {
            expect.assertions(5);

            const editor = getMultiEditor(document, ranges);
            expect(checkBlock(editor, style)).toBeNull();

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDocument);
            expect(editor.state.selection.ranges.map((r) => [r.anchor, r.head])).toEqual(
                expectedRanges,
            );
            const after = checkBlock(editor, style);
            expect(after === null ? null : [after.from, after.to]).toEqual(activeAfter);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(document);
        },
    );
});

describe("selections over an empty pair and a backslash", () => {
    it.each<
        [
            string,
            string,
            number,
            number,
            string,
            [number, number] | null,
            string,
            [number, number],
            [number, number] | null,
        ]
    >([
        [
            "Italic on a selection from a backslash line across a blank line",
            "x \\\n\na",
            2,
            6,
            "_",
            null,
            "x \\\n\n_a_",
            [2, 8],
            [5, 8],
        ],
        [
            "Bold on a selection from a backslash line across a blank line",
            "x \\\n\na",
            2,
            6,
            "**",
            null,
            "x \\\n\n**a**",
            [2, 10],
            [5, 10],
        ],
        [
            "Code on a selection from a backslash line across a blank line",
            "x \\\n\na",
            2,
            6,
            "`",
            null,
            "x \\\n\n`a`",
            [2, 8],
            [5, 8],
        ],
        [
            "Italic on a cursor before a lone backslash",
            "x \\",
            2,
            2,
            "_",
            null,
            "x __\\",
            [3, 3],
            [2, 4],
        ],
        [
            "Bold on a selection over a word with a backslash inside",
            "a\\b",
            0,
            3,
            "**",
            null,
            "**a\\b**",
            [0, 7],
            [0, 7],
        ],
    ])(
        "must read the result of %s",
        (
            _name,
            document,
            anchor,
            head,
            style,
            activeBefore,
            expectedDocument,
            expectedRange,
            activeAfter,
        ) => {
            expect.assertions(6);

            const editor = getEditor(document, { anchor, head });
            const before = checkBlock(editor, style);
            expect(before === null ? null : [before.from, before.to]).toEqual(activeBefore);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDocument);
            const range = editor.state.selection.main;
            expect([range.anchor, range.head]).toEqual(expectedRange);
            const after = checkBlock(editor, style);
            expect(after === null ? null : [after.from, after.to]).toEqual(activeAfter);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(document);
            expect(activeBefore).toBeNull();
        },
    );

    it.each<
        [string, string, number, number, string, [number, number], string, [number, number], string]
    >([
        [
            "Italic on a cursor in an empty pair before a lone backslash",
            "x __\\",
            3,
            3,
            "_",
            [2, 4],
            "x \\",
            [2, 2],
            "x __\\",
        ],
        [
            "Italic on a selection over an empty pair, a backslash and a blank line",
            "x __\\\n\n_a_",
            3,
            10,
            "_",
            [2, 4],
            "x \\\n\na",
            [2, 6],
            "x \\\n\n_a_",
        ],
    ])(
        "must remove the pair for %s",
        (
            _name,
            document,
            anchor,
            head,
            style,
            activeBefore,
            expectedDocument,
            expectedRange,
            again,
        ) => {
            expect.assertions(6);

            const editor = getEditor(document, { anchor, head });
            const before = checkBlock(editor, style);
            expect(before === null ? null : [before.from, before.to]).toEqual(activeBefore);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDocument);
            const range = editor.state.selection.main;
            expect([range.anchor, range.head]).toEqual(expectedRange);
            expect(checkBlock(editor, style)).toBeNull();

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(again);
            expect(before).not.toBeNull();
        },
    );
});

describe("custom marker closers in italics", () => {
    it.each<
        [
            string,
            string,
            number,
            number,
            string,
            [number, number] | null,
            string,
            [number, number],
            [number, number] | null,
            string,
        ]
    >([
        [
            "a custom closer between two underscores",
            "&amp;\\~~~==  \n____~~_**",
            0,
            7,
            "~",
            null,
            "~&amp;\\~==  \n____~_**",
            [0, 18],
            [0, 18],
            "&amp;\\~==  \n_____**",
        ],
        [
            "a custom pair before an italic",
            "~a~ _b_",
            1,
            1,
            "~",
            [0, 3],
            "a _b_",
            [0, 0],
            null,
            "~a~ _b_",
        ],
        [
            "a custom pair inside an italic",
            "*~a~*",
            2,
            2,
            "~",
            [1, 4],
            "*a*",
            [1, 1],
            null,
            "*~a~*",
        ],
    ])(
        "must remove only the custom pair for %s",
        (
            _name,
            document,
            anchor,
            head,
            style,
            activeBefore,
            expectedDocument,
            expectedRange,
            activeAfter,
            secondDocument,
        ) => {
            expect.assertions(5);

            const editor = getEditor(document, { anchor, head });
            const before = checkBlock(editor, style);
            expect(before === null ? null : [before.from, before.to]).toEqual(activeBefore);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDocument);
            const range = editor.state.selection.main;
            expect([range.anchor, range.head]).toEqual(expectedRange);
            const after = checkBlock(editor, style);
            expect(after === null ? null : [after.from, after.to]).toEqual(activeAfter);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(secondDocument);
        },
    );
});

describe("no-break space lines", () => {
    it.each<[string, string, number, string, number, [number, number]]>([
        [
            "an empty line above a line of a no-break space and stray backticks",
            "\n       \n \\~_``  \n]",
            0,
            "````\n       \n \\~_``  \n]",
            2,
            [0, 4],
        ],
        [
            "an empty line above a no-break space line and a code span opener",
            "\n \nsome ``code",
            0,
            "````\n \nsome ``code",
            2,
            [0, 4],
        ],
        [
            "an empty line above a line of plain spaces",
            "\n    \n \\~_``  \n]",
            0,
            "``\n    \n \\~_``  \n]",
            1,
            [0, 2],
        ],
        ["an empty line between two lines of text", "a\n\nc", 2, "a\n``\nc", 3, [2, 4]],
    ])(
        "must toggle Code on %s and restore it",
        (_name, document, cursor, expectedDoc, expectedCursor, active) => {
            expect.assertions(6);

            const editor = getEditor(document, { anchor: cursor, head: cursor });
            expect(checkBlock(editor, "`")).toBeNull();

            toggleBlock(editor, "`");
            expect(editor.state.doc.toString()).toBe(expectedDoc);
            expect(editor.state.selection.ranges.map((r) => [r.anchor, r.head])).toEqual([
                [expectedCursor, expectedCursor],
            ]);
            const after = checkBlock(editor, "`");
            expect(after === null ? null : [after.from, after.to]).toEqual(active);

            toggleBlock(editor, "`");
            expect(editor.state.doc.toString()).toBe(document);
            expect(editor.state.selection.ranges.length).toBe(1);
        },
    );
});

describe("partial trees read as far as their parse got", () => {
    const QUOTE = "> quote line text\n".repeat(300);
    const LIST = "- list item text\n".repeat(300);
    const PARAS = "para text\n\n".repeat(400);

    it.each<
        [
            string,
            string,
            [number, number][],
            string,
            [number, number] | null,
            number,
            string,
            string,
            [number, number][],
            [number, number] | null,
        ]
    >([
        [
            "italic in a heading on the last line of a long quote",
            QUOTE + "> # *h* and *i*",
            [[5413, 5413]],
            "*",
            [5412, 5415],
            5412,
            "*i*",
            "i",
            [[5412, 5412]],
            null,
        ],
        [
            "italic in a nested quote after a long quote",
            QUOTE + ">> a *it* b",
            [[5407, 5407]],
            "*",
            [5405, 5409],
            5405,
            "*it*",
            "it",
            [[5406, 5406]],
            null,
        ],
        [
            "bold in a list item inside a quote after a long first line",
            "> " + "word ".repeat(700) + "\n> - **bold** item\n",
            [[3511, 3511]],
            "**",
            [3507, 3515],
            3507,
            "**bold**",
            "bold",
            [[3509, 3509]],
            null,
        ],
        [
            "italic over a word and a quoted list line with two ranges",
            PARAS + "main word\n\n1.  > first line\n    > second line\n",
            [
                [4405, 4405],
                [4417, 4434],
            ],
            "*",
            null,
            4405,
            "word\n\n1.  > first line",
            "*word*\n\n1.  > *first line*",
            [
                [4405, 4411],
                [4419, 4431],
            ],
            [4405, 4411],
        ],
        [
            "plain text on the last line of a long quote",
            QUOTE + "> just words",
            [[5408, 5408]],
            "*",
            null,
            5407,
            "words",
            "*words*",
            [[5407, 5414]],
            [5407, 5414],
        ],
        [
            "bold on the last line of a long quote",
            QUOTE + "> a **bold** b",
            [[5408, 5408]],
            "**",
            [5404, 5412],
            5404,
            "**bold**",
            "bold",
            [[5406, 5406]],
            null,
        ],
        [
            "italic on the last item of a long list",
            LIST + "- a *it* b",
            [[5107, 5107]],
            "*",
            [5104, 5108],
            5104,
            "*it*",
            "it",
            [[5106, 5106]],
            null,
        ],
        [
            "plain text in a quoted list item after many paragraphs",
            PARAS + "1.  > first line\n    > second line\n",
            [[4425, 4425]],
            "*",
            null,
            4423,
            "second",
            "*second*",
            [[4423, 4431]],
            [4423, 4431],
        ],
    ])(
        "must toggle %s and restore it",
        (
            _name,
            document,
            ranges,
            style,
            before,
            at,
            oldText,
            newText,
            afterRanges,
            activeAfter,
        ) => {
            expect.assertions(afterRanges.length + 5);

            const editor = getMultiEditor(document, ranges);
            const read = checkBlock(editor, style);
            expect(read === null ? null : [read.from, read.to]).toEqual(before);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(
                document.slice(0, at) + newText + document.slice(at + oldText.length),
            );
            const got = editor.state.selection.ranges.map((r) => [r.anchor, r.head]);
            expect(got.length).toBe(afterRanges.length);
            afterRanges.forEach((range, index) => {
                expect(got[index]).toEqual(range);
            });
            const after = checkBlock(editor, style);
            expect(after === null ? null : [after.from, after.to]).toEqual(activeAfter);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(document);
        },
    );
});

describe("waiting for a list item's text below its marker", () => {
    const PARAS = "para text\n\n".repeat(400);

    it.each<
        [
            string,
            string,
            [number, number],
            string,
            [number, number] | null,
            number,
            string,
            string,
            [number, number],
            [number, number] | null,
        ]
    >([
        [
            "bold text below a bullet marker",
            PARAS + "- \n  **word**\n",
            [4402, 4402],
            "**",
            [4405, 4413],
            4405,
            "**word**",
            "word",
            [4402, 4402],
            null,
        ],
        [
            "plain text below a bullet marker",
            PARAS + "- \n  word\n",
            [4402, 4402],
            "**",
            null,
            4405,
            "word",
            "**word**",
            [4405, 4413],
            [4405, 4413],
        ],
        [
            "italic text below an ordered marker",
            PARAS + "1. \n   *word*\n",
            [4403, 4403],
            "*",
            [4407, 4413],
            4407,
            "*word*",
            "word",
            [4403, 4403],
            null,
        ],
        [
            "strikethrough text below a quoted bullet marker",
            PARAS + "> - \n>   ~~word~~\n",
            [4404, 4404],
            "~~",
            [4409, 4417],
            4409,
            "~~word~~",
            "word",
            [4404, 4404],
            null,
        ],
        [
            "bold text below an empty nested item",
            PARAS + "-\n  -\n  **text**\n",
            [4401, 4401],
            "**",
            [4408, 4416],
            4408,
            "**text**",
            "text",
            [4401, 4401],
            null,
        ],
        [
            "italic in a setext heading line (unchanged)",
            PARAS + "a *b*\n===\n",
            [4403, 4403],
            "*",
            [4402, 4405],
            4402,
            "*b*",
            "b",
            [4402, 4402],
            null,
        ],
        [
            "bold on the marker line of an item (unchanged)",
            PARAS + "- **word**\n",
            [4405, 4405],
            "**",
            [4402, 4410],
            4402,
            "**word**",
            "word",
            [4403, 4403],
            null,
        ],
        [
            "bold in the second item of a list (unchanged)",
            PARAS + "- one\n- **two**\n",
            [4410, 4410],
            "**",
            [4408, 4415],
            4408,
            "**two**",
            "two",
            [4408, 4408],
            null,
        ],
    ])(
        "must toggle %s and restore it",
        (
            _name,
            document,
            [anchor, head],
            style,
            before,
            at,
            oldText,
            newText,
            afterRange,
            activeAfter,
        ) => {
            expect.assertions(6);

            const editor = getEditor(document, { anchor, head });
            const read = checkBlock(editor, style);
            expect(read === null ? null : [read.from, read.to]).toEqual(before);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(
                document.slice(0, at) + newText + document.slice(at + oldText.length),
            );
            const range = editor.state.selection.main;
            expect([range.anchor, range.head]).toEqual(afterRange);
            const after = checkBlock(editor, style);
            expect(after === null ? null : [after.from, after.to]).toEqual(activeAfter);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(document);
            expect(editor.state.selection.ranges.length).toBe(1);
        },
    );
});

describe("large selections a toggle styled", () => {
    const notes = (wrap: string) =>
        Array.from(
            { length: 8000 },
            (_, i) => wrap + "Meeting note " + i + ": call the supplier about the order." + wrap,
        ).join("\n\n");
    const NOTES = notes("");

    it.each<[string, string, [number, number], string, string, [number, number], [number, number]]>(
        [
            [
                "bold over every note of a 440 KB document",
                NOTES,
                [0, 438888],
                "**",
                notes("**"),
                [0, 470888],
                [0, 54],
            ],
            [
                "italic over every note of a 440 KB document",
                NOTES,
                [0, 438888],
                "*",
                notes("*"),
                [0, 454888],
                [0, 52],
            ],
            [
                "strikethrough over every note of a 440 KB document",
                NOTES,
                [0, 438888],
                "~~",
                notes("~~"),
                [0, 470888],
                [0, 54],
            ],
            [
                "bold over three short paragraphs (unchanged)",
                "one\n\ntwo\n\nthree",
                [0, 14],
                "**",
                "**one**\n\n**two**\n\n**three**",
                [0, 27],
                [0, 7],
            ],
            [
                "bold over 2000 short paragraphs (unchanged)",
                "word\n\n".repeat(2000).trimEnd(),
                [0, 11998],
                "**",
                "**word**\n\n".repeat(2000).trimEnd(),
                [0, 19998],
                [0, 8],
            ],
        ],
    )(
        "must read %s as styled after the click and restore it",
        (_name, document, [anchor, head], style, result, afterRange, activeAfter) => {
            expect.assertions(6);

            const editor = getEditor(document, { anchor, head });
            expect(checkBlock(editor, style)).toBeNull();

            toggleBlock(editor, style);
            expect(editor.state.doc.toString() === result).toBe(true);
            const range = editor.state.selection.main;
            expect([range.anchor, range.head]).toEqual(afterRange);
            const after = checkBlock(editor, style);
            expect(after === null ? null : [after.from, after.to]).toEqual(activeAfter);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString() === document).toBe(true);
            expect(editor.state.selection.ranges.length).toBe(1);
        },
    );
});

describe("block syntax a removal uncovers", () => {
    type Range = [number, number];

    it.each<[string, string, Range, string, Range, string, Range, string]>([
        [
            "a numbered title",
            "**1. Introduction**",
            [6, 6],
            "**",
            [0, 19],
            "1\\. Introduction",
            [5, 5],
            "1\\. **Introduction**",
        ],
        [
            "a numbered heading between paragraphs",
            "Chapters\n\n**2. Methods**\n\nWe measured it.",
            [14, 14],
            "**",
            [10, 24],
            "Chapters\n\n2\\. Methods\n\nWe measured it.",
            [13, 13],
            "Chapters\n\n**2\\.** Methods\n\nWe measured it.",
        ],
        [
            "a fence opener",
            "*```js*\n\nmore text",
            [3, 3],
            "*",
            [0, 7],
            "\\```js\n\nmore text",
            [3, 3],
            "*\\```js*\n\nmore text",
        ],
        ["a quote mark", "_> quoted_", [4, 4], "_", [0, 10], "\\> quoted", [4, 4], "\\> _quoted_"],
        [
            "a heading mark",
            "*# not a heading*",
            [5, 5],
            "*",
            [0, 17],
            "\\# not a heading",
            [5, 5],
            "\\# *not* a heading",
        ],
        [
            "two numbered paragraphs",
            "**1. one**\n\n**2. two**",
            [0, 21],
            "**",
            [0, 10],
            "1\\. one\n\n2\\. two",
            [0, 16],
            "**1\\. one**\n\n**2\\. two**",
        ],
    ])(
        "must escape the block syntax that removing the style uncovers in %s",
        (
            _name,
            document,
            [anchor, head],
            style,
            active,
            expectedDocument,
            expectedSelection,
            again,
        ) => {
            expect.assertions(5);

            const editor = getEditor(document, { anchor, head });
            const before = checkBlock(editor, style);
            expect(before === null ? null : [before.from, before.to]).toEqual(active);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDocument);
            expect([editor.state.selection.main.anchor, editor.state.selection.main.head]).toEqual(
                expectedSelection,
            );
            expect(checkBlock(editor, style)).toBeNull();

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(again);
        },
    );

    it.each<[string, string, Range, string, Range, string, Range, string]>([
        [
            "a plain title",
            "**Introduction**",
            [6, 6],
            "**",
            [0, 16],
            "Introduction",
            [4, 4],
            "**Introduction**",
        ],
        [
            "a year with no dot after it",
            "**2026 plans**",
            [6, 6],
            "**",
            [0, 14],
            "2026 plans",
            [4, 4],
            "**2026** plans",
        ],
        [
            "a heading's text",
            "# **Title**",
            [5, 5],
            "**",
            [2, 11],
            "# Title",
            [3, 3],
            "# **Title**",
        ],
        [
            "a number on a paragraph's continuation line",
            "Steps to take\n**2. then this**",
            [20, 20],
            "**",
            [14, 30],
            "Steps to take\n2. then this",
            [18, 18],
            "Steps to take\n2. **then** this",
        ],
    ])(
        "must add no escape where removing the style uncovers no block syntax in %s",
        (
            _name,
            document,
            [anchor, head],
            style,
            active,
            expectedDocument,
            expectedSelection,
            again,
        ) => {
            expect.assertions(5);

            const editor = getEditor(document, { anchor, head });
            const before = checkBlock(editor, style);
            expect(before === null ? null : [before.from, before.to]).toEqual(active);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDocument);
            expect([editor.state.selection.main.anchor, editor.state.selection.main.head]).toEqual(
                expectedSelection,
            );
            expect(checkBlock(editor, style)).toBeNull();

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(again);
        },
    );
});

describe("empty headings with a closing sequence", () => {
    type Range = [number, number];
    type Span = Range | null;

    it.each<[string, string, Range, string, Span, string, Range, Span, string]>([
        [
            "Bold in an empty heading",
            "#  #",
            [2, 2],
            "**",
            null,
            "# **** #",
            [4, 4],
            [2, 6],
            "#  #",
        ],
        [
            "Bold in an empty level 2 heading between paragraphs",
            "Notes\n\n##  ##\n\nmore",
            [10, 10],
            "**",
            null,
            "Notes\n\n## **** ##\n\nmore",
            [12, 12],
            [10, 14],
            "Notes\n\n##  ##\n\nmore",
        ],
        [
            "Bold off in an empty heading",
            "# **** #",
            [4, 4],
            "**",
            [2, 6],
            "#  #",
            [2, 2],
            null,
            "# **** #",
        ],
        [
            "Bold in an empty heading with one space",
            "# #",
            [2, 2],
            "**",
            null,
            "# #",
            [2, 2],
            null,
            "# #",
        ],
        [
            "code in an empty heading in a list item",
            "- ##  ##",
            [5, 5],
            "`",
            null,
            "- ## `` ##",
            [6, 6],
            [5, 7],
            "- ##  ##",
        ],
        [
            "Bold in a heading with text and a closing sequence",
            "## Title ##",
            [5, 5],
            "**",
            null,
            "## **Title** ##",
            [3, 12],
            [3, 12],
            "## Title ##",
        ],
        [
            "Bold in an empty heading without a closing sequence",
            "## ",
            [3, 3],
            "**",
            null,
            "## ****",
            [5, 5],
            [3, 7],
            "## ",
        ],
    ])(
        "must toggle %s",
        (
            _name,
            document,
            [anchor, head],
            style,
            active,
            expectedDocument,
            expectedSelection,
            activeAfter,
            again,
        ) => {
            expect.assertions(5);

            const editor = getEditor(document, { anchor, head });
            const before = checkBlock(editor, style);
            expect(before === null ? null : [before.from, before.to]).toEqual(active);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDocument);
            expect([editor.state.selection.main.anchor, editor.state.selection.main.head]).toEqual(
                expectedSelection,
            );
            const after = checkBlock(editor, style);
            expect(after === null ? null : [after.from, after.to]).toEqual(activeAfter);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(again);
        },
    );
});

describe("tabs after a quote mark", () => {
    type Range = [number, number];
    type Span = Range | null;

    it.each<[string, string, Range, string, Span, string, Range, Span, string]>([
        [
            "Strikethrough before a backslash two spaces past a tab",
            "> para\n>\t  \\",
            [11, 11],
            "~~",
            null,
            "> para\n>\t  \\",
            [11, 11],
            null,
            "> para\n>\t  \\",
        ],
        [
            "Strikethrough before a backslash three spaces past a tab",
            "> para\n>\t   \\",
            [12, 12],
            "~~",
            null,
            "> para\n>\t   \\",
            [12, 12],
            null,
            "> para\n>\t   \\",
        ],
        [
            "code before a backslash two spaces past a tab",
            "> para\n>\t  \\",
            [11, 11],
            "`",
            null,
            "> para\n>\t  ``\\",
            [12, 12],
            [11, 13],
            "> para\n>\t  \\",
        ],
        [
            "italic off on a continuation line after a tab",
            "> para\n>\tmore *text*",
            [17, 17],
            "*",
            [14, 20],
            "> para\n>\tmore text",
            [16, 16],
            null,
            "> para\n>\tmore *text*",
        ],
        [
            "Strikethrough before a backslash three spaces past the quote mark",
            "> para\n>   \\",
            [11, 11],
            "~~",
            null,
            "> para\n>   \\",
            [11, 11],
            null,
            "> para\n>   \\",
        ],
        [
            "Bold on a list item's continuation line after a tab",
            "> - item\n>\t  more",
            [16, 16],
            "**",
            null,
            "> - item\n>\t  **more**",
            [13, 21],
            [13, 21],
            "> - item\n>\t  more",
        ],
    ])(
        "must toggle %s",
        (
            _name,
            document,
            [anchor, head],
            style,
            active,
            expectedDocument,
            expectedSelection,
            activeAfter,
            again,
        ) => {
            expect.assertions(5);

            const editor = getEditor(document, { anchor, head });
            const before = checkBlock(editor, style);
            expect(before === null ? null : [before.from, before.to]).toEqual(active);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDocument);
            expect([editor.state.selection.main.anchor, editor.state.selection.main.head]).toEqual(
                expectedSelection,
            );
            const after = checkBlock(editor, style);
            expect(after === null ? null : [after.from, after.to]).toEqual(activeAfter);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(again);
        },
    );
});

describe("deep quote marks on continuation lines", () => {
    type Range = [number, number];
    type Span = Range | null;

    it.each<[string, string, Range, string, Span, string, Range, Span, string]>([
        [
            "a configured == closer after a deep >",
            "Use ==this\n    >== that",
            [7, 7],
            "==",
            [4, 18],
            "Use this\n    > that",
            [5, 5],
            null,
            "Use ==this==\n    > that",
        ],
        [
            "a configured == closer after a deep > in a quote",
            "> Use ==this\n>     >== that",
            [9, 9],
            "==",
            [6, 22],
            "> Use this\n>     > that",
            [7, 7],
            null,
            "> Use ==this==\n>     > that",
        ],
        [
            "a configured == closer after a deep > before another closer",
            "Keep ==x\n    >== 5== here",
            [6, 6],
            "==",
            [5, 16],
            "Keep x\n    > 5== here",
            [5, 5],
            null,
            "Keep ==x==\n    > 5== here",
        ],
        [
            "Bold above a deep > that is no delimiter row",
            "ab | y\n    >--- | ---",
            [1, 1],
            "**",
            null,
            "**ab** | y\n    >--- | ---",
            [0, 6],
            [0, 6],
            "ab | y\n    >--- | ---",
        ],
        [
            "Strikethrough's closer after a deep >",
            "Use ~~this\n    >~~ that",
            [7, 7],
            "~~",
            [4, 18],
            "Use this\n    > that",
            [5, 5],
            null,
            "Use ~~this~~\n    > that",
        ],
        [
            "Bold in a table header",
            "ab | y\n--- | ---",
            [1, 1],
            "**",
            null,
            "**ab** | y\n--- | ---",
            [0, 6],
            [0, 6],
            "ab | y\n--- | ---",
        ],
        [
            "a configured == closer on a quote's continuation line",
            "> Use ==this\n> and== that",
            [9, 9],
            "==",
            [6, 20],
            "> Use this\n> and that",
            [7, 7],
            null,
            "> Use ==this==\n> and that",
        ],
        [
            "a configured == closer on a continuation line",
            "Use ==this\nand== that",
            [7, 7],
            "==",
            [4, 16],
            "Use this\nand that",
            [5, 5],
            null,
            "Use ==this==\nand that",
        ],
    ])(
        "must toggle %s",
        (
            _name,
            document,
            [anchor, head],
            style,
            active,
            expectedDocument,
            expectedSelection,
            activeAfter,
            again,
        ) => {
            expect.assertions(5);

            const editor = getEditor(document, { anchor, head });
            const before = checkBlock(editor, style);
            expect(before === null ? null : [before.from, before.to]).toEqual(active);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDocument);
            expect([editor.state.selection.main.anchor, editor.state.selection.main.head]).toEqual(
                expectedSelection,
            );
            const after = checkBlock(editor, style);
            expect(after === null ? null : [after.from, after.to]).toEqual(activeAfter);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(again);
        },
    );
});

describe("inner spans next to a touching sibling", () => {
    type Range = [number, number];
    type Span = Range | null;

    it.each<[string, string, Range, string, Span, string, Range, Span, string]>([
        [
            "Strikethrough off around a bold word next to another bold word",
            "Due **Friday**~~**Monday**~~",
            [20, 20],
            "~~",
            [14, 28],
            "Due **Friday****Monday**",
            [18, 18],
            null,
            "Due **Friday****~~Monday~~**",
        ],
        [
            "Strikethrough off around a bold price next to another bold price",
            "Price: **$10**~~**$12**~~ today",
            [19, 19],
            "~~",
            [14, 25],
            "Price: **$10****$12** today",
            [17, 17],
            null,
            "Price: **$10****$~~12~~** today",
        ],
        [
            "Strikethrough off around an italic word next to another italic word",
            "*see*~~*this*~~",
            [9, 9],
            "~~",
            [5, 15],
            "*see**this*",
            [7, 7],
            null,
            "*see**~~this~~*",
        ],
        [
            "Strikethrough off between two italic pairs",
            "*~~*a*~~*",
            [4, 4],
            "~~",
            [1, 8],
            "*a*",
            [1, 1],
            null,
            "*~~a~~*",
        ],
        [
            "Strikethrough off between two bold pairs",
            "**~~**a**~~**",
            [6, 6],
            "~~",
            [2, 11],
            "**a**",
            [2, 2],
            null,
            "**~~a~~**",
        ],
        [
            "Strikethrough off around a bold word a space after another bold word",
            "Due **Friday** ~~**Monday**~~",
            [21, 21],
            "~~",
            [15, 29],
            "Due **Friday** **Monday**",
            [19, 19],
            null,
            "Due **Friday** **~~Monday~~**",
        ],
    ])(
        "must toggle %s",
        (
            _name,
            document,
            [anchor, head],
            style,
            active,
            expectedDocument,
            expectedSelection,
            activeAfter,
            again,
        ) => {
            expect.assertions(5);

            const editor = getEditor(document, { anchor, head });
            const before = checkBlock(editor, style);
            expect(before === null ? null : [before.from, before.to]).toEqual(active);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDocument);
            expect([editor.state.selection.main.anchor, editor.state.selection.main.head]).toEqual(
                expectedSelection,
            );
            const after = checkBlock(editor, style);
            expect(after === null ? null : [after.from, after.to]).toEqual(activeAfter);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(again);
        },
    );
});

describe("stray markers a new pair would pair with", () => {
    type Range = [number, number];
    type Span = Range | null;

    it.each<[string, string, Range, string, Span, string, Range, Span, string]>([
        [
            "Bold after a stray star before a later bold",
            "*word](u)**~~é** _",
            [3, 3],
            "**",
            null,
            "\\***word**](u)**~~é** _",
            [2, 10],
            [2, 10],
            "\\*word](u)**~~é** _",
        ],
        [
            "italic after two stray stars before a later star",
            "**word and 2*3",
            [4, 4],
            "*",
            null,
            "\\*\\**word* and 2*3",
            [4, 10],
            [4, 10],
            "\\*\\*word and 2*3",
        ],
        [
            "a configured __ after stray underscores before a later underscore",
            "__def() )-_)",
            [4, 4],
            "__",
            null,
            "\\_\\___def__() )-_)",
            [4, 11],
            [4, 11],
            "\\_\\_def() )-_)",
        ],
        [
            "Bold after a stray star",
            "*word",
            [3, 3],
            "**",
            null,
            "***word**",
            [1, 9],
            [1, 9],
            "*word",
        ],
        [
            "Bold after a stray star before a bold word",
            "*word and **bold** text",
            [3, 3],
            "**",
            null,
            "***word** and **bold** text",
            [1, 9],
            [1, 9],
            "*word and **bold** text",
        ],
        [
            "a configured __ after a stray underscore before an intraword one",
            "_draft and file_name here",
            [3, 3],
            "__",
            null,
            "___draft__ and file_name here",
            [1, 10],
            [1, 10],
            "_draft and file_name here",
        ],
    ])(
        "must toggle %s",
        (
            _name,
            document,
            [anchor, head],
            style,
            active,
            expectedDocument,
            expectedSelection,
            activeAfter,
            again,
        ) => {
            expect.assertions(5);

            const editor = getEditor(document, { anchor, head });
            const before = checkBlock(editor, style);
            expect(before === null ? null : [before.from, before.to]).toEqual(active);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDocument);
            expect([editor.state.selection.main.anchor, editor.state.selection.main.head]).toEqual(
                expectedSelection,
            );
            const after = checkBlock(editor, style);
            expect(after === null ? null : [after.from, after.to]).toEqual(activeAfter);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(again);
        },
    );
});

describe("custom marker scans split at no run", () => {
    type Range = [number, number];
    type Span = Range | null;
    const fox = "The quick brown fox jumps over the lazy dog. ".repeat(120);

    it.each<[string, string, Range, string, Span, string, Range, Span, string]>([
        [
            "a cursor after an opener whose closer run lies past the scan",
            "x ==b" + "c".repeat(4993) + "===d tail",
            [4, 4],
            "==",
            null,
            "x ==b" + "c".repeat(4993) + "===d tail",
            [4, 4],
            null,
            "x ==b" + "c".repeat(4993) + "===d tail",
        ],
        [
            "a cursor far after an escaped opener",
            "x " + "a".repeat(997) + "\\==" + "b".repeat(4300) + "== y",
            [5200, 5200],
            "==",
            null,
            "x " + "a".repeat(997) + "\\==" + "b".repeat(4300) + "== y",
            [5200, 5200],
            null,
            "x " + "a".repeat(997) + "\\==" + "b".repeat(4300) + "== y",
        ],
        [
            "a cursor in a long word between marker runs",
            "x ==" + "b".repeat(4992) + "===d y",
            [5, 5],
            "==",
            null,
            "x ==" + "b".repeat(4992) + "===d y",
            [5, 5],
            null,
            "x ==" + "b".repeat(4992) + "===d y",
        ],
        [
            "a selection longer than the scan",
            fox + "end",
            [0, 5403],
            "==",
            null,
            fox + "end",
            [0, 5403],
            null,
            fox + "end",
        ],
        [
            "a configured == pair far into a paragraph",
            fox + "a ==marked== b",
            [5406, 5406],
            "==",
            [5402, 5412],
            fox + "a marked b",
            [5404, 5404],
            null,
            fox + "a ==marked== b",
        ],
        [
            "a configured ~ pair far into a paragraph",
            fox + "a ~sub~ b",
            [5404, 5404],
            "~",
            [5402, 5407],
            fox + "a sub b",
            [5403, 5403],
            null,
            fox + "a ~sub~ b",
        ],
        [
            "a configured == pair",
            "a ==marked== b",
            [6, 6],
            "==",
            [2, 12],
            "a marked b",
            [4, 4],
            null,
            "a ==marked== b",
        ],
        [
            "a word far into a paragraph",
            fox + "word",
            [5402, 5402],
            "==",
            null,
            fox + "==word==",
            [5400, 5408],
            [5400, 5408],
            fox + "word",
        ],
    ])(
        "must toggle %s",
        (
            _name,
            document,
            [anchor, head],
            style,
            active,
            expectedDocument,
            expectedSelection,
            activeAfter,
            again,
        ) => {
            expect.assertions(5);

            const editor = getEditor(document, { anchor, head });
            const before = checkBlock(editor, style);
            expect(before === null ? null : [before.from, before.to]).toEqual(active);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDocument);
            expect([editor.state.selection.main.anchor, editor.state.selection.main.head]).toEqual(
                expectedSelection,
            );
            const after = checkBlock(editor, style);
            expect(after === null ? null : [after.from, after.to]).toEqual(activeAfter);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(again);
        },
    );
});

describe("code spans over a lazy underline", () => {
    type Range = [number, number];
    type Span = Range | null;

    it.each<[string, string, Range, string, Span, string, Range, Span, string]>([
        [
            "code on backticks after a code span over a lazy ===",
            "> ``q\n===\nr`` x `a``",
            [16, 18],
            "`",
            null,
            "> ``q\n===\nr`` x ``` `a`` ```",
            [16, 28],
            [16, 28],
            "> ``q\n===\nr`` x `a``",
        ],
        [
            "a configured __ in a URL after a code span over a lazy ===",
            "> ``q\n===\nr`` x http://x.y__-http://x.y</b>",
            [26, 26],
            "__",
            null,
            "> ``q\n===\nr`` x http://x.y__-http://x.y</b>",
            [26, 26],
            null,
            "> ``q\n===\nr`` x http://x.y__-http://x.y</b>",
        ],
        [
            "code off on a code span over a lazy --- in a list item",
            "- ``q\n---\nr`` x `a``",
            [16, 18],
            "`",
            [11, 20],
            "- ``q\n---\nr x `a",
            [14, 16],
            null,
            "- ``q\n---\nr x `` `a ``",
        ],
        [
            "code on backticks after a code span in a quote",
            "> ``q r`` x `a``",
            [12, 14],
            "`",
            null,
            "> ``q r`` x ``` `a`` ```",
            [12, 24],
            [12, 24],
            "> ``q r`` x `a``",
        ],
    ])(
        "must toggle %s",
        (
            _name,
            document,
            [anchor, head],
            style,
            active,
            expectedDocument,
            expectedSelection,
            activeAfter,
            again,
        ) => {
            expect.assertions(5);

            const editor = getEditor(document, { anchor, head });
            const before = checkBlock(editor, style);
            expect(before === null ? null : [before.from, before.to]).toEqual(active);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDocument);
            expect([editor.state.selection.main.anchor, editor.state.selection.main.head]).toEqual(
                expectedSelection,
            );
            const after = checkBlock(editor, style);
            expect(after === null ? null : [after.from, after.to]).toEqual(activeAfter);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(again);
        },
    );
});

describe("HTML elements in a paragraph's span search", () => {
    type Range = [number, number];
    type Span = Range | null;

    it.each<[string, string, Range, string, Span, string, Range, Span, string]>([
        [
            "Strikethrough on a word before HTML elements",
            "Some <b>bold</b> and <i>it</i> text with *stars",
            [2, 2],
            "~~",
            null,
            "~~Some~~ <b>bold</b> and <i>it</i> text with *stars",
            [0, 8],
            [0, 8],
            "Some <b>bold</b> and <i>it</i> text with *stars",
        ],
        [
            "Bold on a word between HTML elements",
            "<b>a</b> word <span>x</span>",
            [10, 10],
            "**",
            null,
            "<b>a</b> **word** <span>x</span>",
            [9, 17],
            [9, 17],
            "<b>a</b> word <span>x</span>",
        ],
    ])(
        "must toggle %s",
        (
            _name,
            document,
            [anchor, head],
            style,
            active,
            expectedDocument,
            expectedSelection,
            activeAfter,
            again,
        ) => {
            expect.assertions(5);

            const editor = getEditor(document, { anchor, head });
            const before = checkBlock(editor, style);
            expect(before === null ? null : [before.from, before.to]).toEqual(active);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDocument);
            expect([editor.state.selection.main.anchor, editor.state.selection.main.head]).toEqual(
                expectedSelection,
            );
            const after = checkBlock(editor, style);
            expect(after === null ? null : [after.from, after.to]).toEqual(activeAfter);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(again);
        },
    );

    it("must find the HTML elements once when it searches wider spans after 250 tags", () => {
        expect.assertions(2);

        const tags = Array.from({ length: 250 }, (_, index) => `<b>w${index}</b>`).join(" ");
        const paragraph =
            "<i>x</i>|``\n(<b> *~\\-`</b>] 😀||</b>bb**~~\\a)*<i>x</i>``*😀]~~```]** [)])bb[)`]&amp;a``😀</b>_bbbb(``bb\n~\na*&amp; 😀<i>x</i>]aa**``*)*)&amp;)][`<i>x</i>\n~~(😀bb``]_</b>&amp; [<i>x</i>| a ~~<b>[<b>||<i>x</i>|] (&amp;\\***</b>~~~```|-<b>\n~|(&amp;~~**`&amp; \\<i>x</i><b>**[**\\</b>\n\\\\-)bb)--</b>]***</b>a  -~~\n</b>**((`</b>~~</b>] [<b><i>x</i>-~``~~`~~)<i>x</i>😀</b>😀\n&amp;~~_`~~<b>\\\n<i>x</i>~)   `bb \n<b>_</b>&amp;😀&amp;😀**]<i>x</i><b>\\\\&amp;``bb~bb<i>x</i> ]~**<i>x</i><b>****<i>x</i>(_~~ </b><b> -<b>**|</b><i>x</i>-</b>_ &amp;_a]**]_~~_`bb**-_``-bba]&amp;<i>x</i>]bb[[<i>x</i>\n***<b>*a</b>\n</b>(])😀 **<i>x</i>]😀 `)[&amp; [**]😀<b>[bb```&amp;``))]_\\bba&amp;<b>~~a</b><i>x</i>";
        const document = tags + "\n" + paragraph;
        const cursor = tags.length + 1 + 330;
        let best = Infinity;
        let result = "";
        for (let run = 0; run < 3; run++) {
            const editor = getEditor(document, { anchor: cursor });
            const start = performance.now();
            toggleBlock(editor, "~~");
            best = Math.min(best, performance.now() - start);
            result = editor.state.doc.toString();
        }

        expect(best).toBeLessThan(300);
        expect(result.length).toBe(document.length + 4);
    });
});

describe("dropped groups of ranges", () => {
    type Range = [number, number];
    type Span = Range | null;

    it.each<[string, string, Range[], string, Span, string, Range[], Span, string]>([
        [
            "Strikethrough off on two backwards selections after a lone backslash",
            "\\\n\n~~x~~\n\n(`word`",
            [
                [11, 0],
                [11, 17],
            ],
            "~~",
            null,
            "\\\n\n~~x~~\n\n(`word`",
            [
                [11, 0],
                [11, 17],
            ],
            null,
            "\\\n\n~~x~~\n\n(`word`",
        ],
        [
            "italic on a selection, a cursor and a selection among underscores",
            "`__\\__c__=_~__",
            [
                [0, 1],
                [11, 11],
                [12, 14],
            ],
            "_",
            null,
            "`__\\__c__=_~__",
            [
                [0, 1],
                [11, 11],
                [12, 14],
            ],
            null,
            "`__\\__c__=_~__",
        ],
        [
            "Bold on three cursors in star runs",
            "y*)**y***y**",
            [
                [9, 9],
                [10, 10],
                [12, 12],
            ],
            "**",
            [3, 8],
            "y*)**y***y**",
            [
                [9, 9],
                [10, 10],
                [12, 12],
            ],
            [3, 8],
            "y*)**y***y**",
        ],
        [
            "code on two selections and a cursor whose re-plan merges a new group",
            "*\\😀a*\n(~~``é_`(22**ab** ",
            [
                [5, 9],
                [10, 16],
                [24, 24],
            ],
            "`",
            null,
            "*\\😀a*\n(~~``é_`(22**ab** ",
            [
                [5, 9],
                [10, 16],
                [24, 24],
            ],
            null,
            "*\\😀a*\n(~~``é_`(22**ab** ",
        ],
        [
            "Bold on two cursors in separate words",
            "one two",
            [
                [1, 1],
                [5, 5],
            ],
            "**",
            null,
            "**one** **two**",
            [
                [0, 7],
                [8, 15],
            ],
            [0, 7],
            "one two",
        ],
        [
            "Bold off on two cursors in bold words",
            "**one** **two**",
            [
                [3, 3],
                [11, 11],
            ],
            "**",
            [0, 7],
            "one two",
            [
                [1, 1],
                [5, 5],
            ],
            null,
            "**one** **two**",
        ],
    ])(
        "must toggle %s",
        (
            _name,
            document,
            ranges,
            style,
            active,
            expectedDocument,
            expectedRanges,
            activeAfter,
            again,
        ) => {
            expect.assertions(5);

            const editor = getMultiEditor(document, ranges);
            const before = checkBlock(editor, style);
            expect(before === null ? null : [before.from, before.to]).toEqual(active);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDocument);
            expect(editor.state.selection.ranges.map((r) => [r.anchor, r.head])).toEqual(
                expectedRanges,
            );
            const after = checkBlock(editor, style);
            expect(after === null ? null : [after.from, after.to]).toEqual(activeAfter);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(again);
        },
    );
});

describe("code pairs that would open a fence on a continuation line", () => {
    type Range = [number, number];
    type Span = Range | null;

    it.each<[string, string, Range[], string, Span, string, Range[], Span, string]>([
        [
            "code over a tag line after a code run",
            "`` x `\n </b>\nc",
            [[8, 14]],
            "`",
            null,
            "``` `` x `\n </b>\nc ```",
            [[0, 22]],
            [0, 22],
            "`` x `\n </b>\nc",
        ],
        [
            "code over a list marker line after a code run",
            "`` x `\n2. b\nc",
            [[7, 13]],
            "`",
            null,
            "``` `` x `\n2. b\nc ```",
            [[0, 21]],
            [0, 21],
            "`` x `\n2. b\nc",
        ],
        [
            "code over a tag line with text after a code run",
            "`` x `\n </b> b\nc",
            [[8, 14]],
            "`",
            null,
            "`` x `\n ```</b> b```\nc",
            [[8, 20]],
            [8, 20],
            "`` x `\n </b> b\nc",
        ],
        [
            "code over a tag line in a quote",
            "> `` x `\n> </b>\n> c",
            [[9, 17]],
            "`",
            null,
            "> `` x `\n> ```</b>```\n> c",
            [[11, 21]],
            [11, 21],
            "> `` x `\n> </b>\n> c",
        ],
        [
            "code over a list marker line with no code run above",
            "a\n2. b\nc",
            [[2, 6]],
            "`",
            null,
            "a\n`2. b`\nc",
            [[2, 8]],
            [2, 8],
            "a\n2. b\nc",
        ],
    ])(
        "must toggle %s",
        (
            _name,
            document,
            ranges,
            style,
            active,
            expectedDocument,
            expectedRanges,
            activeAfter,
            again,
        ) => {
            expect.assertions(5);

            const editor = getMultiEditor(document, ranges);
            const before = checkBlock(editor, style);
            expect(before === null ? null : [before.from, before.to]).toEqual(active);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expectedDocument);
            expect(editor.state.selection.ranges.map((r) => [r.anchor, r.head])).toEqual(
                expectedRanges,
            );
            const after = checkBlock(editor, style);
            expect(after === null ? null : [after.from, after.to]).toEqual(activeAfter);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(again);
        },
    );
});

describe("selections with a part that can't take the style", () => {
    it.each<[string, string, [number, number], string, string, [number, number], boolean, string]>([
        [
            "Bold over a word and a lone backslash",
            "a\n\n\\\n\nb",
            [0, 6],
            "**",
            "**a**\n\n\\\n\nb",
            [0, 8],
            true,
            "a\n\n\\\n\nb",
        ],
        [
            "Code over a lone backslash between words",
            "a\n\n\\\n\nb",
            [0, 7],
            "`",
            "`a`\n\n\\\n\n`b`",
            [0, 11],
            true,
            "a\n\n\\\n\nb",
        ],
        [
            "Bold over a lone backslash and a bold word",
            "a\n\n\\\n\n**b**",
            [0, 11],
            "**",
            "**a**\n\n\\\n\n**b**",
            [0, 15],
            true,
            "a\n\n\\\n\nb",
        ],
        [
            "Strikethrough over a lone backslash, a struck word and a bracket",
            "\\\n\n~~x~~\n\n(`word`",
            [0, 11],
            "~~",
            "\\\n\n~~x~~\n\n~~(~~`word`",
            [0, 15],
            true,
            "\\\n\nx\n\n(`word`",
        ],
        [
            "nothing over lone backslashes only",
            "\\\n\n\\",
            [0, 4],
            "**",
            "\\\n\n\\",
            [0, 4],
            false,
            "\\\n\n\\",
        ],
    ])(
        "must toggle %s",
        (_name, document, [anchor, head], style, expected, expectedRange, active, again) => {
            expect.assertions(5);

            const editor = getEditor(document, { anchor, head });
            expect(checkBlock(editor, style)).toBeNull();

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(expected);
            const { main } = editor.state.selection;
            expect([main.anchor, main.head]).toEqual(expectedRange);
            expect(checkBlock(editor, style) !== null).toBe(active);

            toggleBlock(editor, style);
            expect(editor.state.doc.toString()).toBe(again);
        },
    );

    it("must read a selection of styled parts and a lone backslash as active", () => {
        expect.assertions(2);

        const editor = getEditor("**a**\n\n\\\n\n**b**", { anchor: 0, head: 15 });
        expect(checkBlock(editor, "**")).toEqual({ from: 0, to: 5, content: "a" });

        toggleBlock(editor, "**");
        expect(editor.state.doc.toString()).toBe("a\n\n\\\n\nb");
    });

    it("must read a long selection as active after a toggle left a part of it alone", () => {
        expect.assertions(2);

        const document = `\\\n\n${"word word\n\n".repeat(600)}`.trimEnd();
        const editor = getEditor(document, { anchor: 0, head: document.length });
        toggleBlock(editor, "**");
        expect(checkBlock(editor, "**")).toEqual({ from: 3, to: 16, content: "word word" });

        toggleBlock(editor, "**");
        expect(editor.state.doc.toString()).toBe(document);
    });
});

describe("indentation a removed code span leaves", () => {
    it.each<[string, string, number, string, number]>([
        ["a paragraph's start", "`    a b` c", 6, "a b c", 1],
        ["a paragraph's start with a tab", "`\ta b`", 3, "a b", 1],
        ["a list item's start", "- `    x`", 7, "- x", 2],
        ["a quote's start", "> `    x`", 7, "> x", 2],
        ["a list marker after the indentation", "`    1. x` y", 9, "1\\. x y", 5],
        ["a heading mark after the indentation", "`    # x`", 7, "\\# x", 3],
        ["must not change: under four columns", "`   x` b", 4, "   x b", 3],
        ["must not change: a continuation line", "a\n`      x`\nb", 9, "a\n      x\nb", 8],
        ["must not change: after text", "a `    x`", 7, "a     x", 6],
    ])("must keep the block at %s", (_name, document, cursor, expected, expectedCursor) => {
        expect.assertions(3);

        const editor = getEditor(document, { anchor: cursor });
        expect(checkBlock(editor, "`")).not.toBeNull();

        toggleBlock(editor, "`");
        expect(editor.state.doc.toString()).toBe(expected);
        expect(editor.state.selection.main.head).toBe(expectedCursor);
    });
});

describe("empty and unfinished pairs at a cursor", () => {
    /** The document with `^` at each end of the main selection (one for a cursor). */
    const shown = ({ state }: EditorView) => {
        const { from, to } = state.selection.main;
        const text = state.doc.toString();
        return from === to
            ? `${text.slice(0, from)}^${text.slice(from)}`
            : `${text.slice(0, from)}^${text.slice(from, to)}^${text.slice(to)}`;
    };
    const open = (marked: string) => {
        const [before = "", inside = "", after] = marked.split("^");
        return after === undefined
            ? getEditor(before + inside, { anchor: before.length })
            : getEditor(before + inside + after, {
                  anchor: before.length,
                  head: before.length + inside.length,
              });
    };

    const table = "| a | b |\n| - | - |\n";

    it.each<[string, string, string, string]>([
        ["an empty cell before its pipe", `${table}|  **^**| c |`, "*", `${table}|  ***^***| c |`],
        [
            "an empty cell after its pipe",
            `${table}|**^**  | c |`,
            "~~",
            `${table}|**~~^~~**  | c |`,
        ],
        ["a last empty cell", `${table}| c | **^**|`, "*", `${table}| c | ***^***|`],
        ["a compact last cell", `${table}|c|**^**|`, "*", `${table}|c|***^***|`],
        ["a bare list marker", "-**^**", "~~", "-**~~^~~**"],
        ["a bare quote marker", ">*^*", "**", ">***^***"],
        ["a trailing backslash", "a **^**\\", "*", "a ***^***\\"],
        ["a full stop", "This is **^**.", "*", "This is ***^***."],
        ["a comma", "a ~~^~~, b", "**", "a ~~**^**~~, b"],
        ["an opening bracket", "(**^** b)", "*", "(***^*** b)"],
        ["an unfinished bold's closer", "**some ^**", "*", "**some *^***"],
        ["an unfinished italic's closer", "*some ^*", "~~", "*some ~~^~~*"],
        ["an unfinished bold's closer, in code", "**some ^**", "`", "**some `^`**"],
        ["an unfinished bold's empty code", "**some `^`**", "*", "**some `*^*`**"],
        ["an unfinished bold's closer, custom", "**some ^**", "==", "**some ==^==**"],
    ])("must nest a style in or before %s", (_name, document, style, expected) => {
        expect.assertions(4);

        const editor = open(document);
        expect(checkBlock(editor, style)).toBeNull();

        toggleBlock(editor, style);
        expect(shown(editor)).toBe(expected);
        expect(checkBlock(editor, style)).not.toBeNull();

        toggleBlock(editor, style);
        expect(shown(editor)).toBe(document);
    });

    it.each<[string, string, string, string]>([
        ["an empty pair before a full stop", "This is **^**.", "**", "This is ^."],
        ["an empty pair before a comma", "a *^*, b", "*", "a ^, b"],
        ["an empty code pair before a full stop", "a `^`. b", "`", "a ^. b"],
        ["an empty custom pair before a colon", "a ==^==: b", "==", "a ^: b"],
        ["an empty pair after a bracket", "(**^** b)", "**", "(^ b)"],
        ["an unfinished bold", "**some ^**", "**", "some ^"],
        ["an unfinished bold in text", "a **some ^** b", "**", "a some ^ b"],
        ["an unfinished italic", "*some ^*", "*", "some ^"],
        ["an unfinished strikethrough", "~~some ^~~", "~~", "some ^"],
        ["an unfinished italic in a list item", "- _some ^_", "_", "- some ^"],
        ["an unfinished custom pair", "a ==some ^==", "==", "a some ^"],
        ["the inner of two unfinished pairs", "**a *b ^***", "*", "**a b ^**"],
        ["the outer of two unfinished pairs", "**a *b ^***", "**", "a *b ^*"],
        ["an unfinished bold in a cell", `${table}| **a ^** | c |`, "**", `${table}| a ^ | c |`],
    ])("must read and remove %s", (_name, document, style, expected) => {
        expect.assertions(2);

        const editor = open(document);
        expect(checkBlock(editor, style)).not.toBeNull();

        toggleBlock(editor, style);
        expect(shown(editor)).toBe(expected);
    });

    it.each<[string, string, string]>([
        ["a closing marker after a word", "**foo*^*", "*"],
        ["a star between spaces", "a * b ^* c", "*"],
        ["a star before a word", "2 *3 ^*4", "*"],
        ["an escaped opener", "\\*some ^*", "*"],
        ["the middle of a bold's opener before dots", "*^*...** y", "*"],
        ["the middle of a bold's opener in brackets", "(*^*...**)", "*"],
        ["no opener", "some ^**", "**"],
        ["an opener in another block", "**a\n\nsome ^**", "**"],
        ["a style other than the unfinished one", "**some ^**", "*"],
    ])("must not read %s as a pair", (_name, document, style) => {
        expect.assertions(1);

        expect(checkBlock(open(document), style)).toBeNull();
    });
});

describe("selections of parts that end in a backslash", () => {
    it.each<[string, string, string, string]>([
        ["a paragraph", "first\\\n\nsecond", "**", "**first**\\\n\n**second**"],
        ["a list item", "- a\\\n- b", "*", "- *a*\\\n- *b*"],
        ["a path, in code", "Path C:\\\n\nnext", "`", "`Path C:`\\\n\n`next`"],
        ["a paragraph, custom", "first\\\n\nsecond", "==", "==first==\\\n\n==second=="],
    ])("must toggle a style on and off over %s", (_name, document, style, expected) => {
        expect.assertions(3);

        const editor = getEditor(document, { anchor: 0, head: document.length });
        toggleBlock(editor, style);
        expect(editor.state.doc.toString()).toBe(expected);
        expect(checkBlock(editor, style)).not.toBeNull();

        toggleBlock(editor, style);
        expect(editor.state.doc.toString()).toBe(document);
    });

    it("must read a whole existing selection of them", () => {
        expect.assertions(1);

        const document = "**a**\\\n\n**b**";
        const editor = getEditor(document, { anchor: 0, head: document.length });
        expect(checkBlock(editor, "**")).toEqual({ from: 0, to: 5, content: "a" });
    });
});
