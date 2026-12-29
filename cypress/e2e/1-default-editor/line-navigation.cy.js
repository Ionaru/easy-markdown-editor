/// <reference types="cypress" />

// Use the focused input so the key press does not reposition the cursor.
function press(cm, key, shiftKey = false) {
    const input = cm.getInputField();
    const win = input.ownerDocument.defaultView;
    input.dispatchEvent(new win.KeyboardEvent('keydown', {
        key,
        keyCode: key === 'Home' ? 36 : 35,
        shiftKey,
        bubbles: true,
        cancelable: true,
    }));
}

describe('Home and End on wrapped lines', () => {
    beforeEach(() => {
        cy.visit(__dirname + '/index.html');
    });

    for (const direction of ['ltr', 'rtl']) {
        it('moves and extends selections within the current visual line in ' + direction, () => {
            cy.get('.CodeMirror').then(([wrapper]) => {
                const cm = wrapper.CodeMirror;
                cm.setOption('direction', direction);
                cm.setSize(240, 300);
                cm.setValue((direction === 'ltr' ? 'An example paragraph ' : 'פסקה לדוגמה ').repeat(20));
                cm.focus();
                cm.refresh();

                // Choose a point in the second row without assuming a font size.
                const first = cm.cursorCoords({ line: 0, ch: 0 }, 'local');
                const middle = cm.coordsChar({ left: 100, top: first.bottom + 5 }, 'local');
                cm.setCursor(middle);
                const row = cm.cursorCoords(null, 'local').top;
                expect(row).to.be.greaterThan(first.top);

                for (const key of ['Home', 'End']) {
                    cm.setCursor(middle);
                    press(cm, key);
                    const edge = cm.getCursor().ch;
                    expect(cm.cursorCoords(null, 'local').top).to.equal(row);
                    if (key === 'Home') {
                        expect(edge).to.be.lessThan(middle.ch);
                    } else {
                        expect(edge).to.be.greaterThan(middle.ch);
                    }
                    cm.setCursor(middle);
                    press(cm, key, true);
                    expect(cm.getCursor('anchor').ch).to.equal(middle.ch);
                    expect(cm.getCursor().ch).to.equal(edge);
                }
            });
        });
    }

    it('preserves smart Home and logical End when wrapping is disabled', () => {
        cy.get('.CodeMirror').then(([wrapper]) => {
            const cm = wrapper.CodeMirror;
            cm.setSize(240, 200);
            cm.setValue('    ' + 'word '.repeat(50));
            cm.setOption('lineWrapping', false);
            cm.focus();
            cm.setCursor(0, 8);
            press(cm, 'Home');
            expect(cm.getCursor().ch).to.equal(4);
            press(cm, 'Home');
            expect(cm.getCursor().ch).to.equal(0);
            press(cm, 'End');
            expect(cm.getCursor().ch).to.equal(cm.getValue().length);
        });
    });

    it('lets a configured shortcut take precedence over visual navigation', () => {
        cy.window().then((win) => {
            const element = win.document.createElement('textarea');
            win.document.body.appendChild(element);
            const editor = new win.EasyMDE({
                element,
                shortcuts: { toggleBold: 'End' },
                spellChecker: false,
            });
            const cm = editor.codemirror;
            cm.setValue('word');
            cm.focus();
            cm.execCommand('selectAll');
            press(cm, 'End');
            expect(cm.getValue()).to.equal('**word**');
            editor.toTextArea();
        });
    });
});
