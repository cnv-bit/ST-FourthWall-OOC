import { getRequestHeaders } from '../../../../../script.js';
import { chat_completion_sources, getChatCompletionModel, oai_settings } from '../../../../openai.js';

const PROXY_SUPPORTED = new Set([
    chat_completion_sources.OPENAI,
    chat_completion_sources.CLAUDE,
    chat_completion_sources.MAKERSUITE,
    chat_completion_sources.VERTEXAI,
    chat_completion_sources.COHERE,
    chat_completion_sources.DEEPSEEK,
]);

const DIAGNOSTIC_MAX_TOKENS = 8192;

function num(value) {
    const n = Number(value);
    return Number.isFinite(n) ? n : undefined;
}

function mapCurrentApi() {
    const source = oai_settings?.chat_completion_source;
    const api = {
        [chat_completion_sources.OPENAI]: 'openai',
        [chat_completion_sources.CLAUDE]: 'claude',
        [chat_completion_sources.MAKERSUITE]: 'gemini',
        [chat_completion_sources.VERTEXAI]: 'vertexai',
        [chat_completion_sources.COHERE]: 'cohere',
        [chat_completion_sources.DEEPSEEK]: 'deepseek',
        [chat_completion_sources.CUSTOM]: 'custom',
    }[source] || 'openai';
    return { api, source, model: getChatCompletionModel() };
}

export function buildDiagnosticPayload(messages, stream = false) {
    const { api, source, model } = mapCurrentApi();
    if (!source) throw new Error(`不支持的 api: ${api}`);
    if (!model) throw new Error('未检测到当前模型，请在聊天面板选择模型。');

    const tUI = num(oai_settings?.temp_openai);
    const ppUI = num(oai_settings?.pres_pen_openai);
    const fpUI = num(oai_settings?.freq_pen_openai);
    const tpUIOpenAI = num(oai_settings?.top_p_openai ?? oai_settings?.top_p);
    const mtUIOpenAI = num(oai_settings?.openai_max_tokens ?? oai_settings?.max_tokens);
    const tpUIGemini = num(oai_settings?.makersuite_top_p ?? oai_settings?.top_p);
    const tkUIGemini = num(oai_settings?.makersuite_top_k ?? oai_settings?.top_k);
    const mtUIGemini = num(oai_settings?.makersuite_max_tokens ?? oai_settings?.max_output_tokens ?? oai_settings?.openai_max_tokens ?? oai_settings?.max_tokens);
    const isGeminiLike = [chat_completion_sources.MAKERSUITE, chat_completion_sources.VERTEXAI].includes(source);
    const effectiveTopP = source === chat_completion_sources.MAKERSUITE ? tpUIGemini : tpUIOpenAI;
    const uiMaxTokens = source === chat_completion_sources.MAKERSUITE ? (mtUIGemini ?? mtUIOpenAI) : mtUIOpenAI;
    const effectiveMaxTokens = Math.max(128, Math.min(uiMaxTokens ?? DIAGNOSTIC_MAX_TOKENS, DIAGNOSTIC_MAX_TOKENS));

    const body = {
        type: 'quiet',
        messages,
        model,
        stream,
        chat_completion_source: source,
        temperature: tUI,
        presence_penalty: ppUI,
        frequency_penalty: fpUI,
        top_p: effectiveTopP,
        max_tokens: effectiveMaxTokens,
        use_makersuite_sysprompt: oai_settings?.use_makersuite_sysprompt ?? false,
        claude_use_sysprompt: oai_settings?.claude_use_sysprompt ?? false,
        include_reasoning: oai_settings?.show_thoughts ?? true,
        reasoning_effort: oai_settings?.reasoning_effort || 'medium',
    };

    if (source === chat_completion_sources.CLAUDE) {
        body.top_k = Number(oai_settings?.top_k_openai) || undefined;
    }
    if (isGeminiLike) {
        const topK = source === chat_completion_sources.MAKERSUITE ? tkUIGemini : num(oai_settings?.top_k_openai ?? oai_settings?.top_k);
        if (topK !== undefined) body.top_k = topK;
    }
    if (source === chat_completion_sources.VERTEXAI) {
        body.vertexai_auth_mode = oai_settings?.vertexai_auth_mode;
        body.vertexai_region = oai_settings?.vertexai_region;
        body.vertexai_express_project_id = oai_settings?.vertexai_express_project_id;
    }

    const reverseProxy = String(oai_settings?.reverse_proxy || '').trim();
    const proxyPassword = String(oai_settings?.proxy_password || '').trim();
    if (PROXY_SUPPORTED.has(source) && reverseProxy) {
        body.reverse_proxy = reverseProxy.replace(/\/?$/, '');
        if (proxyPassword) body.proxy_password = proxyPassword;
    }

    if (source === chat_completion_sources.CUSTOM) {
        const customUrl = String(oai_settings?.custom_url || '').trim();
        if (customUrl) body.custom_url = customUrl;
        if (oai_settings?.custom_include_headers) body.custom_include_headers = oai_settings.custom_include_headers;
        if (oai_settings?.custom_include_body) body.custom_include_body = oai_settings.custom_include_body;
        if (oai_settings?.custom_exclude_body) body.custom_exclude_body = oai_settings.custom_exclude_body;
    }

    Object.keys(body).forEach((key) => {
        if (body[key] === undefined) delete body[key];
    });

    return { api, source, model, body };
}

export function summarizePayload(payload) {
    const body = payload?.body || {};
    const messages = Array.isArray(body.messages) ? body.messages : [];
    return [
        `api=${payload?.api}`,
        `source=${body.chat_completion_source}`,
        `model=${body.model}`,
        `stream=${body.stream}`,
        `msgCount=${messages.length}`,
        `roles=[${messages.map(m => m.role).join(',')}]`,
        `lens=[${messages.map(m => String(m.content || '').length).join(',')}]`,
        `max_tokens=${body.max_tokens}`,
        `top_k=${body.top_k ?? ''}`,
        `vertexAuth=${body.vertexai_auth_mode || ''}`,
        `vertexRegion=${body.vertexai_region || ''}`,
        `hasVertexProject=${!!body.vertexai_express_project_id}`,
        `hasReverseProxy=${!!body.reverse_proxy}`,
        `hasCustomUrl=${!!body.custom_url}`,
    ].join('; ');
}

export async function rawChatCompletionProbe(messages) {
    let payload;
    try {
        payload = buildDiagnosticPayload(messages, false);
    } catch (error) {
        return {
            ok: false,
            message: `payload 构造失败：${error?.message || String(error)}`,
        };
    }

    let response;
    let text = '';
    try {
        response = await fetch('/api/backends/chat-completions/generate', {
            method: 'POST',
            headers: getRequestHeaders(),
            cache: 'no-cache',
            body: JSON.stringify(payload.body),
        });
        text = await response.text();
    } catch (error) {
        return {
            ok: false,
            message: `HTTP 请求异常：${error?.name || 'Error'} ${error?.message || String(error)}。payload=${summarizePayload(payload)}`,
        };
    }

    let json = null;
    try {
        json = text ? JSON.parse(text) : null;
    } catch {}

    return {
        ok: response.ok && !json?.error,
        message: `HTTP status=${response.status}; ok=${response.ok}; body=${text.slice(0, 1200) || '(empty)'}; payload=${summarizePayload(payload)}`,
        json,
    };
}
