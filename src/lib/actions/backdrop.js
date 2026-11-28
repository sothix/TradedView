// @ts-check
/**
 * A pop-up's dimmed background closes it - on a click that STARTS and ENDS on the background itself.
 *
 * `onclick={(e) => e.target === e.currentTarget && close()}` is not enough (the user, 17 Nov 2026: "when I
 * highlight some gate details starting in the middle of the text box and dragging backwards the edit card
 * suddenly closes"): press the mouse inside the box, drag out over the background and let go, and the browser
 * fires `click` on the element both ends have in common - the background. Selecting text backwards past the
 * edge of a pop-up closed it. The other way round is the same: pressed on the background and let go inside the
 * box, the click lands on the background too (review, 17 Nov 2026). So where the press began AND where it was
 * let go are remembered, and only both on the background count.
 *
 * `<div class="fixed inset-0 ..." use:backdrop={() => (open = false)}>`
 * @param {HTMLElement} node the background @param {() => void} close
 */
export function backdrop(node, close) {
    let pressed_here = false;
    let released_here = false;
    /** @param {Event} e */
    const down = (e) => {
        pressed_here = e.target === node;
        released_here = false;
    };
    /** @param {Event} e */
    const up = (e) => {
        released_here = e.target === node;
    };
    /** @param {Event} e */
    const click = (e) => {
        const ok = pressed_here && released_here && e.target === node;
        pressed_here = false;
        released_here = false;
        if (ok) close();
    };
    node.addEventListener('pointerdown', down);
    node.addEventListener('pointerup', up);
    node.addEventListener('click', click);
    return {
        /** @param {() => void} next */
        update(next) {
            close = next;
        },
        destroy() {
            node.removeEventListener('pointerdown', down);
            node.removeEventListener('pointerup', up);
            node.removeEventListener('click', click);
        }
    };
}
