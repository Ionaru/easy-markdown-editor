import { ViewUpdate } from "@codemirror/view";
import { faStrikethrough } from "@fortawesome/free-solid-svg-icons";

import type { EasyMDE } from "../../easymde.js";
import { findInlineStyle, toggleInlineStyle } from "../../utils/toggle-inline-style.js";
import type { IToolbarButtonOptions } from "../default-toolbar.js";

export const toggleStrikethrough = (editor: EasyMDE) =>
    toggleInlineStyle(editor.codemirror, editor.options.inlineStyles.strikethrough);

export const checkStrikethrough = (editor: EasyMDE, _update: ViewUpdate) =>
    Boolean(findInlineStyle(editor.codemirror, editor.options.inlineStyles.strikethrough));

export const toggleStrikethroughButton: IToolbarButtonOptions = {
    action: toggleStrikethrough,
    active: checkStrikethrough,
    icon: faStrikethrough,
    name: "strikethrough",
    title: "Strikethrough",
};
