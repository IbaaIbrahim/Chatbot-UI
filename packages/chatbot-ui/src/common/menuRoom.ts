/** Room left between a menu and the edge that clips it. */
const EDGE_GAP_PX = 8;

/** The box a menu must fit in, in the viewport's coordinates. */
export interface MenuBounds {
    top: number;
    bottom: number;
    left: number;
    right: number;
}

/**
 * The nearest ancestor that hides its overflow. Found by looking, not by class
 * name: the chat's three modes and a host's own layout clip at different boxes.
 */
export function findClippingAncestor(element: HTMLElement): HTMLElement | null {
    let current = element.parentElement;
    while (current && current !== document.body) {
        if (window.getComputedStyle(current).overflowY !== 'visible') return current;
        current = current.parentElement;
    }
    return null;
}

/**
 * Where a menu under `element` may be drawn: inside the box that clips it and
 * the window, short of their edges. A size taken from the window alone is
 * larger than a floating chat, and the excess is clipped rather than scrolled.
 */
export function menuBounds(element: HTMLElement): MenuBounds {
    const clip = findClippingAncestor(element)?.getBoundingClientRect();
    return {
        top: Math.max(clip?.top ?? 0, 0) + EDGE_GAP_PX,
        bottom: Math.min(clip?.bottom ?? window.innerHeight, window.innerHeight) - EDGE_GAP_PX,
        left: Math.max(clip?.left ?? 0, 0) + EDGE_GAP_PX,
        right: Math.min(clip?.right ?? window.innerWidth, window.innerWidth) - EDGE_GAP_PX,
    };
}
