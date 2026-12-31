import { ViewUpdate } from "@codemirror/view";
import { faCode } from "@fortawesome/free-solid-svg-icons";

import type { EasyMDE } from "../../easymde.js";
import { findInlineStyle, toggleInlineStyle } from "../../utils/toggle-inline-style.js";
import type { IToolbarButtonOptions } from "../default-toolbar.js";

export const toggleInlineCode = (editor: EasyMDE) =>
    toggleInlineStyle(editor.codemirror, editor.options.inlineStyles.code);

export const checkInlineCode = (editor: EasyMDE, _update: ViewUpdate) =>
    Boolean(findInlineStyle(editor.codemirror, editor.options.inlineStyles.code));

export const toggleCodeButton: IToolbarButtonOptions = {
    action: toggleInlineCode,
    active: checkInlineCode,
    icon: faCode,
    name: "code",
    title: "Code",
};
