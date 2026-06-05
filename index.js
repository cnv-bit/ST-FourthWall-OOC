import { extension_settings } from '../../../extensions.js';
import { saveSettingsDebounced, eventSource, event_types } from '../../../../script.js';
import { EXT_ID, DEFAULT_SETTINGS } from './src/constants.js';
import { createFloatingButton, removeFloatingButton } from './src/floating-button.js';
import { showOverlay, hideOverlay, postInitData, isOverlayOpen } from './src/iframe-bridge.js';
import { cancelGeneration } from './src/generation.js';
import { getStore, getCurrentTargetName, getBridgeStatus } from './src/storage.js';

function ensureSettings() {
    extension_settings[EXT_ID] ||= {};
    extension_settings[EXT_ID] = {
        ...DEFAULT_SETTINGS,
        ...extension_settings[EXT_ID],
        ui: {
            ...DEFAULT_SETTINGS.ui,
            ...(extension_settings[EXT_ID].ui || {}),
        },
    };
    saveSettingsDebounced?.();
    return extension_settings[EXT_ID];
}

function buildInitData() {
    const settings = ensureSettings();
    const store = getStore();
    return {
        settings,
        store,
        targetName: getCurrentTargetName(),
        bridge: getBridgeStatus(),
    };
}

function refreshFrameData() {
    if (isOverlayOpen()) {
        postInitData(buildInitData());
    }
}

function init() {
    const settings = ensureSettings();
    if (!settings.enabled) return;

    createFloatingButton({
        onOpen: () => showOverlay(buildInitData()),
    });

    eventSource?.on?.(event_types.CHAT_CHANGED, () => {
        cancelGeneration();
        if (isOverlayOpen()) {
            hideOverlay();
        }
    });

    eventSource?.on?.(event_types.APP_READY, refreshFrameData);
}

try {
    init();
} catch (error) {
    console.error('[Fourth Wall OOC] init failed:', error);
    removeFloatingButton();
}
