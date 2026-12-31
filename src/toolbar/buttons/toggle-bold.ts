import { ViewUpdate } from "@codemirror/view";
import { faBold } from "@fortawesome/free-solid-svg-icons";

import type { EasyMDE } from "../../easymde.js";
import { findInlineStyle, toggleInlineStyle } from "../../utils/toggle-inline-style.js";
import type { IToolbarButtonOptions } from "../default-toolbar.js";

export const toggleBold = (editor: EasyMDE) =>
    toggleInlineStyle(editor.codemirror, editor.options.inlineStyles.bold);

export const checkBold = (editor: EasyMDE, _update: ViewUpdate) =>
    Boolean(findInlineStyle(editor.codemirror, editor.options.inlineStyles.bold));

export const toggleBoldButton: IToolbarButtonOptions = {
    action: toggleBold,
    active: checkBold,
    icon: faBold,
    name: "bold",
    title: "Bold",
};
