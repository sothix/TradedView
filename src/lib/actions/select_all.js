/**
 * Clicking into the box selects what's in it, so typing replaces it (quick edits). The click's mouseup
 * would undo the selection in some browsers, so that one is stopped.
 * @param {HTMLInputElement} node
 */
export function select_all(node) {
    let just_focused = false;
    const focus = () => {
        just_focused = true;
        node.select();
    };
    /** @param {MouseEvent} e */
    const mouseup = (e) => {
        if (just_focused) e.preventDefault();
        just_focused = false;
    };
    node.addEventListener('focus', focus);
    node.addEventListener('mouseup', mouseup);
    return {
        destroy() {
            node.removeEventListener('focus', focus);
            node.removeEventListener('mouseup', mouseup);
        }
    };
}
