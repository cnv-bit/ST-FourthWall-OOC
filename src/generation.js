import { STREAM_SESSION_ID, FRAME_TYPES } from './constants.js';
import { eventSource } from '../../../../../script.js';
import { chat_completion_sources, getChatCompletionModel, oai_settings, sendOpenAIRequest } from '../../../../openai.js';
import { b64UrlEncode, extractTag, extractTagPartial, normalizeReply } from './utils.js';
import { appendHistory, getBridgeStatus, getSettings, getStore, removeLastAssistantIfEmpty, replaceLastAssistant } from './storage.js';
import { buildOocMessages } from './prompt.js';
import { rawChatCompletionProbe } from './diagnostics.js';

const XB_STREAM_DONE_EVENT = 'xiaobaix_streaming_completed';
const FALLBACK_MAX_TOKENS = 8192;

let streamTimerId = null;
let isGenerating = false;
let generationStartedAt = 0;
let hasSeenStreaming = false;
let lastCommandResult = '';
let fallbackTried = false;
let activeMessages = null;
let pendingPreview = null;
let doneListener = null;
let postToFrame = () => {};

export function setFramePoster(callback) {
    postToFrame = typeof callback === 'function' ? callback : () => {};
}

function stopPolling() {
    if (streamTimerId) {
        clearInterval(streamTimerId);
        streamTimerId = null;
    }
}

function stopDoneListener() {
    if (doneListener) {
        eventSource?.removeListener?.(XB_STREAM_DONE_EVENT, doneListener);
        window.removeEventListener('message', doneListener);
        doneListener = null;
    }
}

function resetGenerationState() {
    isGenerating = false;
    generationStartedAt = 0;
    hasSeenStreaming = false;
    fallbackTried = false;
    activeMessages = null;
    stopDoneListener();
}

function postHistory() {
    postToFrame({
        type: FRAME_TYPES.historyUpdated,
        store: getStore(),
    });
}

function describeMessages(messages) {
    const top = Array.isArray(messages?.top) ? messages.top : [];
    const bottom = String(messages?.bottom || '');
    const roles = top.map(message => message.role).join(',');
    const topLens = top.map(message => String(message.content || '').length).join(',');
    return `roles=[${roles}], topLens=[${topLens}], bottomLen=${bottom.length}`;
}

function buildRawMessages(messages) {
    const top = Array.isArray(messages?.top) ? messages.top : [];
    const bottom = String(messages?.bottom || '').trim();
    return bottom ? top.concat([{ role: 'user', content: bottom }]) : top.slice();
}

function makePreviewPayload(messages) {
    const rawMessages = buildRawMessages(messages);
    const settings = getSettings();
    return {
        messages: rawMessages.map((message, index) => ({
            index,
            role: message.role,
            content: String(message.content || ''),
            length: String(message.content || '').length,
        })),
        summary: describeMessages(messages),
        api: getCurrentLwbApiOption(),
        maxTokens: getSafeMaxTokens(),
        maxInputTokens: settings.maxInputTokens,
        maxChatLayers: settings.maxChatLayers,
    };
}

function getSafeMaxTokens() {
    const current = Number(oai_settings?.openai_max_tokens);
    if (!Number.isFinite(current) || current <= 0) return FALLBACK_MAX_TOKENS;
    return Math.max(1024, Math.min(current, FALLBACK_MAX_TOKENS));
}

function getCurrentLwbApiOption() {
    const source = oai_settings?.chat_completion_source;
    const api = {
        [chat_completion_sources.OPENAI]: 'openai',
        [chat_completion_sources.CLAUDE]: 'claude',
        [chat_completion_sources.MAKERSUITE]: 'gemini',
        [chat_completion_sources.VERTEXAI]: 'vertexai',
        [chat_completion_sources.COHERE]: 'cohere',
        [chat_completion_sources.DEEPSEEK]: 'deepseek',
        [chat_completion_sources.CUSTOM]: 'custom',
    }[source];
    return {
        api,
        model: getChatCompletionModel?.(),
        source,
    };
}

function extractCompletionText(data) {
    if (!data) return '';
    if (typeof data === 'string') return data;
    const choice = data?.choices?.[0];
    const choiceContent = choice?.message?.content ?? choice?.message?.reasoning_content ?? choice?.text ?? choice?.delta?.content;
    if (typeof choiceContent === 'string') return choiceContent;

    const parts = data?.candidates?.[0]?.content?.parts;
    if (Array.isArray(parts)) {
        const visible = parts
            .filter(part => !part?.thought && typeof part?.text === 'string')
            .map(part => part.text)
            .join('');
        if (visible) return visible;
        return parts
            .filter(part => typeof part?.text === 'string')
            .map(part => part.text)
            .join('');
    }

    if (typeof data?.content === 'string') return data.content;
    if (typeof data?.message === 'string') return data.message;
    return '';
}

function summarizeCompletionData(data) {
    if (!data || typeof data !== 'object') return String(data ?? '(empty)');
    const choice = data?.choices?.[0];
    const parts = data?.candidates?.[0]?.content?.parts;
    const partLens = Array.isArray(parts)
        ? parts.map(part => String(part?.text || '').length).join(',')
        : '';
    return [
        `keys=[${Object.keys(data).slice(0, 12).join(',')}]`,
        `choices=${Array.isArray(data?.choices) ? data.choices.length : 0}`,
        `candidates=${Array.isArray(data?.candidates) ? data.candidates.length : 0}`,
        `finish=${choice?.finish_reason || data?.candidates?.[0]?.finishReason || ''}`,
        `choiceTextLen=${String(choice?.message?.content || choice?.text || '').length}`,
        `candidatePartLens=[${partLens}]`,
        data?.error ? `error=${safeJson(data.error, 500)}` : '',
    ].filter(Boolean).join('; ');
}

function safeJson(value, limit = 1200) {
    try {
        const text = JSON.stringify(value);
        return text.length > limit ? `${text.slice(0, limit)}...` : text;
    } catch {
        return String(value);
    }
}

function describeError(error) {
    if (!error) return '未知错误';
    const parts = [];
    if (error.name) parts.push(`name=${error.name}`);
    if (error.message) parts.push(`message=${error.message}`);
    if (error.error) {
        try {
            parts.push(`error=${JSON.stringify(error.error)}`);
        } catch {
            parts.push(`error=${String(error.error)}`);
        }
    }
    if (error.status) parts.push(`status=${error.status}`);
    if (error.code) parts.push(`code=${error.code}`);
    if (typeof error === 'object') {
        try {
            const json = JSON.stringify(error);
            if (json && json !== '{}' && json.length < 1200) parts.push(`raw=${json}`);
            else if (json) parts.push(`raw=${json.slice(0, 1200)}...`);
        } catch {}
    }
    return parts.join('; ') || String(error);
}

function completeFromRawText(rawText) {
    const text = normalizeReply(rawText);
    const thinking = extractTag(rawText, 'thinking') || extractTagPartial(rawText, 'thinking');
    if (!text) return false;

    stopPolling();
    stopDoneListener();
    resetGenerationState();
    replaceLastAssistant(text, { thinking, pending: false });
    postToFrame({
        type: FRAME_TYPES.streamComplete,
        finalText: text,
        thinking,
    });
    postHistory();
    return true;
}

function getStreamText(raw) {
    return extractTag(raw, 'msg') || extractTagPartial(raw, 'msg') || String(raw || '').trim();
}

function finalizeGeneration() {
    stopPolling();
    stopDoneListener();
    const gen = window.xiaobaixStreamingGeneration;
    const rawText = gen?.getLastGeneration?.(STREAM_SESSION_ID) || '';
    const finalText = normalizeReply(rawText);
    const thinking = extractTag(rawText, 'thinking');
    resetGenerationState();

    if (!finalText) {
        removeLastAssistantIfEmpty();
        postToFrame({
            type: FRAME_TYPES.generationError,
            message: '生成结束但没有返回内容。请检查 SillyTavern 主 API、模型或 LittleWhiteBox 生成桥日志。',
        });
        postHistory();
        return;
    }

    replaceLastAssistant(finalText, { thinking, pending: false });
    postToFrame({
        type: FRAME_TYPES.streamComplete,
        finalText,
        thinking,
    });
    postHistory();
}

function finalizeFromText(rawText) {
    stopPolling();
    stopDoneListener();
    const finalText = normalizeReply(rawText);
    const thinking = extractTag(rawText, 'thinking');
    resetGenerationState();

    if (!finalText) {
        removeLastAssistantIfEmpty();
        postToFrame({
            type: FRAME_TYPES.generationError,
            message: '生成完成事件返回了空内容。请检查当前模型是否实际返回文本。',
        });
        postHistory();
        return;
    }

    replaceLastAssistant(finalText, { thinking, pending: false });
    postToFrame({
        type: FRAME_TYPES.streamComplete,
        finalText,
        thinking,
    });
    postHistory();
}

function startDoneListener() {
    stopDoneListener();

    const handleDone = (payloadOrEvent) => {
        const payload = payloadOrEvent?.payload || payloadOrEvent?.data?.payload || payloadOrEvent;
        const eventType = payloadOrEvent?.type || payloadOrEvent?.data?.type;
        const from = payloadOrEvent?.data?.from;

        if (eventType && eventType !== XB_STREAM_DONE_EVENT) return;
        if (payloadOrEvent?.data && from !== 'xiaobaix') return;
        if (payload?.sessionId && String(payload.sessionId) !== STREAM_SESSION_ID) return;

        finalizeFromText(payload?.finalText || '');
    };

    doneListener = handleDone;
    eventSource?.on?.(XB_STREAM_DONE_EVENT, handleDone);
    window.addEventListener('message', handleDone);
}

function startPolling() {
    stopPolling();
    generationStartedAt = Date.now();
    hasSeenStreaming = false;
    fallbackTried = false;
    streamTimerId = setInterval(() => {
        const gen = window.xiaobaixStreamingGeneration;
        const raw = gen?.getLastGeneration?.(STREAM_SESSION_ID) || '';
        const status = gen?.getStatus?.(STREAM_SESSION_ID);
        const hasText = String(raw || status?.text || '').trim().length > 0;
        if (status?.isStreaming === true) {
            hasSeenStreaming = true;
        }
        const text = getStreamText(raw);
        const thinking = extractTagPartial(raw, 'thinking');

        if (hasText || hasSeenStreaming) {
            postToFrame({
                type: FRAME_TYPES.streamUpdate,
                text: text || '...',
                thinking: thinking || undefined,
            });
        }

        if (status && status.isStreaming === false && (hasSeenStreaming || hasText)) {
            finalizeGeneration();
        } else if (Date.now() - generationStartedAt > 8000 && !hasSeenStreaming && !hasText && !fallbackTried) {
            fallbackTried = true;
            postToFrame({
                type: FRAME_TYPES.generationWaiting,
                message: '流式生成没有启动，正在尝试非流式补救...',
            });
            tryNonstreamFallback();
        } else if (Date.now() - generationStartedAt > 10000 && !hasSeenStreaming && !hasText) {
            postToFrame({
                type: FRAME_TYPES.generationWaiting,
                message: '仍在等待 LittleWhiteBox 生成桥返回...',
            });
        }

        if (Date.now() - generationStartedAt > 45000 && !hasSeenStreaming && !hasText) {
            stopPolling();
            resetGenerationState();
            removeLastAssistantIfEmpty();
            const status = window.xiaobaixStreamingGeneration?.getStatus?.(STREAM_SESSION_ID);
            const diagnostic = `session=${STREAM_SESSION_ID}; returned=${lastCommandResult || '(empty)'}; isStreaming=${status?.isStreaming}; textLen=${String(status?.text || '').length}`;
            postToFrame({
                type: FRAME_TYPES.generationError,
                message: `生成桥 45 秒内没有启动。请确认 LittleWhiteBox 的 xbgenraw 可用、SillyTavern 主 API 已连接且当前模型可正常生成。诊断：${diagnostic}`,
            });
            postHistory();
        }
    }, 80);
}

async function tryNonstreamFallback() {
    const gen = window.xiaobaixStreamingGeneration;
    if (!gen?.xbgenrawCommand || !activeMessages) return;
    const messagesForDiagnostics = activeMessages;

    try {
        const result = await gen.xbgenrawCommand({
            id: STREAM_SESSION_ID,
            top64: b64UrlEncode(JSON.stringify(activeMessages.top)),
            bottomuser: activeMessages.bottom,
            nonstream: 'true',
            max_tokens: String(getSafeMaxTokens()),
            api: getCurrentLwbApiOption().api,
            model: getCurrentLwbApiOption().model,
            as: 'user',
        }, '');
        const finalText = normalizeReply(result);
        if (finalText) {
            stopPolling();
            resetGenerationState();
            replaceLastAssistant(finalText, { thinking: extractTag(result, 'thinking'), pending: false });
            postToFrame({
                type: FRAME_TYPES.streamComplete,
                finalText,
                thinking: extractTag(result, 'thinking'),
            });
            postHistory();
        }
    } catch (error) {
        const directProbe = await tryDirectCallApiProbe(messagesForDiagnostics);
        if (directProbe.success) return;
        stopPolling();
        stopDoneListener();
        resetGenerationState();
        removeLastAssistantIfEmpty();
        postToFrame({
            type: FRAME_TYPES.generationError,
            message: `非流式补救失败：${describeError(error)}。${directProbe.message} 消息结构：${describeMessages(messagesForDiagnostics)}`,
        });
        postHistory();
    }
}

async function runLittleWhiteBoxNonstream(messages) {
    const gen = window.xiaobaixStreamingGeneration;
    const currentApi = getCurrentLwbApiOption();
    const result = await gen.xbgenrawCommand({
        id: STREAM_SESSION_ID,
        top64: b64UrlEncode(JSON.stringify(messages.top)),
        bottomuser: messages.bottom,
        nonstream: 'true',
        max_tokens: String(getSafeMaxTokens()),
        api: currentApi.api,
        model: currentApi.model,
        as: 'user',
    }, '');
    const finalText = normalizeReply(result);
    const thinking = extractTag(result, 'thinking') || extractTagPartial(result, 'thinking');
    if (!finalText) {
        throw new Error(`非流式生成返回空正文；rawLen=${String(result || '').length}; thinkingLen=${String(thinking || '').length}`);
    }
    resetGenerationState();
    replaceLastAssistant(finalText, { thinking, pending: false });
    postToFrame({
        type: FRAME_TYPES.streamComplete,
        finalText,
        thinking,
    });
    postHistory();
}

async function tryDirectCallApiProbe(messages) {
    const gen = window.xiaobaixStreamingGeneration;
    const rawMessages = buildRawMessages(messages);
    const currentApi = getCurrentLwbApiOption();
    let lwbCallMessage = 'LittleWhiteBox callAPI 不可用。';

    if (currentApi.source === chat_completion_sources.VERTEXAI) {
        lwbCallMessage = '当前 source=vertexai，LittleWhiteBox callAPI 源码未映射 VertexAI，已跳过避免误走 OpenAI。';
    } else if (gen?.callAPI) {
        try {
            const result = await gen.callAPI({
                messages: rawMessages,
                apiOptions: {
                    api: currentApi.api,
                    model: currentApi.model,
                    max_tokens: String(getSafeMaxTokens()),
                },
            }, undefined, false);
            const text = normalizeReply(result);
            if (text) {
                stopPolling();
                resetGenerationState();
                replaceLastAssistant(text, { thinking: extractTag(result, 'thinking'), pending: false });
                postToFrame({
                    type: FRAME_TYPES.streamComplete,
                    finalText: text,
                    thinking: extractTag(result, 'thinking'),
                });
                postHistory();
                return { success: true, message: 'LittleWhiteBox callAPI 补救成功。' };
            }
            lwbCallMessage = 'LittleWhiteBox callAPI 返回空文本。';
        } catch (probeError) {
            lwbCallMessage = `LittleWhiteBox callAPI 失败：${describeError(probeError)}。`;
        }
    }

    const officialFallback = await tryOfficialStQuietFallback(rawMessages);
    if (officialFallback.success) return officialFallback;

    const rawProbe = await rawChatCompletionProbe(rawMessages);
    const probeText = extractCompletionText(rawProbe.json);
    if (rawProbe.ok && completeFromRawText(probeText)) {
        return { success: true, message: 'ST 主 API 原始 HTTP 探针补救成功。' };
    }
    return {
        success: false,
        message: `${lwbCallMessage} ${officialFallback.message} 原始 HTTP 探针：${rawProbe.message}`,
    };
}

async function tryOfficialStQuietFallback(rawMessages) {
    const originalMaxTokens = oai_settings.openai_max_tokens;
    const safeMaxTokens = getSafeMaxTokens();

    try {
        oai_settings.openai_max_tokens = safeMaxTokens;
        const data = await sendOpenAIRequest('quiet', rawMessages, new AbortController().signal);
        const rawText = extractCompletionText(data);
        const text = normalizeReply(rawText);
        if (text) {
            stopPolling();
            resetGenerationState();
            replaceLastAssistant(text, { thinking: extractTag(rawText, 'thinking'), pending: false });
            postToFrame({
                type: FRAME_TYPES.streamComplete,
                finalText: text,
                thinking: extractTag(rawText, 'thinking'),
            });
            postHistory();
            return { success: true, message: `ST 主 API quiet 补救成功；max_tokens=${safeMaxTokens}。` };
        }
        return {
            success: false,
            message: `ST 主 API quiet 补救返回空文本；max_tokens=${safeMaxTokens}; response=${summarizeCompletionData(data)}。`,
        };
    } catch (error) {
        return {
            success: false,
            message: `ST 主 API quiet 补救失败：${describeError(error)}；max_tokens=${safeMaxTokens}。`,
        };
    } finally {
        oai_settings.openai_max_tokens = originalMaxTokens;
    }
}

export async function startGeneration(userInput) {
    const input = String(userInput || '').trim();
    if (!input || isGenerating) return;

    const currentApi = getCurrentLwbApiOption();
    const bridge = currentApi.source === chat_completion_sources.VERTEXAI ? { available: true } : getBridgeStatus();
    if (!bridge.available) {
        postToFrame({
            type: FRAME_TYPES.generationError,
            message: bridge.message,
        });
        return;
    }

    try {
        const store = getStore();
        const messages = await buildOocMessages({ userInput: input, store });
        pendingPreview = {
            id: `preview_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
            input,
            messages,
            createdAt: Date.now(),
        };
        postToFrame({
            type: FRAME_TYPES.promptPreviewReady,
            previewId: pendingPreview.id,
            preview: makePreviewPayload(messages),
        });
    } catch (error) {
        pendingPreview = null;
        postToFrame({
            type: FRAME_TYPES.promptPreviewError,
            message: error?.message || '提示词预览构建失败。',
        });
    }
}

export async function confirmGeneration(previewId) {
    if (isGenerating) return;
    const preview = pendingPreview;
    pendingPreview = null;
    if (!preview || String(preview.id) !== String(previewId || '')) {
        postToFrame({
            type: FRAME_TYPES.generationError,
            message: '提示词预览已失效，请重新发送。',
        });
        return;
    }

    appendHistory('user', preview.input);
    appendHistory('assistant', '', { pending: true });
    postHistory();

    try {
        activeMessages = preview.messages;
        const gen = window.xiaobaixStreamingGeneration;
        const currentApi = getCurrentLwbApiOption();
        isGenerating = true;
        postToFrame({ type: FRAME_TYPES.streamStart });

        if (currentApi.source === chat_completion_sources.VERTEXAI) {
            postToFrame({
                type: FRAME_TYPES.generationWaiting,
                message: '当前主 API 是 VertexAI。LittleWhiteBox 生成桥未映射 VertexAI，改用 SillyTavern 主 API quiet 生成。',
            });
            const officialFallback = await tryOfficialStQuietFallback(buildRawMessages(preview.messages));
            if (officialFallback.success) return;

            const rawProbe = await rawChatCompletionProbe(buildRawMessages(preview.messages));
            const probeText = extractCompletionText(rawProbe.json);
            if (rawProbe.ok && completeFromRawText(probeText)) {
                return;
            }
            resetGenerationState();
            removeLastAssistantIfEmpty();
            postToFrame({
                type: FRAME_TYPES.generationError,
                message: `${officialFallback.message} 原始 HTTP 探针：${rawProbe.message} 消息结构：${describeMessages(preview.messages)}`,
            });
            postHistory();
            return;
        }

        try {
            await runLittleWhiteBoxNonstream(preview.messages);
        } catch (nonstreamError) {
            const directProbe = await tryDirectCallApiProbe(preview.messages);
            if (directProbe.success) return;
            resetGenerationState();
            removeLastAssistantIfEmpty();
            postToFrame({
                type: FRAME_TYPES.generationError,
                message: `非流式生成失败：${describeError(nonstreamError)}。${directProbe.message} 消息结构：${describeMessages(preview.messages)}`,
            });
            postHistory();
        }
    } catch (error) {
        stopPolling();
        resetGenerationState();
        removeLastAssistantIfEmpty();
        postToFrame({
            type: FRAME_TYPES.generationError,
            message: error?.message || '生成失败。',
        });
        postHistory();
    }
}

export function cancelGeneration() {
    const wasGenerating = isGenerating || !!streamTimerId;
    stopPolling();
    resetGenerationState();
    try {
        window.xiaobaixStreamingGeneration?.cancel?.(STREAM_SESSION_ID);
    } catch {}
    if (wasGenerating) {
        removeLastAssistantIfEmpty();
        postToFrame({ type: FRAME_TYPES.generationCancelled });
        postHistory();
    }
}
