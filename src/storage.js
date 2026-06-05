import { extension_settings, getContext, saveMetadataDebounced } from '../../../../extensions.js';
import { chat_metadata, name2, saveSettingsDebounced } from '../../../../../script.js';
import { EXT_ID, DEFAULT_SETTINGS } from './constants.js';

function getChatIdSafe() {
    const ctx = getContext?.() || {};
    return ctx.chatId || ctx.groupId || ctx.characterId || 'global';
}

export function getCurrentTargetName() {
    const ctx = getContext?.() || {};
    const candidate = ctx.name2 || name2;
    return String(candidate || 'Assistant').trim() || 'Assistant';
}

export function getSettings() {
    extension_settings[EXT_ID] ||= {};
    extension_settings[EXT_ID] = {
        ...DEFAULT_SETTINGS,
        ...extension_settings[EXT_ID],
        ui: {
            ...DEFAULT_SETTINGS.ui,
            ...(extension_settings[EXT_ID].ui || {}),
        },
    };
    return extension_settings[EXT_ID];
}

export function updateSettings(patch = {}) {
    const settings = getSettings();
    if (patch.maxChatLayers !== undefined) {
        settings.maxChatLayers = Math.max(1, Math.min(200, Number(patch.maxChatLayers) || DEFAULT_SETTINGS.maxChatLayers));
    }
    if (patch.maxOocTurns !== undefined) {
        settings.maxOocTurns = Math.max(1, Math.min(100, Number(patch.maxOocTurns) || DEFAULT_SETTINGS.maxOocTurns));
    }
    if (patch.maxInputTokens !== undefined) {
        settings.maxInputTokens = Math.max(1000, Math.min(32000, Number(patch.maxInputTokens) || DEFAULT_SETTINGS.maxInputTokens));
    }
    saveSettingsDebounced?.();
    return settings;
}

export function getStore(chatId = getChatIdSafe()) {
    chat_metadata[chatId] ||= {};
    chat_metadata[chatId].extensions ||= {};
    chat_metadata[chatId].extensions[EXT_ID] ||= {};

    const store = chat_metadata[chatId].extensions[EXT_ID];
    store.sessions ||= [{
        id: 'default',
        name: 'Default',
        createdAt: Date.now(),
        target: {
            mode: 'currentCharacter',
            name: getCurrentTargetName(),
        },
        history: [],
    }];
    store.activeSessionId ||= store.sessions[0]?.id || 'default';
    store.selectedWorldbook ||= '';
    store.selectedMemoryWorldbook ||= '';
    store.selectedCharacterEntries ||= [];
    store.selectedMemoryEntries ||= [];
    store.selectedSummaryEntries ||= [];
    store.memories ||= [];
    store.summaries ||= [];

    const active = getActiveSession(store);
    active.target ||= { mode: 'currentCharacter', name: getCurrentTargetName() };
    active.target.name = getCurrentTargetName();
    active.history ||= [];
    active.history.forEach((message, index) => {
        message.id ||= `legacy_${Date.now()}_${index}_${Math.random().toString(36).slice(2, 8)}`;
    });

    return store;
}

export function getActiveSession(store = getStore()) {
    let session = store.sessions.find(item => item.id === store.activeSessionId);
    if (!session) {
        session = store.sessions[0];
        store.activeSessionId = session.id;
    }
    return session;
}

export function appendHistory(role, content, extra = {}) {
    const settings = getSettings();
    const store = getStore();
    const session = getActiveSession(store);
    session.history.push({
        id: `msg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        role,
        content: String(content ?? ''),
        ts: Date.now(),
        ...extra,
    });

    const maxItems = Math.max(2, Number(settings.maxOocTurns || 20) * 2);
    if (session.history.length > maxItems) {
        session.history.splice(0, session.history.length - maxItems);
    }

    saveMetadataDebounced?.();
    return store;
}

export function editHistoryMessage(messageId, content) {
    const store = getStore();
    const session = getActiveSession(store);
    const message = session.history.find(item => String(item.id || '') === String(messageId || ''));
    if (!message || message.pending) return store;
    message.content = String(content ?? '');
    message.editedAt = Date.now();
    saveMetadataDebounced?.();
    return store;
}

export function deleteHistoryMessage(messageId) {
    const store = getStore();
    const session = getActiveSession(store);
    const index = session.history.findIndex(item => String(item.id || '') === String(messageId || ''));
    if (index === -1) return store;
    session.history.splice(index, 1);
    saveMetadataDebounced?.();
    return store;
}

export function replaceLastAssistant(content, extra = {}) {
    const store = getStore();
    const session = getActiveSession(store);
    for (let i = session.history.length - 1; i >= 0; i--) {
        if (session.history[i].role === 'assistant') {
            session.history[i] = {
                ...session.history[i],
                content: String(content ?? ''),
                ...extra,
            };
            saveMetadataDebounced?.();
            return store;
        }
    }
    return appendHistory('assistant', content, extra);
}

export function removeLastAssistantIfEmpty() {
    const store = getStore();
    const session = getActiveSession(store);
    const last = session.history[session.history.length - 1];
    if (last?.role === 'assistant' && !String(last.content || '').trim()) {
        session.history.pop();
        saveMetadataDebounced?.();
    }
    return store;
}

export function getBridgeStatus() {
    const gen = window.xiaobaixStreamingGeneration;
    const available = !!gen?.xbgenrawCommand && !!gen?.getLastGeneration && !!gen?.getStatus;
    return {
        available,
        message: available ? '' : '需要启用 LittleWhiteBox，并确保其生成桥已加载。',
    };
}
