import { runScopeHandlers } from "@codemirror/view";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { EasyMDE } from "./easymde.js";
import type { InputOptions } from "./options.js";

/**
 * End-to-end style tests that drive a fully-assembled editor (real default
 * toolbar + statusbar) through the DOM, rather than exercising a single unit.
 * They confirm the toolbar buttons, keymap, roving-tabindex navigation and
 * form-submit sync are wired together correctly against a live CodeMirror view.
 */

const nextFrame = (): Promise<void> =>
    new Promise((resolve) => {
        requestAnimationFrame(() => {
            resolve();
        });
    });

// CodeMirror measures asynchronously; spin the frame budget until `isReady`
// holds (or it runs out, in which case the caller's assertions report the
// real failure). Mirrors the helper in easymde.spec.ts.
const settle = async (isReady: () => boolean = () => false, maxFrames = 30): Promise<void> => {
    for (let frame = 0; frame < maxFrames && !isReady(); frame++) {
        await nextFrame();
    }
};

// Guarded query so a missing element throws a clear message instead of tripping
// the no-non-null-assertion lint rule.
const query = <T extends Element>(root: ParentNode, selector: string): T => {
    const element = root.querySelector<T>(selector);
    if (!element) {
        throw new Error(`expected an element matching "${selector}"`);
    }
    return element;
};

// Mount an editor with the real default toolbar (the shared test-utils helpers
// default to toolbar:false). Optionally seed a value with a full-document
// selection so formatting actions have something to wrap.
const mountEditor = (
    value = "",
    parent: ParentNode = document.body,
    options: Pick<InputOptions, "toolbar"> = {},
): EasyMDE => {
    const textArea = document.createElement("textarea");
    parent.append(textArea);
    const editor = new EasyMDE({ element: textArea, trimInitialValue: false, ...options });
    if (value) {
        editor.value = value;
        editor.codemirror.dispatch({ selection: { anchor: 0, head: editor.value.length } });
    }
    return editor;
};

describe("editor integration", () => {
    afterEach(() => {
        document.body.innerHTML = "";
        document.body.style.overflow = "";
    });

    it("wraps the selection in ** when the bold toolbar button is clicked", async () => {
        expect.assertions(1);
        const editor = mountEditor("hello");

        query<HTMLButtonElement>(document.body, ".easymde-toolbar button.bold").click();
        await settle(() => editor.value === "**hello**");

        expect(editor.value).toBe("**hello**");
    });

    it("shows the preview pane and hides the editor when the preview button is clicked", async () => {
        expect.assertions(3);
        const editor = mountEditor("# heading");

        query<HTMLButtonElement>(document.body, ".easymde-toolbar button.preview").click();
        await settle(() => editor.isPreviewActive());

        const cmEditor = query<HTMLElement>(editor.container, ".cm-editor");
        const preview = query<HTMLElement>(editor.container, ".easymde-preview");
        expect(editor.isPreviewActive()).toBe(true);
        expect(getComputedStyle(cmEditor).display).toBe("none");
        expect(getComputedStyle(preview).display).toBe("block");
    });

    it("wraps the selection in ** on the Ctrl/Cmd-B keyboard shortcut", () => {
        expect.assertions(2);
        const editor = mountEditor("hello");

        const event = new KeyboardEvent("keydown", {
            key: "b",
            keyCode: "B".charCodeAt(0),
            bubbles: true,
            cancelable: true,
            ctrlKey: true,
        });
        const handled = runScopeHandlers(editor.codemirror, event, "editor");

        expect(handled).toBe(true);
        expect(editor.value).toBe("**hello**");
    });

    it("moves toolbar focus to the next button on ArrowRight", () => {
        expect.assertions(1);
        const editor = mountEditor();

        const buttons = [
            ...editor.container.querySelectorAll<HTMLButtonElement>(".easymde-toolbar button"),
        ];
        const [first, second] = buttons;
        if (!first || !second) {
            throw new Error("expected at least two toolbar buttons");
        }

        first.focus();
        first.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));

        expect(document.activeElement).toBe(second);
    });

    it("syncs the editor content into the textarea on form submit", () => {
        expect.assertions(1);
        const form = document.createElement("form");
        form.addEventListener("submit", (event) => event.preventDefault());
        document.body.append(form);

        const editor = mountEditor("", form);
        editor.value = "submitted content";
        form.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));

        expect(query<HTMLTextAreaElement>(form, "textarea").value).toBe("submitted content");
    });

    describe("toolbar state for an empty delimiter pair", () => {
        const pressed = (name: string): string | null =>
            query<HTMLButtonElement>(document.body, `.easymde-toolbar button.${name}`).getAttribute(
                "aria-pressed",
            );
        const toolbar = ["bold", "italic", "strikethrough"] as const;

        it("marks only bold as pressed after bold is clicked on an empty document", async () => {
            expect.assertions(4);
            const editor = mountEditor("", document.body, { toolbar });

            query<HTMLButtonElement>(document.body, ".easymde-toolbar button.bold").click();
            await settle(() => pressed("bold") === "true");

            expect(editor.value).toBe("****");
            expect(pressed("bold")).toBe("true");
            expect(pressed("italic")).toBe("false");
            expect(pressed("strikethrough")).toBe("false");
        });

        it("removes the empty bold pair and unpresses bold when bold is clicked twice", async () => {
            expect.assertions(2);
            const editor = mountEditor("", document.body, { toolbar });

            const bold = query<HTMLButtonElement>(document.body, ".easymde-toolbar button.bold");
            bold.click();
            await settle(() => pressed("bold") === "true");
            bold.click();
            await settle(() => editor.value === "" && pressed("bold") === "false");

            expect(editor.value).toBe("");
            expect(pressed("bold")).toBe("false");
        });

        it("marks only strikethrough as pressed after it is clicked on an empty document", async () => {
            expect.assertions(4);
            const editor = mountEditor("", document.body, { toolbar });

            query<HTMLButtonElement>(
                document.body,
                ".easymde-toolbar button.strikethrough",
            ).click();
            await settle(() => pressed("strikethrough") === "true");

            expect(editor.value).toBe("~~~~");
            expect(pressed("strikethrough")).toBe("true");
            expect(pressed("bold")).toBe("false");
            expect(pressed("italic")).toBe("false");
        });

        it.each<[string, readonly string[], string, number, string, string, string]>([
            ["bold then italic", ["bold", "italic"], "******", 3, "true", "true", "false"],
            [
                "bold then strikethrough",
                ["bold", "strikethrough"],
                "**~~~~**",
                4,
                "true",
                "false",
                "true",
            ],
            [
                "strikethrough then bold",
                ["strikethrough", "bold"],
                "~~****~~",
                4,
                "true",
                "false",
                "true",
            ],
        ])(
            "nests the second style inside the empty pair of the first (%s)",
            async (_name, clicks, expectedValue, expectedCursor, bold, italic, strikethrough) => {
                expect.assertions(5);
                const editor = mountEditor("", document.body, { toolbar });

                for (const name of clicks) {
                    query<HTMLButtonElement>(
                        document.body,
                        `.easymde-toolbar button.${name}`,
                    ).click();
                    await settle(() => pressed(name) === "true");
                }
                await settle(
                    () =>
                        pressed("bold") === bold &&
                        pressed("italic") === italic &&
                        pressed("strikethrough") === strikethrough,
                );

                expect(editor.value).toBe(expectedValue);
                expect(editor.codemirror.state.selection.main.from).toBe(expectedCursor);
                expect(pressed("bold")).toBe(bold);
                expect(pressed("italic")).toBe(italic);
                expect(pressed("strikethrough")).toBe(strikethrough);
            },
        );

        it("reads italic as pressed inside bold and removes only the italic pair", async () => {
            expect.assertions(6);
            const editor = mountEditor("**a *x* b**", document.body, { toolbar });

            editor.codemirror.dispatch({ selection: { anchor: 6 } });
            await settle(
                () =>
                    pressed("italic") === "true" &&
                    pressed("bold") === "true" &&
                    pressed("strikethrough") === "false",
            );

            expect(pressed("italic")).toBe("true");
            expect(pressed("bold")).toBe("true");
            expect(pressed("strikethrough")).toBe("false");

            query<HTMLButtonElement>(document.body, ".easymde-toolbar button.italic").click();
            await settle(
                () =>
                    editor.value === "**a x b**" &&
                    pressed("italic") === "false" &&
                    pressed("bold") === "true",
            );

            expect(editor.value).toBe("**a x b**");
            expect(pressed("italic")).toBe("false");
            expect(pressed("bold")).toBe("true");
        });

        it("reads italic as pressed in the mirrored empty pair and toggles it off", async () => {
            expect.assertions(10);
            const editor = mountEditor("", document.body, { toolbar });

            for (const name of ["bold", "strikethrough", "italic"]) {
                query<HTMLButtonElement>(document.body, `.easymde-toolbar button.${name}`).click();
                await settle(() => pressed(name) === "true");
            }
            await settle(
                () =>
                    pressed("bold") === "true" &&
                    pressed("italic") === "true" &&
                    pressed("strikethrough") === "true",
            );

            expect(editor.value).toBe("**~~**~~**");
            expect(editor.codemirror.state.selection.main.from).toBe(5);
            expect(pressed("bold")).toBe("true");
            expect(pressed("italic")).toBe("true");
            expect(pressed("strikethrough")).toBe("true");

            query<HTMLButtonElement>(document.body, ".easymde-toolbar button.italic").click();
            await settle(
                () =>
                    editor.value === "**~~~~**" &&
                    pressed("italic") === "false" &&
                    pressed("bold") === "true" &&
                    pressed("strikethrough") === "true",
            );

            expect(editor.value).toBe("**~~~~**");
            expect(editor.codemirror.state.selection.main.from).toBe(4);
            expect(pressed("italic")).toBe("false");
            expect(pressed("bold")).toBe("true");
            expect(pressed("strikethrough")).toBe("true");
        });
    });
});
