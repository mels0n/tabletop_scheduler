// @vitest-environment jsdom
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { render, act } from '@testing-library/react';
import { useState } from 'react';

/** Replaces every text node the way Google Translate does: <font><font>text</font></font>. */
function simulateTranslation(root: Node) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes: Text[] = [];
    while (walker.nextNode()) nodes.push(walker.currentNode as Text);
    for (const node of nodes) {
        const outer = document.createElement('font');
        const inner = document.createElement('font');
        inner.textContent = node.textContent;
        outer.appendChild(inner);
        node.parentNode!.replaceChild(outer, node);
    }
}

function Toggle() {
    const [on, setOn] = useState(true);
    const [items, setItems] = useState(['a', 'b', 'c']);
    return (
        <div>
            {on && 'Your vote is saved'}
            <button onClick={() => setOn(false)}>hide</button>
            <button onClick={() => setOn(true)}>show</button>
            <p>Players: {items.length}</p>
            <ul>{items.map((i) => <li key={i}>{i}</li>)}</ul>
            <button onClick={() => setItems(['a'])}>shrink</button>
        </div>
    );
}

/** Conditional text followed by a sibling text node: React inserts "A" before the "B" node. */
function Sibling() {
    const [on, setOn] = useState(true);
    return (
        <div>
            {on && 'A'}
            {'B'}
            <button onClick={() => setOn(false)}>hide</button>
            <button onClick={() => setOn(true)}>show</button>
        </div>
    );
}

async function runSiblingScenario() {
    const { container, getByText } = render(<Sibling />);
    simulateTranslation(container);
    await act(async () => { getByText('hide').click(); });
    await act(async () => { getByText('show').click(); });
    return container;
}

async function runScenario() {
    const { container, getByText } = render(<Toggle />);
    simulateTranslation(container);
    await act(async () => { getByText('hide').click(); });
    await act(async () => { getByText('show').click(); });
    await act(async () => { getByText('shrink').click(); });
    return container;
}

describe('simulated page translation', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    // Order is intentional: the without-guard reproductions must run before the guard is
    // installed in the nested describe below, because the patch is global and permanent.
    it('breaks React without the guard (reproduction)', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        await expect(runScenario()).rejects.toThrow();
    });

    it('breaks React on insertBefore without the guard (reproduction)', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        await expect(runSiblingScenario()).rejects.toThrow();
    });

    describe('with the guard installed', () => {
        beforeAll(async () => {
            const { installTranslationGuard } = await import('./translation-guard');
            installTranslationGuard();
        });

        it('keeps updating without throwing', async () => {
            await expect(runScenario()).resolves.toBeDefined();
        });

        it('keeps inserting next to a translated sibling', async () => {
            const container = await runSiblingScenario();
            expect(container.textContent).toContain('A');
            expect(container.textContent).toContain('B');
        });

        it('appends when the reference node is no longer a child', () => {
            const parent = document.createElement('div');
            const detached = document.createElement('i');
            const added = document.createElement('b');
            expect(() => parent.insertBefore(added, detached)).not.toThrow();
            expect(parent.insertBefore(added, detached)).toBe(added);
            expect(added.parentNode).toBe(parent);
            expect(parent.lastChild).toBe(added);
        });

        it('is idempotent', async () => {
            const { installTranslationGuard } = await import('./translation-guard');
            const patched = Node.prototype.removeChild;
            installTranslationGuard();
            expect(Node.prototype.removeChild).toBe(patched);
        });

        it('still removes and inserts real children', () => {
            const parent = document.createElement('div');
            const a = document.createElement('i');
            const b = document.createElement('b');
            parent.appendChild(a);
            parent.insertBefore(b, a);
            expect(parent.firstChild).toBe(b);
            parent.removeChild(b);
            expect(parent.childNodes.length).toBe(1);
        });
    });
});
