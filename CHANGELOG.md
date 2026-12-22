# EasyMDE Changelog

All notable changes to EasyMDE will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com),
and this project adheres to [Semantic Versioning](https://semver.org).

## [Unreleased]

### Fixed

- Security issues in the bundled `dompurify` dependency.
- Toolbar list buttons (task, unordered and ordered) not detecting indented list items, which inserted a second marker at the start of the line ([#635]). Indentation is now kept, and nested lines are numbered per level.
- Toolbar showing the wrong state for an empty bold or strikethrough pair, such as the `****` left by clicking Bold with nothing selected: Italic showed as active instead of Bold ([#646]). Clicking the button again now removes the empty pair instead of adding another one.
- Toolbar style buttons wrapping an empty pair of another style instead of nesting inside it, such as clicking Italic in the `****` left by Bold, which selected the markers so typing replaced them ([#653]). The new pair is now inserted at the cursor, and the cursor stays between its markers.
- Toolbar Italic button reading as inactive inside bold text when anything sits between the markers, such as on `x` in `**a *x* b**`, so clicking it turned the italic word bold instead of removing the italic ([#654]). Italic now reads as active there and clicking it removes only the italic pair. The same applies to `_` inside `__`, and to the empty italic pair left by clicking Bold, Strikethrough and Italic on an empty document (`**~~**~~**`).
- Toolbar style buttons applying the first cursor's change at every cursor when several cursors or selections are active: with cursors in `a` and `b` of `a b`, Bold gave `**a****a** b`. Each cursor and selection is now styled on its own.
- Toolbar style buttons showing a state that disagreed with the rendered markdown: `bla_foo_bla` showed Italic although underscores inside a word render no italic, `` ` foo ` `` didn't show Code, a cursor just before `***foo***` didn't show Bold, and `*foo*|*bar*` removed the wrong stars. The pressed state now comes from the markdown parse the editor already keeps, so it matches the preview, and toggling a style off removes exactly the markers of that span. Custom markers the parser doesn't know, such as `==`, match the nearest pair on the line.
- Toolbar style buttons wrapping the whole space-separated token around the cursor, markers and punctuation included, which broke the markup around it: Strikethrough at the start of `*a *b* c*` gave `~~*a~~ *b* c*`, Bold in `(foo bar)` wrapped the bracket, a cursor in link text styled the link's markup, and Italic in `my_var_name` gave `my__var__name`. A new pair now wraps the word at the cursor, or the selection widened to whole words, and widens only as far as needed to keep other markup, links, code spans and HTML elements intact. Empty brackets `()` now get the pair inside them.
- Toolbar style buttons adding markers that markdown can't read, so nothing got styled: Italic after `**a**` in ``**a**`b` `` gave ``**a***`b`*``, where the new star joins the bold markers, and Italic on `(a)` with `(` selected gave `*(*a)`. The new pair is now checked against the markdown parser and widened until it renders.
- Toolbar style buttons ignoring block structure: a cursor at the end of a `---` rule gave `**---**`, Bold after a bare `-` list marker wrapped the marker, Bold in a fenced code block added stars to the code, and a selection across two paragraphs got one pair around both, which renders nothing. Each paragraph, list item, quote line or table cell in a selection is now styled on its own with its block markers left outside, and code blocks, HTML blocks and thematic breaks are left unchanged.
- Toolbar style buttons doubling the markers when several cursors or selections land in the same word or span: two cursors in `hello` with Italic gave `**hello**`, which renders bold. Overlapping cursors and selections now share one pair, and toggling off removes it once.
- Toolbar style buttons misreading other marker forms and splitting markers: the empty pairs `_|_`, `__|__` and ` ``|`` ` didn't show as active, so a second click added another layer, a cursor between the stars of a bold opener put the new pair inside the marker, and removing Strikethrough from `*~~*word*~~*` left `**word**`, which renders bold. Italic now reads `_` as well as `*`, Bold `__` as well as `**` and Code any number of backticks, a cursor in a marker or a code span styles the whole span, and removing a style leaves the others as they were.
- Toolbar style buttons wrapping only part of the word or unit at the cursor: Bold at the end of `snake\_case` wrapped `case`, in `3,50` it wrapped `50`, in `https://a.com` it wrapped `https`, and Italic before a trailing backslash turned it into an escaped star. Bare URLs, emails, HTML comments and emoji shortcodes are now wrapped whole, words with escapes, combining marks or digit separators stay one word, and a trailing backslash stays outside the pair.
- Toolbar style buttons nesting a style inside itself or adding markers that don't render: selecting `**hello** th` in `say **hello** there` and clicking Bold gave `say ****hello** there**`, Italic on `3` in `2*3` gave `2**3*`, and Code on a word in a line with a stray backtick paired the new marker with the stray one. Spans of the same style in the selection now merge into the new pair, a literal marker next to it gets a backslash, and Code uses enough backticks that no stray backtick can close it.
- Toolbar buttons for custom markers such as `==` pairing marker text inside code spans and missing their own empty pair: `==` in `` `x==y==z` `` removed characters from the code, and a second click on the empty `====` gave `========`; Strikethrough also wrapped a single-tilde span `~b~` again, although the preview renders it struck through. Custom markers are now paired across the paragraph by the rules GFM uses for `~~`, skipping code spans, and Strikethrough reads and removes single tildes.
- Toolbar style buttons missing styles in large documents before the background parse reached the cursor: with many paragraphs above `**last**`, Bold showed as inactive there and clicking it added another pair at the end of the line. The blocks around the cursor are now parsed when needed, and toggling with hundreds of cursors is faster.
- Toolbar style buttons with several cursors adding pairs whose markers ran into each other: with a cursor in `def` and the `-` selected in `**def() )-`, Italic gave `***def*() )*-*`, and clicking again left `*def() )*-`. Pairs that would interfere now join into one, so every cursor reads the style afterwards and a second click restores the text.
- Toolbar style buttons selecting the text when a style was toggled off from a cursor, so the next keystroke replaced it: Bold with the cursor in `**hello**` left `hello` selected. The cursor now stays where it was in the text, and a selection keeps covering the same text.
- Toolbar style buttons joining their change with the typing just before or after it in the undo history: typing `hello` and clicking Bold within half a second, then pressing Undo, removed the word as well as the bold. Each click is now its own undo step.
- Toolbar style buttons turning a selection made from right to left into a forward one: after Bold on `two` selected backwards in `one two three`, extending the selection with Shift and an arrow key moved its other end. A selection now keeps its direction.
- Toolbar style buttons slowing down typing in large documents: before the background parse reached the cursor, every keystroke in a 3 MB document spent about 700 ms reading the buttons' state, and with the cursor in a bold marker of a long paragraph each button parsed the whole paragraph again. The state is now read from a short parse around the cursor.
- Toolbar style buttons not reading their own empty pair after a bare block marker or in a run of markers, so a second click added more markup: Bold after a bare `#` gave `#****`, then `**#\*\*\*\***`, and Italic in the middle of `********` gave ten stars, which never render. The empty pair after `#`, a bare bullet or before a lone backslash now reads and a second click removes it; where a pair could never render, such as inside a long run of stars, nothing is inserted.
- Toolbar style buttons putting the pair in front of the block markers of a table in a quote or list item, such as `****> | c | d |` with the cursor at the start of a quoted table row, and after a list marker whose text starts on the next line instead of around that text. The cursor now acts in the row's first cell, and in the list item's text.
- Toolbar style buttons wrapping only the closing bracket of a task box written without a trailing space: Bold after `- [ ]` gave `- [ **]**`, which the editor reads as a link rather than bold, so a second click added more stars. The pair now goes around the whole box, `- **[ ]**`.
- Toolbar style buttons with several cursors among stray markers adding pairs that render nothing: with cursors and selections in `b  *-)é`, Italic gave `b _ *-)é_`, and with five ranges in `2*b*u a~~*a** x*~x` Strikethrough left pairs that didn't render. Pairs that interfere now join into one target that is widened like a selection, until every cursor reads the style and a second click removes it.
- Toolbar buttons for custom markers misreading or crossing pairs: with `~` configured for strikethrough, a `~~b~~` span didn't show as struck through and clicking gave `~~~b~~~`, and selecting `x ==a` in `x ==a y== z` with an `==` button gave `==x ==a== y== z`. A configured `~` now also reads `~~` spans, and a custom marker's new pair widens over a pair it would cut and merges it.
- Toolbar buttons for custom markers such as `==` adding markers that never render when the marker's own characters were already there: selecting the `=` in `a = b` and clicking the button gave `a ===== b`, and each further click added more. Those characters now get a backslash, `a ==\=== b`, so the new pair renders and a second click removes it.
- Toolbar style buttons adding a pair that renders without the selected text: Bold on `~*` gave `**~***`, a bold `~` and a literal star, so the button stayed inactive and a second click did nothing. The loose star now gets a backslash, `**~\***`, and a second click removes the bold.
- Toolbar style buttons adding needless backslashes or wider pairs in paragraphs whose continuation lines look like block syntax: selecting both lines of `Text` and an indented `* not a list` and clicking Bold escaped the star, and the backslash stayed after Bold was removed. The check for whether a new pair renders now reads such lines as the document does.
- Toolbar style buttons inserting markers that can never render, and merging spans into a pair whose removal lost one of them: selecting `*one*__two__` and clicking Italic configured as `_` gave `_one__two___`, and a second click left `one__two__`. The new pair now nests around such spans, `_*one*__two___`, and where no pair can render nothing is inserted.
- Toolbar style buttons breaking a table in the preview when a line of `===` follows it: selecting the `|---|---|` row and clicking Strikethrough gave `~~|---|---|~~`, and the table rendered as text. Markers no longer go into a table's header or delimiter row there.
- Toolbar style buttons splitting a paragraph when the new pair merged a span whose marker stood alone on a line: Code over a paragraph whose second line held only a code span's closing backtick removed that backtick, leaving a blank line and two paragraphs without code. Such spans now stay inside the new pair.
- Toolbar style buttons inserting an empty pair that closed an earlier unclosed marker into a styled span: Italic with the cursor in `()` of `**note () here` gave `**note (**) here`, which renders `note (` bold, and the next click added more stars. Such an empty pair is no longer inserted.
- Toolbar style buttons with several cursors removing an outer bold on the second click: with a cursor at the start of `a**/2_ f**` and `2_` selected, Bold as `__` gave `__a__**/__2___ f**`, and clicking again removed the bold around `/2_ f`. Both ranges now share one pair, which the second click removes.
- Toolbar Code and Strikethrough buttons inserting empty pairs that paired with other backticks or opened a fenced block: with cursors in both double spaces of `a  *b*  c`, Code turned `*b*` into code, and Strikethrough before `\ x` gave `~~~~\ x`, which turns the rest of the document into code. Empty code pairs now use a backtick run nothing else can close, and several cursors' pairs are checked together.
- Toolbar style buttons adding markers inside an unclosed code fence at the end of the document, after a task box whose text starts on the next line (`- [ ] ****` instead of wrapping the first word of that text), and before the pipe of a table row holding one empty cell. The pair now goes nowhere in the code block, around the task's first word, and into the empty cell.
- Toolbar style buttons inserting an empty pair on a blank line that changed the text around it: Bold on an indented blank line in an indented code block added stars to the code, and Code on the blank line under a paragraph with a stray double backtick closed it into code. The pair is now checked with the lines it joins, and an empty code pair uses a backtick run that stays empty there.
- Toolbar buttons for custom markers such as `==` reading inactive with the cursor right before a styled span, as in `x *==a==* y`, where clicking wrapped the italic in another pair instead of removing the highlight; and a strikethrough configured as `~` mishandling single tildes and empty pairs next to a stray `~~`. Custom markers now read and place their pairs the way Bold and Italic do.
- Toolbar style buttons doing nothing on a lone backslash, such as a hard line break's, when the empty pair there could not render although a wider pair could. The pair now widens over the surrounding text instead.
- Toolbar style buttons putting the pair on a list marker's line when the item's text starts on the next line and the cursor was in a nested empty item's marker (`- -`) or in a quote marker before the list (`> -`). The pair now wraps the item's text below in both cases.
- Toolbar style buttons slowing down typing on a very long line: with a 3 MB paragraph at the end of a large document, every keystroke spent about 750 ms reading the buttons' state before the background parse arrived. The state is now read from a window of the line around the cursor.
- Toolbar style buttons with several cursors breaking an empty pair on a blank line: with one cursor in the code span `` `a`` b` `` and one on the blank line below, Code removed the span, and its freed backticks turned the blank line's new pair into code with text. The span now stays until both cursors' pairs come off together, and an empty pair that other cursors' changes would break is not inserted.
- Toolbar style buttons inserting nothing on the blank line under a long code block: with the cursor under a fenced block of about 140 lines or more (also in a quote or a list item), Bold and the other style buttons left the line empty. The empty pair now goes in and reads, as it does under a shorter block.
- Toolbar style buttons misreading the text around the cursor in large documents before the background parse reached it: Bold under an indented code block wrapped stars in the code, a long table row read as a paragraph, a list item's text after a blank line read as code, and two cursors far apart took about 700 ms to toggle. The parse around each cursor now starts where the blocks above it start, keeps the context of very long lines, and stays short for every cursor.
- Toolbar style buttons slowing down typing on tag-dense text in large documents: before the background parse reached the cursor, lines full of HTML tags cost 10 to 50 ms per keystroke. The parse around the cursor no longer parses each tag again as HTML.
- Toolbar buttons for custom markers such as `==` slowing down typing in long paragraphs: each keystroke scanned the whole paragraph for marker pairs, 30 to 60 ms in a 1 MB paragraph. The scan now covers the text near the cursor.
- Toolbar Italic button doing nothing between brackets inside a bold span that opens a paragraph's second or later line: with the cursor in `()` of `Intro line` followed by `**Read the docs () first**`, Italic left the text unchanged, and on the empty pair it wrapped the bold instead of removing the pair. The empty italic pair now goes in and comes off as on a first line.
- Toolbar style buttons adding a cell at the end of a table row written without a leading pipe: at the end of `Apple | 3 |`, Bold gave `Apple | 3 |****`, and at the end of the header row the new cell turned the table into a paragraph. The cursor there now acts in the row's last cell, `Apple | **3** |`.
- Toolbar style buttons treating a `>` four columns into a paragraph's continuation line as a quote marker: Bold on `>= 5` in an indented line gave `>**= 5**`. The `>` is now part of the text, and Strikethrough before a lone backslash on such a line inserts its empty pair instead of wrapping the paragraph.
- Toolbar Bold and Italic buttons turning a line into a horizontal rule: after `** ` or `__ `, the empty pair made `** **`, which renders a rule that a second click couldn't remove. Nothing is inserted there now.
- Toolbar Bold button reading a run of stars as its own empty pair when the stars belong to a bold span with text: in `(****( x(*=****=`, a cursor in the first run removed two stars instead of the bold. The bold now reads and comes off.
- Toolbar style buttons leaving escapes that change the text after the style is removed: Code on `` `a `` in `` `a``b `escaped the stray backticks, and the second click left` `a\`\`b ``, where they formed new code. Escapes are now used only where the text renders the same without the pair; Code takes the stray backticks into the span instead.
- Toolbar style buttons with several cursors adding a pair that a second click couldn't remove, when a cursor that gets no pair and one that does merged into one selection after the toggle. Such cursors now get no pair unless the merged result reads and restores.
- Toolbar style buttons not reading their own result after a selection across a line that ends in a backslash: Italic gave `x __\` and `_a_`, then showed Italic as inactive, and a second click added escapes. The selection now reads the pair before the backslash, and the second click removes both pairs.
- Toolbar buttons for a custom `~` marker removing underscores next to the pair's closer: an italic `_~_` around the closer was removed with it. Only the custom pair comes off now.
- Toolbar Code button on an empty line above a line holding a no-break space pairing with stray backticks below: the new pair turned the lines between into code, and a second click removed the stray backticks. The pair now takes a longer run that nothing below can close.
- Toolbar style buttons misreading long quotes in large documents before the background parse reached the cursor: on the last line of a quote of a few hundred lines, Italic in `*i*` showed as inactive and a click added `**` after it instead of removing the italic. The buttons now trust the parsed text only as far as the editor's parse got.
- Toolbar style buttons acting on a list marker instead of the item's text in large documents before the background parse reached the cursor: with the cursor on `- ` and `**word**` on the next line, Bold showed as active but a click inserted `****` at the marker. The click now acts on the item's text.
- Toolbar style buttons staying inactive after styling a large selection: selecting all of a note of about 100 KB and clicking Bold bolded every paragraph, but the Bold button stayed off. The selection now reads as active right after the click.
- Toolbar style buttons turning a line into another block when removing a style at its start: Bold off on `**1. Introduction**` gave an ordered list, and Italic off on `*```js*` opened a code block that ran to the end of the document. The character that would start the block now gets a backslash, as in `1\. Introduction`.
- Toolbar style buttons in an empty heading with closing hashes gluing the pair to them: Bold in `#  #` gave `#  ****#`, which reads as heading text, so the button stayed inactive and a second click escaped the stars. The pair now goes between the hashes, `# **** #`, and with a single space between them nothing is inserted.
- Toolbar Strikethrough button opening a code block on a quote line indented with a tab after `>` and holding only a backslash: the inserted `~~~~` turned the rest of the quote into code. A tab after `>` now counts to the next tab stop, as in the preview, and nothing is inserted there.
- Toolbar buttons for custom markers such as `==` missing a pair whose closer follows a `>` deep in a continuation line: in `Use ==this` above `    >== that`, the button showed inactive and a click added another pair that never read. Such a `>` is now text, as the preview reads it, and Bold above a line like `    >--- | ---` no longer takes it for a table row.
- Toolbar Strikethrough button removing the bold of a struck bold word when another bold word touched it: in `Due **Friday**~~**Monday**~~`, removing Strikethrough also removed Monday's bold. Only the strikethrough markers now come off.
- Toolbar style buttons escaping the closing markers of a pair still being typed in: with the cursor after the space in `**some **`, Bold gave `**some **\*\***`. The buttons now read such a pair as they will once the next letter is typed, so Bold removes it and Italic nests inside it.
- Toolbar style buttons not reading an empty pair before punctuation, such as the `****.` left by deleting the bold word at the end of a sentence, and escaping its markers. It now reads and comes off.
- Toolbar style buttons escaping their own empty pair when a second style was added next to a table pipe, a bare block marker or a trailing backslash: Bold then Italic in an empty table cell gave `*\*\*\*\**`. The second pair now nests inside the first.
- Toolbar style buttons not removing a style from a selection with a paragraph or list item that ends in a backslash: the button stayed inactive after the click. The backslash outside the pair no longer counts.
- Toolbar style buttons pairing a stray marker next to the new pair with a later marker: Italic on `word` in `**word and 2*3` gave `***word* and 2*3`, which renders `*word* and 2` in italics. The stray marker now gets a backslash when it would pair on.
- Toolbar buttons for custom markers such as `==` deleting characters in text with very long runs without spaces: the scan for pairs could stop inside `===` or after a backslash and read part of it as a marker, so a click removed it. Selecting a paragraph longer than 4000 characters now inserts no pair, since such a pair never reads as active.
- Toolbar style buttons adding backslashes that changed the text once the style was removed, in a quote or list item whose code span runs over a lazy `===` line: Code on `a` ` ` left a different code span after a second click. The backslashes are now checked there too.
- Toolbar style buttons slowing down in paragraphs with many HTML tags and stray markers: a click took about 0.7 s with 250 tags. It now takes about a sixth of that.
- Toolbar style buttons with several selection ranges removing styles when the new pairs for a group of ranges were dropped: Strikethrough with two ranges over `~~x~~` and a code span removed the strikethrough on `x`, and a second click didn't restore it. Such a group now changes nothing.
- Toolbar Code button opening a code block on a paragraph's continuation line: with a stray backtick run above, Code on a line starting with ` </b>` or `2. b` put ` ``` ` at its start, which turned the rest of the document into code. Such a pair is no longer inserted.
- Toolbar style buttons adding stray markers when a selection covers a paragraph that can't take the style: Bold on `a` and a paragraph of only `\` put `****` before the backslash, didn't show as active, and a second click escaped those markers. Such a paragraph is now left alone, and the button shows active and removes the style as if it weren't selected.
- Toolbar Code button turning a paragraph into a code block when removing inline code that starts with four or more spaces, such as `` `    a` ``. That indentation is now removed with the markers.

## [3.0.0-beta.1] - 2026-08-09

### BREAKING CHANGES

- Complete rewrite of the editor. API has changed significantly, please see the [migration guide](MIGRATION.md).
- The editor core moved from CodeMirror 5 to CodeMirror 6. `editor.codemirror` is now an `EditorView`.
- The package is ESM-only and exports `EasyMDE` as a named export. The CommonJS entry, the UMD bundle, the global `EasyMDE` and the CDN build are gone.
- Styles are imported from `easymde/style.css` instead of `easymde.min.css`.
- `element` is now required and must be an `HTMLTextAreaElement`. V2's fallback to the first `<textarea>` on the page is gone.
- `editor.value()` became the `editor.value` property, and `editor.toTextArea()` became `editor.destruct()`.
- The text-editing action methods (`toggleBold` and friends), `getState()`, `markdown()`, `updateStatusBar()` and the `EasyMDE.*` statics are no longer public.
- Image upload, autosave and spell checking were dropped, along with all of their options.
- `status` became `statusbar` and accepts only a boolean. Custom status items were dropped.
- Toolbar buttons were renamed: `heading` to `cycle-heading`, `check-list` to `task-list`, and `code` to `code-block`.
- Keybinding overrides (the `shortcuts` option) are not supported yet.

### Added

- `<easy-markdown-editor>` web component for markup-first integration and forms.
- Plugin API: the `IEasyMDEPlugin` interface and `addPlugin`. The toolbar, preview and status bar are themselves plugins.
- Theming through CSS custom properties, with an automatic `prefers-color-scheme` dark mode.
- Accessibility: an ARIA toolbar with roving-tabindex keyboard navigation, `aria-pressed` on toggle buttons, and preview focus management.
- `orderedListDelimiter`, `trimInitialValue` and `toolbarGuideUrl` options.
- `heading-4`, `heading-5` and `heading-6` toolbar buttons, plus a separate `code` button for inline code.
- `registerIcons` to supply Font Awesome glyphs for custom toolbar buttons.

### Changed

- The preview is sanitized by default with DOMPurify, including the output of a custom `previewRender`.
- Font Awesome is bundled instead of being downloaded from a CDN at runtime. The `autoDownloadFontAwesome` option is gone.
- `blockStyles.code` is now the inline code marker rather than the code fence, and `blockStyles` gained a `strikethrough` marker.
- Every editor gets its own `marked` instance, so `renderingConfig.markedOptions` no longer mutates the global one.
- Single line breaks follow marked's default instead of being forced to `<br>`.
- F11 now toggles the editor's fullscreen mode instead of falling through to the browser's native fullscreen.
- The editor always focuses on construct and always wraps lines. The `autofocus` and `lineWrapping` options are gone.

## [2.21.0] - 2026-05-03

### Added

- Check-list toolbar button and the ability to switch between unordered, ordered, and check-list types (Thanks to [@steve3ussr], [#631]).

### Fixed

- Extra space added before list content when switching between unordered and ordered lists (Thanks to [@steve3ussr], [#631]).

## [2.20.0] - 2025-03-04

### Added

- Support for `marked` extensions (Thanks to [@codingjoe], [#611], [#514]).

## [2.19.0] - 2025-02-18

### Added

- `updateStatusBar` type to typescript definitions (Thanks to [@borodean], [#519]).
- `"upload-image"` option to the `ToolbarButton` typescript definitions (Thanks to [@borodean], [#520]).
- `imageInputName` option to set a custom "name" attribute for the image input (Thanks to [@robinvandernoord], [#573]).

### Fixed

- Relative image paths using the stylesheet as the source instead of the document (Thanks to [@p1gp1g], [#591]).
- Excessive memory usage with the `previewImagesInEditor` option (Thanks to [@p1gp1g], [#592]).
- Parentheses in the alt text of images causing the image not to load then using `previewImagesInEditor` (Thanks to [@mayraamaral], [#608]).

## [2.18.0] - 2022-09-20

### Added

- `toolbarButtonClassPrefix` option to resolve conflicts with Bootstrap classes ([#493]).

## [2.17.0] - 2022-08-20

### Added

- Improved CSRF support for uploading images (Thanks to [@ZsgsDesign], [#394]).
- Option to register an image preview handler: `imagesPreviewHandler` (Thanks to [@diego-gw], [#411]).
- Support for `.webp` image formats (Thanks to [@sghoweri], [#417]).
- `toggleHeading` methods for headings 4, 5 and 6 (Thanks to [@vanillajonathan], [#449] and [#492]).
- Support for `.gif`, `.avif` and `.apng` image formats (Thanks to [@vanillajonathan], [#450], [#458] and [#459]).
- Keyboard shortcuts for `toggleHeading` methods (Thanks to [@vanillajonathan], [#451]).
- `iconClassMap` option to specify icon class names for toolbar buttons (Thanks to [@vanillajonathan], [#454]).
- `role="toolbar"` on the toolbar element (Thanks to [@vanillajonathan], [#455]).
- Support for text buttons in the toolbar (Thanks to [@vanillajonathan], [#461]).
- `aria-label` attribute for toolbar buttons (uses the `title` option) (Thanks to [@vanillajonathan], [#463]).
- `role="application"` on the editor container element (Thanks to [@vanillajonathan], [#464]).
- Option to not overwrite the preview HTML by returning `null` from `previewRender` (Thanks to [@LevitatingOrange], [#471]).

### Fixed

- Hyperlink doubling (Thanks to [@danielok1993], [#95]).
- URLs with certain characters entered through prompts causing invalid markdown (Thanks to [@Zignature], [#393]).
- Autofocus option not working properly ([#399]).
- Inconsistent border colour (Thanks to [@vanillajonathan], [#466]).
- Invalid regex on Safari browsers ([#478])
- `hideIcons` option type (Thanks to [@LoyalPotato], [#488]).

### Changed

- Editor now uses responsive font sizes (Thanks to [@vanillajonathan], [#452]).

### Documentation

- Added several improvements to README (Thanks to [@vanillajonathan], [#436], [#438], [#440], [#444]).
- Fixed typo in README (Thanks to [@kicksent], [#484]).
- Added missing icon for `upload-image` in README (Thanks to [@hlf20010508], [#486]).

## [2.16.1] - 2022-01-14

### Fixed

- Incorrect initial line and column count in status bar.
- Security issue in `marked` dependency.

## [2.16.0] - 2022-01-11

### Added

- `direction` option to enable RTL mode (Thanks to [@souljuse], [#358]).
- `attributes` option to add custom attributes to toolbar buttons (Thanks to [@Zignature], [#388]).
- `unorderedListStyle` option to change the character used for unordered lists (Thanks to [@Zignature], [#389]).

### Fixed

- Image extension detection when extension is uppercase (Thanks to [@ukjinjang], [#357]).
- Submenu actions not working in Chromium Browsers (Thanks to [@Offerel], [@robjean9] and [@kelvinj], [#364]).
- Incorrect line and column count in status bar (Thanks to [@Zignature], [#384]).

## [2.15.0] - 2021-04-22

### Added

- `imagePathAbsolute` option to return the absolute path when uploading an image (Thanks to [@wwsalmon], [#313]).

### Fixed

- `ToolbarIcon` typings, added `icon` (Thanks to [@ChronosMasterOfAllTime], [#308]).
- Image link extension when it was not the last part of the URL (Thanks to [@deerboy], [#311]).
- Preview mode did not stay enabled when toggling to fullscreen (Thanks to [@smundro], [#316]).
- Required typings not being included in `dependencies` (Thanks to [@marekdedic], [#322]).

## [2.14.0] - 2021-02-14

### Added

- The `scrollbarStyle` option to change the style of the scrollbar (Thanks to [@danice], [#250]).

### Fixed

- Issues with images not displaying correctly in the preview screen (Thanks to [@ivictbor], [#253]).
- An error when both `sideBySideFullscreen` and `status` were set to `false` (Thanks to [@joahim], [#272]).
- Editor trying to display non-image files (Thanks to [@Juupaa], [#277])
- Unneeded call to `window.removeEventListener` (Thanks to [@emirotin], [#280])
- Spell checker (Thanks to [@Fanvadar], [#284]).
- Focus issues with toolbar dropdown menus (Thanks to [@Situphen], [#285]).
- Interaction between the `sideBySideFullscreen` and the preview state (Thanks to [@smundro], [#286])
- Refactored strange method of padding the toolbar into regular padding (Thanks to [@sn3p], [#293]).
- Security issue in `marked` dependency (Thanks to [@dependabot], [#298]).

## [2.13.0] - 2020-11-11

### Added

- CodeMirror autorefresh plugin and autoRefresh option (Thanks to [@mbolli], [#249]).
- `lineNumbers` option to display line numbers in the editor (Thanks to [@nhymxu], [#267]).

### Fixed

- CSS scoping issues when the editor is used in combination with other CodeMirror instances ([#252]).

## [2.12.1] - 2020-10-06

### Changed

- Set `previewImagesInEditor` option to `false` by default ([#251]).

## [2.12.0] - 2020-09-29

### Added

- `this` context in imageUploadFunction (Thanks to [@JoshuaLicense], [#225]).
- `previewImagesInEditor` option to display images in editor mode (Thanks to [@ivictbor], [#235]).
- `overlayMode` options to supply an additional codemirror mode (Thanks to [@czynskee], [#244]).

### Fixed

- Corrected default size units from `b,Kb,Mb` to ` B, KB, MB` ([#239]).
- Max height less than min height (Thanks to [@nick-denry], [#222]).
- toTextArea issue (Thanks to [@nick-denry], [#223]).
- Error when updateStatusBar was called during image upload, but the status bar is disabled (Thanks to [@JoshuaLicense], [#224]).

## [2.11.0] - 2020-07-16

### Added

- Support for Node.js 14.
- Preview without fullscreen (Thanks to [@nick-denry], [#196]).

### Fixed

- Fix cursor displayed position on activity (Thanks to [@firm1], [#184]).
- Checkboxes always have bullets in front of them ([#136]).
- Save the text only when modifying the content of the easymde instance (Thanks to [@firm1], [#181]).

## [2.10.1] - 2020-04-06

### Fixed

- Typescript error when entering certain strings for toolbar buttons ([#178]).

## [2.10.0] - 2020-04-02

### Added

- `inputStyle` and `nativeSpellcheck` options to manage the native language of the browser (Thanks to [@firm1], [#143]).
- Group buttons in drop-down lists by adding a sub-option `children` for the items in the toolbar (Thanks to [@firm1], [#141]).
- `sanitizerFunction` option to allow custom HTML sanitizing in the markdown preview (Thanks to [@adamb70], [#147]).
- Time formatting and custom text options for the autosave message (Thanks to [@dima-bzz], [#170]).

### Changed

- Delay before assuming that submit of the form as failed is `autosave.submit_delay` instead of `autosave.delay` (Thanks to [@Situphen], [#139]).
- Add `watch` task for gulp (Thanks to [@A-312], [#150]).

### Fixed

- Issue with Marked when using IE11 and webpack (Thanks to [@felipefdl], [#169]).
- Updated codemirror to version 5.52.2 (Thanks to [@A-312], [#173]).
- Editor displaying on top of other elements on a webpage (Thanks to [@StefKors], [#175]).

## [2.9.0] - 2020-01-13

### Added

- Missing minHeight option in type definition (Thanks to [@t49tran], [#123]).
- Other missing type definitions ([#126]).

### Changed

- The editor will remove its saved contents when the editor is emptied, allowing to reload a default value (Thanks to [@Situphen], [#132]).

## [2.8.0] - 2019-08-20

### Added

- Upload images functionality (Thanks to [@roipoussiere] and [@JeroenvO], [#71], [#101]).
- Allow custom image upload function (Thanks to [@sperezp], [#106]).
- More polish to the upload images functionality (Thanks to [@jfly], [#109]).
- Improved React compatibility (Thanks to [@richtera], [#97]).

### Fixed

- Missing link in dist file header.

## [2.7.0] - 2019-07-13

### Added

- `previewClass` option for overwriting the preview screen class ([#99]).

### Fixed

- Updated dependencies to resolve potential security issue.
- Resolved small code style issues shown by new eslint rules.

## [2.6.1] - 2019-06-17

### Fixed

- Error when toggling between ordered and unordered lists (Thanks to [@roryok], [#93]).
- Keyboard shortcuts for custom actions not working (Thanks to [@ysykzheng], [#75]).

## [2.6.0] - 2019-04-15

### Added

- Contributing guide (Thanks to [@roipoussiere], [#54]).
- Issue templates.
- Standardized changelog file.

### Changed

- Finish rewrite of README (Thanks to [@roipoussiere], [#54]).
- Image and link prompt fill with "https://" by default.
- Link to markdown guide to <https://www.markdownguide.org/basic-syntax/>.

### Fixed

- Backwards compatibility in the API with SimpleMDE 1.0.0 ([#41]).
- Automatic publish of master branch to `@next`

### Removed

- Distribution files from source-control.

## [2.5.1] - 2019-01-17

### Fixed

- `role="button"` needed to be `type="button"` ([#45]).

## [2.5.0] - 2019-01-17

### Added

- Typescript support (Thanks to [@FranklinWhale], [#44]).
- `role="button"` to toolbar buttons ([#38]).

### Fixed

- Eraser icon not working with FontAwesome 5.

## [2.4.2] - 2018-11-09

### Added

- Node.js 11 support.

### Fixed

- Header button icons not showing sub-icons with FontAwesome 5.
- Inconsistent autosave behaviour when submitting a form (Thanks to [@Furgas] and [@adamb70], [#31]).

## [2.4.1] - 2018-10-15

### Added

- `fa-redo` class to redo button for FA5 compatibility (Thanks to [@Summon528], [#27]).

## [2.4.0] - 2018-10-15

### Added

- Theming support (Thanks to [@LeviticusMB], [#17]).
- onToggleFullscreen event hook (Thanks to [@n-3-0], [#16]).

### Fixed

- Fullscreen not working with `toolbar: false` (Thanks to [@aphitiel], [#19]).

## [2.2.2] - 2019-07-03

### Fixed

- Automatic publish only publishing tags.

## [2.2.1] - 2019-06-29

### Changed

- Attempt automatic publish `@next` version on npm.
- Links in the preview window will open in a new tab by default.

### Fixed

- Multi-text select issue by disabling multi-select in the editor ([#10]).
- `main` file in package.json (Thanks to [@sne11ius], [#11]).

## [2.0.1] - 2018-05-13

### Changed

- Rewrote part of the documentation for EasyMDE.
- Updated gulp to version 4.0.0.

### Fixed

- Icons for `heading-smaller`, `heading-bigger`, `heading-1`, `heading-2` and `heading-3` not showing ([#9]).

## [2.0.0] - 2018-04-23

Project forked from [SimpleMDE](https://github.com/sparksuite/simplemde-markdown-editor)

### BREAKING CHANGES

- Dropped Bower support.
- Dropped support for older Node.js versions.

### Added

- FontAwesome 5 support.
- Support for newer Node.js versions.

### Changed

- Packages are now version-locked.
- Simplified build script.
- Markdown guide button is no longer disabled in preview mode.

### Fixed

- Cursor not always showing in "text" mode over the edit field

<!-- Linked issues -->

[#654]: https://github.com/Ionaru/easy-markdown-editor/issues/654
[#653]: https://github.com/Ionaru/easy-markdown-editor/issues/653
[#646]: https://github.com/Ionaru/easy-markdown-editor/issues/646
[#635]: https://github.com/Ionaru/easy-markdown-editor/issues/635
[#611]: https://github.com/Ionaru/easy-markdown-editor/issues/611
[#514]: https://github.com/Ionaru/easy-markdown-editor/issues/514
[#493]: https://github.com/Ionaru/easy-markdown-editor/issues/493
[#478]: https://github.com/Ionaru/easy-markdown-editor/issues/478
[#399]: https://github.com/Ionaru/easy-markdown-editor/issues/399
[#252]: https://github.com/Ionaru/easy-markdown-editor/issues/252
[#251]: https://github.com/Ionaru/easy-markdown-editor/issues/251
[#239]: https://github.com/Ionaru/easy-markdown-editor/issues/239
[#178]: https://github.com/Ionaru/easy-markdown-editor/issues/178
[#136]: https://github.com/Ionaru/easy-markdown-editor/issues/136
[#126]: https://github.com/Ionaru/easy-markdown-editor/issues/126
[#99]: https://github.com/Ionaru/easy-markdown-editor/issues/99
[#45]: https://github.com/Ionaru/easy-markdown-editor/issues/45
[#44]: https://github.com/Ionaru/easy-markdown-editor/issues/44
[#41]: https://github.com/Ionaru/easy-markdown-editor/issues/41
[#38]: https://github.com/Ionaru/easy-markdown-editor/issues/38
[#17]: https://github.com/Ionaru/easy-markdown-editor/issues/17
[#16]: https://github.com/Ionaru/easy-markdown-editor/issues/16
[#11]: https://github.com/Ionaru/easy-markdown-editor/issues/11
[#10]: https://github.com/Ionaru/easy-markdown-editor/issues/10
[#9]: https://github.com/Ionaru/easy-markdown-editor/issues/9

<!-- Linked PRs -->

[#631]: https://github.com/Ionaru/easy-markdown-editor/pull/631
[#608]: https://github.com/Ionaru/easy-markdown-editor/pull/608
[#592]: https://github.com/Ionaru/easy-markdown-editor/pull/592
[#591]: https://github.com/Ionaru/easy-markdown-editor/pull/591
[#573]: https://github.com/Ionaru/easy-markdown-editor/pull/573
[#520]: https://github.com/Ionaru/easy-markdown-editor/pull/520
[#519]: https://github.com/Ionaru/easy-markdown-editor/pull/519
[#492]: https://github.com/Ionaru/easy-markdown-editor/pull/492
[#488]: https://github.com/Ionaru/easy-markdown-editor/pull/488
[#486]: https://github.com/Ionaru/easy-markdown-editor/pull/486
[#484]: https://github.com/Ionaru/easy-markdown-editor/pull/484
[#479]: https://github.com/Ionaru/easy-markdown-editor/pull/479
[#471]: https://github.com/Ionaru/easy-markdown-editor/pull/471
[#467]: https://github.com/Ionaru/easy-markdown-editor/pull/467
[#466]: https://github.com/Ionaru/easy-markdown-editor/pull/466
[#464]: https://github.com/Ionaru/easy-markdown-editor/pull/464
[#463]: https://github.com/Ionaru/easy-markdown-editor/pull/463
[#461]: https://github.com/Ionaru/easy-markdown-editor/pull/461
[#459]: https://github.com/Ionaru/easy-markdown-editor/pull/459
[#458]: https://github.com/Ionaru/easy-markdown-editor/pull/458
[#455]: https://github.com/Ionaru/easy-markdown-editor/pull/455
[#454]: https://github.com/Ionaru/easy-markdown-editor/pull/454
[#452]: https://github.com/Ionaru/easy-markdown-editor/pull/452
[#451]: https://github.com/Ionaru/easy-markdown-editor/pull/451
[#450]: https://github.com/Ionaru/easy-markdown-editor/pull/450
[#449]: https://github.com/Ionaru/easy-markdown-editor/pull/449
[#444]: https://github.com/Ionaru/easy-markdown-editor/pull/444
[#440]: https://github.com/Ionaru/easy-markdown-editor/pull/440
[#438]: https://github.com/Ionaru/easy-markdown-editor/pull/438
[#436]: https://github.com/Ionaru/easy-markdown-editor/pull/436
[#417]: https://github.com/Ionaru/easy-markdown-editor/pull/417
[#411]: https://github.com/Ionaru/easy-markdown-editor/pull/411
[#394]: https://github.com/Ionaru/easy-markdown-editor/pull/394
[#393]: https://github.com/Ionaru/easy-markdown-editor/pull/393
[#389]: https://github.com/Ionaru/easy-markdown-editor/pull/389
[#388]: https://github.com/Ionaru/easy-markdown-editor/pull/388
[#384]: https://github.com/Ionaru/easy-markdown-editor/pull/384
[#364]: https://github.com/Ionaru/easy-markdown-editor/pull/364
[#358]: https://github.com/Ionaru/easy-markdown-editor/pull/358
[#357]: https://github.com/Ionaru/easy-markdown-editor/pull/357
[#322]: https://github.com/Ionaru/easy-markdown-editor/pull/322
[#316]: https://github.com/Ionaru/easy-markdown-editor/pull/316
[#313]: https://github.com/Ionaru/easy-markdown-editor/pull/313
[#311]: https://github.com/Ionaru/easy-markdown-editor/pull/311
[#308]: https://github.com/Ionaru/easy-markdown-editor/pull/308
[#298]: https://github.com/Ionaru/easy-markdown-editor/pull/298
[#293]: https://github.com/Ionaru/easy-markdown-editor/pull/293
[#286]: https://github.com/Ionaru/easy-markdown-editor/pull/286
[#285]: https://github.com/Ionaru/easy-markdown-editor/pull/285
[#284]: https://github.com/Ionaru/easy-markdown-editor/pull/284
[#280]: https://github.com/Ionaru/easy-markdown-editor/pull/280
[#277]: https://github.com/Ionaru/easy-markdown-editor/pull/277
[#272]: https://github.com/Ionaru/easy-markdown-editor/pull/272
[#267]: https://github.com/Ionaru/easy-markdown-editor/pull/267
[#253]: https://github.com/Ionaru/easy-markdown-editor/pull/253
[#250]: https://github.com/Ionaru/easy-markdown-editor/pull/250
[#249]: https://github.com/Ionaru/easy-markdown-editor/pull/249
[#244]: https://github.com/Ionaru/easy-markdown-editor/pull/244
[#235]: https://github.com/Ionaru/easy-markdown-editor/pull/235
[#225]: https://github.com/Ionaru/easy-markdown-editor/pull/225
[#224]: https://github.com/Ionaru/easy-markdown-editor/pull/224
[#223]: https://github.com/Ionaru/easy-markdown-editor/pull/223
[#222]: https://github.com/Ionaru/easy-markdown-editor/pull/222
[#196]: https://github.com/Ionaru/easy-markdown-editor/pull/196
[#184]: https://github.com/Ionaru/easy-markdown-editor/pull/184
[#181]: https://github.com/Ionaru/easy-markdown-editor/pull/181
[#175]: https://github.com/Ionaru/easy-markdown-editor/pull/175
[#173]: https://github.com/Ionaru/easy-markdown-editor/pull/173
[#170]: https://github.com/Ionaru/easy-markdown-editor/pull/170
[#169]: https://github.com/Ionaru/easy-markdown-editor/pull/169
[#150]: https://github.com/Ionaru/easy-markdown-editor/pull/150
[#147]: https://github.com/Ionaru/easy-markdown-editor/pull/147
[#143]: https://github.com/Ionaru/easy-markdown-editor/pull/143
[#141]: https://github.com/Ionaru/easy-markdown-editor/pull/141
[#139]: https://github.com/Ionaru/easy-markdown-editor/pull/139
[#132]: https://github.com/Ionaru/easy-markdown-editor/pull/132
[#123]: https://github.com/Ionaru/easy-markdown-editor/pull/123
[#109]: https://github.com/Ionaru/easy-markdown-editor/pull/109
[#106]: https://github.com/Ionaru/easy-markdown-editor/pull/106
[#101]: https://github.com/Ionaru/easy-markdown-editor/pull/101
[#97]: https://github.com/Ionaru/easy-markdown-editor/pull/97
[#95]: https://github.com/Ionaru/easy-markdown-editor/pull/95
[#93]: https://github.com/Ionaru/easy-markdown-editor/pull/93
[#75]: https://github.com/Ionaru/easy-markdown-editor/pull/75
[#71]: https://github.com/Ionaru/easy-markdown-editor/pull/71
[#54]: https://github.com/Ionaru/easy-markdown-editor/pull/54
[#31]: https://github.com/Ionaru/easy-markdown-editor/pull/31
[#27]: https://github.com/Ionaru/easy-markdown-editor/pull/27
[#19]: https://github.com/Ionaru/easy-markdown-editor/pull/19

<!-- Linked users -->

[@dependabot]: https://github.com/dependabot
[@wwsalmon]: https://github.com/wwsalmon
[@ChronosMasterOfAllTime]: https://github.com/ChronosMasterOfAllTime
[@deerboy]: https://github.com/deerboy
[@marekdedic]: https://github.com/marekdedic
[@emirotin]: https://github.com/emirotin
[@smundro]: https://github.com/smundro
[@Juupaa]: https://github.com/Juupaa
[@Fanvadar]: https://github.com/Fanvadar
[@danice]: https://github.com/danice
[@joahim]: https://github.com/joahim
[@nhymxu]: https://github.com/nhymxu
[@mbolli]: https://github.com/mbolli
[@ivictbor]: https://github.com/ivictbor
[@JoshuaLicense]: https://github.com/JoshuaLicense
[@czynskee]: https://github.com/czynskee
[@nick-denry]: https://github.com/nick-denry
[@StefKors]: https://github.com/StefKors
[@felipefdl]: https://github.com/felipefdl
[@A-312]: https://github.com/A-312
[@dima-bzz]: https://github.com/dima-bzz
[@firm1]: https://github.com/firm1
[@Situphen]: https://github.com/Situphen
[@t49tran]: https://github.com/t49tran
[@richtera]: https://github.com/richtera
[@jfly]: https://github.com/jfly
[@sperezp]: https://github.com/sperezp
[@JeroenvO]: https://github.com/JeroenvO
[@sn3p]: https://github.com/sn3p
[@roryok]: https://github.com/roryok
[@ysykzheng]: https://github.com/ysykzheng
[@roipoussiere]: https://github.com/roipoussiere
[@FranklinWhale]: https://github.com/FranklinWhale
[@Furgas]: https://github.com/Furgas
[@adamb70]: https://github.com/adamb70
[@Summon528]: https://github.com/Summon528
[@LeviticusMB]: https://github.com/LeviticusMB
[@n-3-0]: https://github.com/n-3-0
[@aphitiel]: https://github.com/aphitiel
[@sne11ius]: https://github.com/sne11ius
[@souljuse]: https://github.com/souljuse
[@ukjinjang]: https://github.com/ukjinjang
[@robjean9]: https://github.com/robjean9
[@Offerel]: https://github.com/Offerel
[@Zignature]: https://github.com/Zignature
[@kelvinj]: https://github.com/kelvinj
[@diego-gw]: https://github.com/diego-gw
[@danielok1993]: https://github.com/danielok1993
[@vanillajonathan]: https://github.com/vanillajonathan
[@LevitatingOrange]: https://github.com/LevitatingOrange
[@LoyalPotato]: https://github.com/LoyalPotato
[@kicksent]: https://github.com/kicksent
[@hlf20010508]: https://github.com/hlf20010508
[@ZsgsDesign]: https://github.com/ZsgsDesign
[@sghoweri]: https://github.com/sghoweri
[@borodean]: https://github.com/borodean
[@codingjoe]: https://github.com/codingjoe
[@mayraamaral]: https://github.com/mayraamaral
[@p1gp1g]: https://github.com/p1gp1g
[@robinvandernoord]: https://github.com/robinvandernoord
[@steve3ussr]: https://github.com/steve3ussr

<!-- Linked versions -->

[Unreleased]: https://github.com/Ionaru/easy-markdown-editor/compare/3.0.0-beta.1...HEAD
[3.0.0-beta.1]: https://github.com/Ionaru/easy-markdown-editor/compare/2.21.0...3.0.0-beta.1
[2.21.0]: https://github.com/Ionaru/easy-markdown-editor/compare/2.20.0...2.21.0
[2.20.0]: https://github.com/Ionaru/easy-markdown-editor/compare/2.19.0...2.20.0
[2.19.0]: https://github.com/Ionaru/easy-markdown-editor/compare/2.18.0...2.19.0
[2.18.0]: https://github.com/Ionaru/easy-markdown-editor/compare/2.17.0...2.18.0
[2.17.0]: https://github.com/Ionaru/easy-markdown-editor/compare/2.16.1...2.17.0
[2.16.1]: https://github.com/Ionaru/easy-markdown-editor/compare/2.16.0...2.16.1
[2.16.0]: https://github.com/Ionaru/easy-markdown-editor/compare/2.15.0...2.16.0
[2.15.0]: https://github.com/Ionaru/easy-markdown-editor/compare/2.14.0...2.15.0
[2.14.0]: https://github.com/Ionaru/easy-markdown-editor/compare/2.13.0...2.14.0
[2.13.0]: https://github.com/Ionaru/easy-markdown-editor/compare/2.12.1...2.13.0
[2.12.1]: https://github.com/Ionaru/easy-markdown-editor/compare/2.12.0...2.12.1
[2.12.0]: https://github.com/Ionaru/easy-markdown-editor/compare/2.11.0...2.12.0
[2.11.0]: https://github.com/Ionaru/easy-markdown-editor/compare/2.10.1...2.11.0
[2.10.1]: https://github.com/Ionaru/easy-markdown-editor/compare/2.10.0...2.10.1
[2.10.0]: https://github.com/Ionaru/easy-markdown-editor/compare/2.9.0...2.10.0
[2.9.0]: https://github.com/Ionaru/easy-markdown-editor/compare/2.8.0...2.9.0
[2.8.0]: https://github.com/Ionaru/easy-markdown-editor/compare/2.7.0...2.8.0
[2.7.0]: https://github.com/Ionaru/easy-markdown-editor/compare/2.6.1...2.7.0
[2.6.1]: https://github.com/Ionaru/easy-markdown-editor/compare/2.6.0...2.6.1
[2.6.0]: https://github.com/Ionaru/easy-markdown-editor/compare/2.5.1...2.6.0
[2.5.1]: https://github.com/Ionaru/easy-markdown-editor/compare/2.5.0...2.5.1
[2.5.0]: https://github.com/Ionaru/easy-markdown-editor/compare/2.4.2...2.5.0
[2.4.2]: https://github.com/Ionaru/easy-markdown-editor/compare/2.4.1...2.4.2
[2.4.1]: https://github.com/Ionaru/easy-markdown-editor/compare/2.4.0...2.4.1
[2.4.0]: https://github.com/Ionaru/easy-markdown-editor/compare/2.2.2...2.4.0
[2.2.2]: https://github.com/Ionaru/easy-markdown-editor/compare/2.2.1...2.2.2
[2.2.1]: https://github.com/Ionaru/easy-markdown-editor/compare/2.0.1...2.2.1
[2.0.1]: https://github.com/Ionaru/easy-markdown-editor/compare/2.0.0...2.0.1
[2.0.0]: https://github.com/Ionaru/easy-markdown-editor/compare/1.11.2...2.0.0
