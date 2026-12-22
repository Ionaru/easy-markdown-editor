import { findIconDefinition } from "@fortawesome/fontawesome-svg-core";
import { faAddressBook, faBold } from "@fortawesome/free-solid-svg-icons";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
    Compartment,
    EasyMDE,
    EditorState,
    EditorView,
    keymap,
    Prec,
    StateEffect,
} from "./index.js";
import { createTextArea } from "./test-utils.js";

describe("module side effects", () => {
    it("registers icons used by the default toolbar", () => {
        expect(findIconDefinition({ prefix: "fas", iconName: faBold.iconName })).toBeDefined();
    });

    it("does not register the entire fas icon set", () => {
        expect(
            findIconDefinition({
                prefix: "fas",
                iconName: faAddressBook.iconName,
            }),
        ).toBeUndefined();
    });
});

describe("CodeMirror re-exports", () => {
    afterEach(() => {
        document.body.innerHTML = "";
    });

    it("re-exports the CodeMirror instance the editor uses", () => {
        const editor = new EasyMDE({ element: createTextArea() });

        expect(editor.codemirror).toBeInstanceOf(EditorView);
        expect(editor.codemirror.state).toBeInstanceOf(EditorState);
        expect(typeof Prec.highest).toBe("function");
        expect(typeof StateEffect.define).toBe("function");
        expect(new Compartment().of([])).toBeDefined();
    });

    it("applies a keymap and an update listener built from the package entry", () => {
        const run = vi.fn(() => true);
        const docs: string[] = [];
        const editor = new EasyMDE({
            element: createTextArea(),
            codemirrorExtensions: [
                keymap.of([{ key: "Alt-q", run }]),
                EditorView.updateListener.of((update) => {
                    if (update.docChanged) {
                        docs.push(update.state.doc.toString());
                    }
                }),
            ],
        });

        editor.codemirror.contentDOM.dispatchEvent(
            new KeyboardEvent("keydown", {
                key: "q",
                altKey: true,
                bubbles: true,
                cancelable: true,
            }),
        );
        editor.value = "changed";

        expect(run).toHaveBeenCalledTimes(1);
        expect(docs).toEqual(["changed"]);
    });
});
