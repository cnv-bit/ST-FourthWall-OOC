import { getContext } from '../../../../extensions.js';

export async function executeSlashCommand(command) {
    if (!command) return '';
    const ctx = getContext?.() || {};
    const executeSlashCommands = ctx.executeSlashCommands;
    const substituteParams = ctx.substituteParams;
    if (typeof executeSlashCommands !== 'function') {
        throw new Error('SillyTavern slash command API unavailable');
    }

    let text = String(command);
    if (!text.startsWith('/')) text = `/${text}`;
    if (typeof substituteParams === 'function') {
        text = substituteParams(text);
    }

    const result = await executeSlashCommands(text, true);
    if (result && typeof result === 'object' && result.pipe !== undefined) {
        const pipe = result.pipe;
        if (typeof pipe === 'string') {
            try { return JSON.parse(pipe); } catch { return pipe; }
        }
        return pipe;
    }
    if (typeof result === 'string' && result.trim()) {
        try { return JSON.parse(result); } catch { return result; }
    }
    return result === undefined ? '' : result;
}
