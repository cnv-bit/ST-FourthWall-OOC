export const EXT_ID = 'STFourthWallOOC';
export const EXT_FOLDER = 'third-party/ST-FourthWall-OOC';
export const STREAM_SESSION_ID = 'xb10';

export const DEFAULT_SETTINGS = {
    enabled: true,
    stream: false,
    maxChatLayers: 12,
    maxOocTurns: 10,
    maxInputTokens: 32000,
    ui: {
        floatButtonSide: 'right',
        floatButtonTopRatio: 0.5,
    },
};

export const DOM_IDS = {
    button: 'st-fw-ooc-float-btn',
    overlay: 'st-fw-ooc-overlay',
    panel: 'st-fw-ooc-panel',
    iframe: 'st-fw-ooc-iframe',
};

export const FRAME_TYPES = {
    ready: 'ST_FW_OOC_FRAME_READY',
    init: 'ST_FW_OOC_INIT_DATA',
    send: 'ST_FW_OOC_SEND_MESSAGE',
    promptPreview: 'ST_FW_OOC_PROMPT_PREVIEW',
    promptPreviewReady: 'ST_FW_OOC_PROMPT_PREVIEW_READY',
    promptPreviewError: 'ST_FW_OOC_PROMPT_PREVIEW_ERROR',
    confirmSend: 'ST_FW_OOC_CONFIRM_SEND',
    editMessage: 'ST_FW_OOC_EDIT_MESSAGE',
    deleteMessage: 'ST_FW_OOC_DELETE_MESSAGE',
    cancel: 'ST_FW_OOC_CANCEL_GENERATION',
    close: 'ST_FW_OOC_CLOSE',
    worldSelect: 'ST_FW_OOC_WORLD_SELECT',
    entrySelect: 'ST_FW_OOC_ENTRY_SELECT',
    memoryWorldSelect: 'ST_FW_OOC_MEMORY_WORLD_SELECT',
    memoryEntrySelect: 'ST_FW_OOC_MEMORY_ENTRY_SELECT',
    settingsUpdate: 'ST_FW_OOC_SETTINGS_UPDATE',
    panelDragStart: 'ST_FW_OOC_PANEL_DRAG_START',
    panelDragMove: 'ST_FW_OOC_PANEL_DRAG_MOVE',
    panelDragEnd: 'ST_FW_OOC_PANEL_DRAG_END',
    historyUpdated: 'ST_FW_OOC_HISTORY_UPDATED',
    worldData: 'ST_FW_OOC_WORLD_DATA',
    streamStart: 'ST_FW_OOC_STREAM_START',
    generationWaiting: 'ST_FW_OOC_GENERATION_WAITING',
    streamUpdate: 'ST_FW_OOC_STREAM_UPDATE',
    streamComplete: 'ST_FW_OOC_STREAM_COMPLETE',
    generationCancelled: 'ST_FW_OOC_GENERATION_CANCELLED',
    generationError: 'ST_FW_OOC_GENERATION_ERROR',
};
