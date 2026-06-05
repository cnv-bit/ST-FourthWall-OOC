export function b64UrlEncode(value) {
    const bytes = new TextEncoder().encode(String(value ?? ''));
    let binary = '';
    for (const byte of bytes) {
        binary += String.fromCharCode(byte);
    }
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function escapeHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

export function extractTag(text, tagName) {
    const source = String(text ?? '');
    const pattern = new RegExp(`<${tagName}[^>]*>([\\s\\S]*?)<\\/${tagName}>`, 'i');
    const match = source.match(pattern);
    return match ? match[1].trim() : '';
}

export function extractTagPartial(text, tagName) {
    const source = String(text ?? '');
    const open = source.toLowerCase().lastIndexOf(`<${tagName.toLowerCase()}>`);
    if (open === -1) return '';
    return source.slice(open + tagName.length + 2).replace(new RegExp(`</${tagName}>.*$`, 'is'), '').trim();
}

function stripThinkingBlocks(text) {
    return String(text ?? '')
        .replace(/<think[^>]*>[\s\S]*?<\/think>\s*/gi, '')
        .replace(/<thinking[^>]*>[\s\S]*?<\/thinking>\s*/gi, '')
        .replace(/<think[^>]*>[\s\S]*$/gi, '')
        .replace(/<thinking[^>]*>[\s\S]*$/gi, '')
        .trim();
}

function looksLikeThinkingOnly(text) {
    return /(^|\n)\s*(说话NPC|身份依据|登场状态|用户意图|人格锚点|情绪余温|关系距离|语气策略|活人感检查|安全检查)\s*:/i.test(String(text ?? ''));
}

export function normalizeReply(rawText) {
    const raw = String(rawText ?? '').trim();
    const msg = extractTag(raw, 'msg') || extractTagPartial(raw, 'msg');
    if (msg) return msg.trim();

    const withoutThinking = stripThinkingBlocks(raw)
        .replace(/<\/?msg[^>]*>/gi, '')
        .trim();
    if (!withoutThinking || looksLikeThinkingOnly(withoutThinking)) return '';
    return withoutThinking;
}
