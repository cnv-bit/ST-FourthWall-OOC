import { DOM_IDS, EXT_FOLDER, FRAME_TYPES } from './constants.js';
import { startGeneration, confirmGeneration, cancelGeneration, setFramePoster } from './generation.js';
import { deleteHistoryMessage, editHistoryMessage, getBridgeStatus, getCurrentTargetName, getSettings, getStore, updateSettings } from './storage.js';
import { getWorldbookData, setSelectedMemoryWorldbookEntry, setSelectedWorldbookEntry } from './worldbook.js';
import { chat_completion_sources, getChatCompletionModel, oai_settings } from '../../../../openai.js';

let iframeWindow = null;
let panelDragState = null;
let panelResizeState = null;

function getIframePath() {
    return `scripts/extensions/${EXT_FOLDER}/iframe/ooc-chat.html`;
}

export function isOverlayOpen() {
    return !!document.getElementById(DOM_IDS.overlay);
}

export function postToFrame(payload) {
    const frame = document.getElementById(DOM_IDS.iframe);
    const target = frame?.contentWindow || iframeWindow;
    target?.postMessage?.({
        source: 'STFourthWallOOC',
        ...payload,
    }, window.location.origin);
}

function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
}

function getPanelRect() {
    const panel = document.getElementById(DOM_IDS.panel);
    if (!panel) return null;
    const rect = panel.getBoundingClientRect();
    return {
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
    };
}

function applyPanelRect(rect) {
    const panel = document.getElementById(DOM_IDS.panel);
    if (!panel) return;
    const minWidth = 320;
    const minHeight = 360;
    const maxWidth = Math.max(minWidth, window.innerWidth - 16);
    const maxHeight = Math.max(minHeight, window.innerHeight - 16);
    const width = clamp(rect.width, minWidth, maxWidth);
    const height = clamp(rect.height, minHeight, maxHeight);
    const left = clamp(rect.left, 8, window.innerWidth - width - 8);
    const top = clamp(rect.top, 8, window.innerHeight - height - 8);

    panel.style.left = `${left}px`;
    panel.style.top = `${top}px`;
    panel.style.right = 'auto';
    panel.style.width = `${width}px`;
    panel.style.height = `${height}px`;
}

function createResizeHandles(panel) {
    ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'].forEach((edge) => {
        const handle = document.createElement('div');
        handle.className = 'st-fw-ooc-resize-handle';
        handle.dataset.edge = edge;
        handle.addEventListener('pointerdown', (event) => startPanelResize(event, edge));
        panel.appendChild(handle);
    });
}

function startPanelResize(event, edge) {
    const panel = document.getElementById(DOM_IDS.panel);
    const rect = getPanelRect();
    if (!panel || !rect) return;
    event.preventDefault();
    event.stopPropagation();
    panel.classList.add('resizing');
    panelResizeState = {
        edge,
        startX: event.clientX,
        startY: event.clientY,
        rect,
    };
    window.addEventListener('pointermove', handlePanelResizeMove);
    window.addEventListener('pointerup', stopPanelResize, { once: true });
}

function handlePanelResizeMove(event) {
    if (!panelResizeState) return;
    const { edge, startX, startY, rect } = panelResizeState;
    const dx = event.clientX - startX;
    const dy = event.clientY - startY;
    const next = { ...rect };

    if (edge.includes('e')) next.width = rect.width + dx;
    if (edge.includes('s')) next.height = rect.height + dy;
    if (edge.includes('w')) {
        next.left = rect.left + dx;
        next.width = rect.width - dx;
    }
    if (edge.includes('n')) {
        next.top = rect.top + dy;
        next.height = rect.height - dy;
    }

    applyPanelRect(next);
}

function stopPanelResize() {
    document.getElementById(DOM_IDS.panel)?.classList.remove('resizing');
    panelResizeState = null;
    window.removeEventListener('pointermove', handlePanelResizeMove);
}

function startPanelDrag() {
    const panel = document.getElementById(DOM_IDS.panel);
    const rect = getPanelRect();
    if (!panel || !rect) return;
    panel.classList.add('dragging');
    panelDragState = { rect };
}

function movePanelDrag(dx, dy) {
    if (!panelDragState) return;
    applyPanelRect({
        ...panelDragState.rect,
        left: panelDragState.rect.left + Number(dx || 0),
        top: panelDragState.rect.top + Number(dy || 0),
    });
}

function stopPanelDrag() {
    document.getElementById(DOM_IDS.panel)?.classList.remove('dragging');
    panelDragState = null;
}

setFramePoster(postToFrame);

function getGenerationRuntimeStatus() {
    const source = oai_settings?.chat_completion_source;
    if (source === chat_completion_sources.VERTEXAI) {
        return {
            available: true,
            message: '',
            source,
            model: getChatCompletionModel?.(),
            mode: 'st_quiet',
        };
    }
    return {
        ...getBridgeStatus(),
        source,
        model: getChatCompletionModel?.(),
        mode: 'littlewhitebox',
    };
}

export function postInitData(initData) {
    const store = getStore();
    postToFrame({
        type: FRAME_TYPES.init,
        ...initData,
        bridge: getGenerationRuntimeStatus(),
        targetName: getCurrentTargetName(),
        store,
        settings: getSettings(),
    });
    getWorldbookData(store.selectedWorldbook).then((worldData) => {
        postToFrame({
            type: FRAME_TYPES.worldData,
            selector: 'character',
            ...worldData,
            selectedUid: store.selectedCharacterEntries?.[0]?.uid ?? '',
        });
    }).catch(() => {
        postToFrame({
            type: FRAME_TYPES.worldData,
            selector: 'character',
            books: [],
            selectedBook: '',
            entries: [],
            error: '世界书列表读取失败。',
        });
    });
    getWorldbookData(store.selectedMemoryWorldbook).then((worldData) => {
        postToFrame({
            type: FRAME_TYPES.worldData,
            selector: 'memory',
            ...worldData,
            selectedUid: store.selectedMemoryEntries?.[0]?.uid ?? '',
        });
    }).catch(() => {
        postToFrame({
            type: FRAME_TYPES.worldData,
            selector: 'memory',
            books: [],
            selectedBook: '',
            entries: [],
            error: '历史记忆世界书列表读取失败。',
        });
    });
}

function handleMessage(event) {
    if (event.origin !== window.location.origin) return;
    const data = event.data || {};
    if (data.source !== 'STFourthWallOOCFrame') return;

    switch (data.type) {
        case FRAME_TYPES.ready:
            iframeWindow = event.source;
            postInitData({});
            break;
        case FRAME_TYPES.send:
            startGeneration(data.message);
            break;
        case FRAME_TYPES.confirmSend:
            confirmGeneration(data.previewId);
            break;
        case FRAME_TYPES.editMessage:
            postToFrame({
                type: FRAME_TYPES.historyUpdated,
                store: editHistoryMessage(data.messageId, data.content),
            });
            break;
        case FRAME_TYPES.deleteMessage:
            postToFrame({
                type: FRAME_TYPES.historyUpdated,
                store: deleteHistoryMessage(data.messageId),
            });
            break;
        case FRAME_TYPES.settingsUpdate:
            postToFrame({
                type: FRAME_TYPES.init,
                bridge: getGenerationRuntimeStatus(),
                targetName: getCurrentTargetName(),
                store: getStore(),
                settings: updateSettings(data.settings || {}),
            });
            break;
        case FRAME_TYPES.panelDragStart:
            startPanelDrag();
            break;
        case FRAME_TYPES.panelDragMove:
            movePanelDrag(data.dx, data.dy);
            break;
        case FRAME_TYPES.panelDragEnd:
            stopPanelDrag();
            break;
        case FRAME_TYPES.cancel:
            cancelGeneration();
            break;
        case FRAME_TYPES.worldSelect:
            getWorldbookData(data.bookName).then((worldData) => {
                const store = setSelectedWorldbookEntry(worldData.selectedBook, '', worldData.entries);
                postToFrame({
                    type: FRAME_TYPES.historyUpdated,
                    store,
                });
                postToFrame({
                    type: FRAME_TYPES.worldData,
                    selector: 'character',
                    ...worldData,
                    selectedUid: '',
                });
            }).catch(() => {
                postToFrame({
                    type: FRAME_TYPES.worldData,
                    selector: 'character',
                    books: [],
                    selectedBook: '',
                    entries: [],
                    selectedUid: '',
                    error: '世界书条目读取失败。',
                });
            });
            break;
        case FRAME_TYPES.entrySelect:
            getWorldbookData(data.bookName).then((worldData) => {
                const store = setSelectedWorldbookEntry(worldData.selectedBook, data.uid, worldData.entries);
                postToFrame({
                    type: FRAME_TYPES.historyUpdated,
                    store,
                });
                postToFrame({
                    type: FRAME_TYPES.worldData,
                    selector: 'character',
                    ...worldData,
                    selectedUid: store.selectedCharacterEntries?.[0]?.uid ?? '',
                });
            }).catch(() => {
                postToFrame({
                    type: FRAME_TYPES.worldData,
                    selector: 'character',
                    books: [],
                    selectedBook: '',
                    entries: [],
                    selectedUid: '',
                    error: '世界书条目选择失败。',
                });
            });
            break;
        case FRAME_TYPES.memoryWorldSelect:
            getWorldbookData(data.bookName).then((worldData) => {
                const store = setSelectedMemoryWorldbookEntry(worldData.selectedBook, '', worldData.entries);
                postToFrame({
                    type: FRAME_TYPES.historyUpdated,
                    store,
                });
                postToFrame({
                    type: FRAME_TYPES.worldData,
                    selector: 'memory',
                    ...worldData,
                    selectedUid: '',
                });
            }).catch(() => {
                postToFrame({
                    type: FRAME_TYPES.worldData,
                    selector: 'memory',
                    books: [],
                    selectedBook: '',
                    entries: [],
                    selectedUid: '',
                    error: '历史记忆世界书条目读取失败。',
                });
            });
            break;
        case FRAME_TYPES.memoryEntrySelect:
            getWorldbookData(data.bookName).then((worldData) => {
                const store = setSelectedMemoryWorldbookEntry(worldData.selectedBook, data.uid, worldData.entries);
                postToFrame({
                    type: FRAME_TYPES.historyUpdated,
                    store,
                });
                postToFrame({
                    type: FRAME_TYPES.worldData,
                    selector: 'memory',
                    ...worldData,
                    selectedUid: store.selectedMemoryEntries?.[0]?.uid ?? '',
                });
            }).catch(() => {
                postToFrame({
                    type: FRAME_TYPES.worldData,
                    selector: 'memory',
                    books: [],
                    selectedBook: '',
                    entries: [],
                    selectedUid: '',
                    error: '历史记忆世界书条目选择失败。',
                });
            });
            break;
        case FRAME_TYPES.close:
            hideOverlay();
            break;
        default:
            break;
    }
}

export function showOverlay(initData = {}) {
    if (isOverlayOpen()) {
        postInitData(initData);
        return;
    }

    const overlay = document.createElement('div');
    overlay.id = DOM_IDS.overlay;

    const panel = document.createElement('div');
    panel.id = DOM_IDS.panel;
    createResizeHandles(panel);

    const iframe = document.createElement('iframe');
    iframe.id = DOM_IDS.iframe;
    iframe.src = getIframePath();
    iframe.title = 'Fourth Wall OOC';
    iframe.setAttribute('allow', 'clipboard-write');

    panel.appendChild(iframe);
    overlay.appendChild(panel);
    document.body.appendChild(overlay);

    window.addEventListener('message', handleMessage);
    iframe.addEventListener('load', () => postInitData(initData), { once: true });
}

export function hideOverlay() {
    cancelGeneration();
    window.removeEventListener('message', handleMessage);
    iframeWindow = null;
    document.getElementById(DOM_IDS.overlay)?.remove();
}
