import { ViewUpdate } from "@codemirror/view";
import { faItalic } from "@fortawesome/free-solid-svg-icons";

import type { EasyMDE } from "../../easymde.js";
import { findInlineStyle, toggleInlineStyle } from "../../utils/toggle-inline-style.js";
import type { IToolbarButtonOptions } from "../default-toolbar.js";

export const toggleItalic = (editor: EasyMDE) =>
    toggleInlineStyle(editor.codemirror, editor.options.inlineStyles.italic);

export const checkItalic = (editor: EasyMDE, _update: ViewUpdate) =>
    Boolean(findInlineStyle(editor.codemirror, editor.options.inlineStyles.italic));

export const toggleItalicButton: IToolbarButtonOptions = {
    action: toggleItalic,
    active: checkItalic,
    icon: faItalic,
    name: "italic",
    title: "Italic",
};
