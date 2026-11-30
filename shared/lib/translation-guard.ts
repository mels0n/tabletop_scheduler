/**
 * Keeps React alive under browser page translation.
 *
 * Google Translate (Chrome, Edge) replaces text nodes with <font> elements. When React
 * later updates or removes a node it still holds, the DOM call throws NotFoundError
 * ("Failed to execute 'removeChild' on 'Node'") and the page goes blank. This applies the
 * widely used workaround from facebook/react#11538: ignore a removeChild or insertBefore
 * whose node is no longer a child of the parent it is called on.
 *
 * The patch is deliberately global and also hides genuine DOM bugs of the same shape,
 * see docs/adr/0008-browser-translation-instead-of-i18n.md.
 */

const INSTALLED = Symbol.for("tabletop.translationGuard");

type Guarded = typeof Node & { [INSTALLED]?: boolean };

/** Patches Node.prototype once. Safe to call repeatedly and on the server (no-op). */
export function installTranslationGuard(): void {
    if (typeof window === "undefined" || typeof Node === "undefined") return;
    const proto = Node.prototype;
    const marker = Node as Guarded;
    if (marker[INSTALLED]) return;
    marker[INSTALLED] = true;

    const originalRemoveChild = proto.removeChild;
    proto.removeChild = function removeChild<T extends Node>(this: Node, child: T): T {
        if (child.parentNode !== this) return child;
        return originalRemoveChild.call(this, child) as T;
    };

    const originalInsertBefore = proto.insertBefore;
    proto.insertBefore = function insertBefore<T extends Node>(this: Node, newNode: T, referenceNode: Node | null): T {
        // The reference was swapped out by translation: append rather than throw.
        if (referenceNode && referenceNode.parentNode !== this) {
            return originalInsertBefore.call(this, newNode, null) as T;
        }
        return originalInsertBefore.call(this, newNode, referenceNode) as T;
    };
}
