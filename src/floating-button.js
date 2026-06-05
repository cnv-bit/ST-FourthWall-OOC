import { DOM_IDS } from './constants.js';

let dragState = null;

function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
}

export function createFloatingButton({ onOpen }) {
    if (document.getElementById(DOM_IDS.button)) return;

    const button = document.createElement('button');
    button.id = DOM_IDS.button;
    button.type = 'button';
    button.title = 'OOC 皮下交流';
    button.setAttribute('aria-label', 'OOC 皮下交流');
    button.innerHTML = '<span>OOC</span>';

    const savedTop = Number(localStorage.getItem('st_fw_ooc_float_top') || '');
    button.style.top = Number.isFinite(savedTop) ? `${savedTop}px` : '50%';

    button.addEventListener('pointerdown', (event) => {
        dragState = {
            startX: event.clientX,
            startY: event.clientY,
            moved: false,
            top: button.getBoundingClientRect().top,
        };
        button.setPointerCapture?.(event.pointerId);
    }, { passive: true });

    button.addEventListener('pointermove', (event) => {
        if (!dragState) return;
        const dy = event.clientY - dragState.startY;
        if (Math.abs(dy) > 3 || Math.abs(event.clientX - dragState.startX) > 3) {
            dragState.moved = true;
        }
        const nextTop = clamp(dragState.top + dy, 72, window.innerHeight - 72);
        button.style.top = `${nextTop}px`;
    }, { passive: true });

    button.addEventListener('pointerup', (event) => {
        const shouldOpen = !dragState?.moved;
        const top = button.getBoundingClientRect().top;
        localStorage.setItem('st_fw_ooc_float_top', String(Math.round(top)));
        dragState = null;
        button.releasePointerCapture?.(event.pointerId);
        if (shouldOpen) onOpen?.();
    }, { passive: true });

    button.addEventListener('pointercancel', () => {
        dragState = null;
    }, { passive: true });

    document.body.appendChild(button);
}

export function removeFloatingButton() {
    document.getElementById(DOM_IDS.button)?.remove();
}
