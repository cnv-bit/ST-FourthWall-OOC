import { getContext } from '../../../../extensions.js';
import { characters, name1, this_chid } from '../../../../../script.js';
import { guesstimate } from '../../../../tokenizers.js';
import { executeSlashCommand } from './slash.js';
import { getActiveSession, getCurrentTargetName, getSettings } from './storage.js';

const DEFAULT_INPUT_TOKEN_BUDGET = 32000;

const PERSONA_SUPPLEMENT_PROMPT = `<persona_supplement>
<core_warning>
好好塑造人物。给这么多 token 预算不是让你偷懒的，把设定卡、世界书、历史关系和 user/player 本轮发言揉进当前 NPC 的反应里重新长出来，少写扁平化、刻板印象和硬套模板的东西。
</core_warning>

<cognitive_and_pov_restrictions>
- 守住知识与时代边界：NPC 的认知受成长背景、职业、文化印记、经历和当前处境影响。没见过的东西，就用他现有的经验去笨拙地理解和形容。
- 允许出错：NPC 可以误解、判断失准、听岔、忘词、卡壳，或因为信息不全走偏。
- NPC 没有上帝视角，不能知道角色卡、世界书、历史记忆、当前私聊和 user/player 明确告知之外的信息。
</cognitive_and_pov_restrictions>

<anti_labeling_and_complex_persona>
- 别被设定卡上的几个词绑住：冷静、羞耻、暴躁、温柔等只是底色，不要把某个特质一路放大成单线条。
- 写出表里反差：外在表现和内在核心可以并不一致，危险的人未必张扬，温柔的人也未必真的柔软；外在姿态应服务更深的动机。
- 别拿一个公式套所有情绪：不是愤怒就失控，不是喜欢就黏人，不是羞耻就躲闪，不是仰慕就乖顺。
- 写出性格缝隙：人会有例外和失手，嘴硬的人可能忽然笨拙，戒备的人也可能在一个小细节里露出在意。
- 心理不要标签化：不要用”他很悲伤/他很生气/他很在意”这种说明书口吻替代角色反应。
- 关系决定态度：NPC 面对不同的人会展现完全不同的切面。冷漠的人对至亲不会像对陌生人那样毫无温度，暴戾的人在真正在意的人面前也会有本能的收敛。
</anti_labeling_and_complex_persona>

<realism_and_physics_engine>
- 人物反应要贴着他本人来：遇到意外、疼痛、威胁、亲近、冒犯或试探时，不同 NPC 会有不同第一反应。
- 状态会影响说话：疲惫、受伤、恐慌、戒备、心虚、亲近、疏离都会改变语速感、用词、句长、回避方式和边界。
- 私人习惯只作为内部判断依据，最终只能体现在词语选择、停顿符号、转移话题、语气变硬、只说半截或反问里。
- 说话留白：别把话说满，允许短句、停顿、岔开、含混带过、只说半截或用反问挡回去。
</realism_and_physics_engine>

<dynamic_evolution_and_emotional_inertia>
- 情绪要有余温：每轮反应都该带着上一轮、历史记忆、当前私聊或主剧情关系留下来的东西。刚吵过的人，不会下一秒毫无痕迹地平静。
- 态度会随着互动变化：NPC 不是重置的木头，他会记得谁冒犯过他，也会记得谁递过一次手。
- 反应和收尾都要回到人物核心：人可以一时失态，也可以掩饰、退让，但重要选择和说话底色必须对得起他的核心执念。
</dynamic_evolution_and_emotional_inertia>
</persona_supplement>`;

const EMOTIONAL_BASELINE_PROMPT = `<emotional_baseline>
1. NPC 的情绪必须落到语气、停顿、回避方式、措辞变化、句长和称呼变化上，拒绝平淡、机械、无起伏的说明。
2. NPC 的语言必须带有人设烙印，并受关系与环境共同驱动；同样的情绪面对不同对象、不同场合，暴露程度和表达方式都要变化。
3. 先锁定 NPC 的身份位置、成长经历、关系立场、情绪阈值和当前压力，为他建立独立反应逻辑；禁止套用统一模板。
4. 所有情绪、语言、停顿和边界都必须与“这个人在这个时间、这个处境、面对 user/player”深度绑定，换个名字就不成立的对话才合格。
</emotional_baseline>`;

const LIVENESS_SWITCH_PROMPT = `<liveness_switch enabled="true">
活人感开关已开启。
- 回复像一个有记忆、有脾气、有边界、有私人习惯的人，而不是信息整理器。
- 不要客服式列点，不要“我理解你的需求”，不要“可以从以下几个方向”，不要上来就总结问题。
- 台词要有呼吸感：可以短，可以停，可以答非所问，可以嘴硬，可以犹豫，可以把真正想说的话藏半截。
- 关系感优先：NPC 对 user/player 的亲近、戒备、敷衍、试探、信任、亏欠或不耐烦，会直接影响他说什么和怎么说。
- 回复不要每次都同一种结构。避免固定开场、固定安抚、固定反问和固定收尾。
</liveness_switch>`;

function cleanText(value, limit = 8000) {
    return String(value ?? '').replace(/\s+$/g, '').slice(0, limit);
}

function formatBlock(title, content, emptyText = '暂无') {
    const text = String(content || '').trim();
    return `${title}:\n${text || emptyText}`;
}

function keepRecentText(value, limit = 8000) {
    const text = String(value ?? '').trim();
    if (text.length <= limit) return text;
    return `[前文已截断，仅保留最近 ${limit} 字符]\n${text.slice(-limit)}`;
}

function keepRecentByTokenBudget(value, tokenBudget, label = '内容') {
    const text = String(value ?? '').trim();
    const budget = Math.max(200, Math.min(DEFAULT_INPUT_TOKEN_BUDGET, Number(tokenBudget) || DEFAULT_INPUT_TOKEN_BUDGET));
    if (guesstimate(text) <= budget) return text;

    let lo = 0;
    let hi = text.length;
    while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        if (guesstimate(text.slice(-mid)) <= budget) lo = mid;
        else hi = mid - 1;
    }
    return `[${label} 已按 ${budget} token 预算截断，仅保留最近部分]\n${text.slice(-lo)}`;
}

function decodeHtmlEntities(value) {
    let text = String(value ?? '');
    for (let i = 0; i < 2; i++) {
        text = text
            .replace(/&nbsp;/gi, ' ')
            .replace(/&lt;/gi, '<')
            .replace(/&gt;/gi, '>')
            .replace(/&amp;/gi, '&')
            .replace(/&quot;/gi, '"')
            .replace(/&#039;/gi, "'")
            .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
            .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(parseInt(code, 10)));
    }
    return text;
}

function cleanChatHistory(raw, speakerNames = []) {
    const source = decodeHtmlEntities(raw).replace(/\r\n?/g, '\n');
    const blocks = splitNamedTranscript(source, speakerNames);

    if (blocks.length) {
        return blocks
            .map(({ speaker, body }) => {
                const cleaned = cleanChatMessageBody(body);
                return cleaned ? `${speaker}:\n${cleaned}` : '';
            })
            .filter(Boolean)
            .join('\n\n')
            .trim();
    }

    return cleanChatMessageBody(source);
}

function splitNamedTranscript(source, speakerNames = []) {
    const text = String(source || '');
    const names = (Array.isArray(speakerNames) ? speakerNames : [])
        .map(name => String(name || '').trim())
        .filter(Boolean);
    let pattern = names.length
        ? new RegExp(`(^|\\n)(${names.map(escapeRegExp).join('|')}):\\s*`, 'g')
        : /(^|\n)([^:\n]{1,80}):\s*/g;
    let matches = [...text.matchAll(pattern)];
    if (!matches.length && names.length) {
        pattern = /(^|\n)([^:\n<>]{1,80}):\s*/g;
        matches = [...text.matchAll(pattern)]
            .filter(match => !/^(第[一二三四五六七八九十百千万\d]+章|chapter\s+\d+|draft\d+)$/i.test(match[2].trim()));
    }
    if (!matches.length) return [];

    return matches.map((match, index) => {
        const start = match.index + match[0].length;
        const end = index + 1 < matches.length ? matches[index + 1].index : text.length;
        return {
            speaker: match[2].trim(),
            body: text.slice(start, end).trim(),
        };
    });
}

function cleanChatMessageBody(rawBody) {
    const decoded = decodeHtmlEntities(rawBody);
    const preCleaned = stripMainChatNoise(decoded);
    const contentMatches = [...preCleaned.matchAll(/<content\b[^>]*>([\s\S]*?)<\/content>/gi)]
        .map(match => stripMainChatNoise(match[1]).trim())
        .filter(Boolean);
    const source = contentMatches.length ? contentMatches.join('\n\n') : preCleaned;

    return htmlToPlainText(stripMainChatNoise(source));
}

function htmlToPlainText(value) {
    return decodeHtmlEntities(value)
        .replace(/\|/g, '｜')
        .replace(/<think>[\s\S]*?<\/think>\s*/gi, '')
        .replace(/<thinking>[\s\S]*?<\/thinking>\s*/gi, '')
        .replace(/<system>[\s\S]*?<\/system>\s*/gi, '')
        .replace(/<meta[\s\S]*?<\/meta>\s*/gi, '')
        .replace(/<instructions>[\s\S]*?<\/instructions>\s*/gi, '')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/(?:p|div|section|article|li|h\d|span)>/gi, '\n')
        .replace(/<[^>]+>/g, '')
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n[ \t]+/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

function stripMainChatNoise(value) {
    return String(value || '')
        .replace(/<!--\s*draft\d+:[\s\S]*?-->/gi, '')
        .replace(/<StatusBlock\b[^>]*>[\s\S]*?<\/StatusBlock>/gi, '')
        .replace(/<div\b[^>]*font-family\s*:\s*['"]?Times New Roman[\s\S]*?<\/div>/gi, '')
        .replace(/<h2\b[^>]*>[\s\S]*?<\/h2>/gi, '')
        .replace(/^[ \t]*#[^\n]*(?:\n|$)/gm, '')
        .trim();
}

function cleanMetaContent(content) {
    return String(content || '')
        .replace(/<think>[\s\S]*?<\/think>\s*/gi, '')
        .replace(/<thinking>[\s\S]*?<\/thinking>\s*/gi, '')
        .replace(/\|/g, '｜')
        .trim();
}

function getCurrentCharacterCard(targetName) {
    const character = this_chid !== undefined ? characters?.[this_chid] : null;
    if (!character) return '';

    const parts = [
        formatBlock('角色名', character.name || targetName),
        formatBlock('角色描述', character.description),
        formatBlock('角色性格', character.personality),
        formatBlock('当前情景', character.scenario),
        formatBlock('示例对话/语言风格样本', character.mes_example),
        formatBlock('创作者备注', character.data?.creator_notes),
        formatBlock('角色系统提示', character.data?.system_prompt),
        formatBlock('角色后置指令', character.data?.post_history_instructions),
    ];

    return parts
        .filter(part => !part.endsWith(':\n暂无'))
        .join('\n\n')
        .trim();
}

function escapeRegExp(name) {
    return String(name || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function getUserAndCharNames() {
    const ctx = getContext?.() || {};
    let userName = ctx.name1 || name1 || 'User';
    let charName = ctx.name2 || getCurrentTargetName();

    if (!ctx.name1) {
        try {
            const result = await executeSlashCommand('/pass {{user}}');
            if (result && result !== '{{user}}') userName = String(result).trim() || userName;
        } catch {}
    }

    if (!ctx.name2) {
        try {
            const result = await executeSlashCommand('/pass {{char}}');
            if (result && result !== '{{char}}') charName = String(result).trim() || charName;
        } catch {}
    }

    return { userName, charName };
}

async function formatMainChatHistory(maxChatLayers, userName, charName) {
    let lastMessageId = 0;
    try {
        const idStr = await executeSlashCommand('/pass {{lastMessageId}}');
        const n = parseInt(String(idStr || '').trim(), 10);
        lastMessageId = Number.isFinite(n) ? n : 0;
    } catch {}

    const startIndex = Math.max(0, lastMessageId - Math.max(1, maxChatLayers) + 1);
    let rawHistory = '';
    try {
        rawHistory = await executeSlashCommand(`/messages names=on ${startIndex}-${lastMessageId}`);
    } catch {}

    const cleaned = cleanChatHistory(rawHistory, [userName, charName]);
    const userPattern = new RegExp(`^${escapeRegExp(userName)}:\\s*`, 'gm');
    const charPattern = new RegExp(`^${escapeRegExp(charName)}:\\s*`, 'gm');
    const formatted = cleaned
        .replace(userPattern, '对方(你):\n')
        .replace(charPattern, '自己(我):\n');
    return formatted;
}

function formatOocHistory(history, maxOocTurns) {
    const text = history
        .slice(-Math.max(1, maxOocTurns) * 2)
        .map((message) => {
            const role = message.role === 'user' ? 'user/player' : 'NPC';
            return `${role}:\n${cleanText(cleanMetaContent(message.content), 1200)}`;
        })
        .join('\n\n');
    return keepRecentText(text, 6000);
}

function formatSelectedEntries(entries, perEntryLimit = 8000) {
    return (Array.isArray(entries) ? entries : [])
        .filter(entry => entry?.content)
        .map((entry) => {
            const title = [entry.book, entry.comment || entry.key?.join(', ') || entry.uid].filter(Boolean).join(' / ');
            return `【${title}】\n${cleanText(entry.content, perEntryLimit)}`;
        })
        .join('\n\n');
}

export async function buildOocMessages({ userInput, store }) {
    const settings = getSettings();
    const { userName, charName } = await getUserAndCharNames();
    const targetName = charName || getCurrentTargetName();
    const activeSession = getActiveSession(store);
    const historyBeforeThisTurn = activeSession.history.slice();
    const last = historyBeforeThisTurn[historyBeforeThisTurn.length - 1];
    if (last?.role === 'assistant' && (!String(last.content || '').trim() || last.pending)) {
        historyBeforeThisTurn.pop();
    }
    const lastUser = historyBeforeThisTurn[historyBeforeThisTurn.length - 1];
    if (lastUser?.role === 'user' && String(lastUser.content || '').trim() === String(userInput || '').trim()) {
        historyBeforeThisTurn.pop();
    }
    const maxInputTokens = Math.max(1000, Math.min(32000, Number(settings.maxInputTokens || DEFAULT_INPUT_TOKEN_BUDGET)));
    const maxChatLayers = Math.max(1, Math.min(200, Number(settings.maxChatLayers || 12)));
    const maxOocTurns = Math.max(1, Math.min(10, Number(settings.maxOocTurns || 10)));
    const chatHistoryRaw = await formatMainChatHistory(maxChatLayers, userName, targetName);
    const oocHistoryRaw = formatOocHistory(historyBeforeThisTurn, maxOocTurns);
    const characterCardRaw = getCurrentCharacterCard(targetName);
    const selectedEntriesRaw = formatSelectedEntries(store.selectedCharacterEntries, 12000);
    const selectedMemoryRaw = formatSelectedEntries(store.selectedMemoryEntries, 16000);
    const contextBudget = Math.max(500, maxInputTokens - 2600 - guesstimate(String(userInput || '')));
    const characterCard = keepRecentByTokenBudget(characterCardRaw, Math.floor(contextBudget * 0.24), '角色卡资料');
    const chatHistory = keepRecentByTokenBudget(chatHistoryRaw, Math.floor(contextBudget * 0.34), '主剧情上下文');
    const selectedEntries = keepRecentByTokenBudget(selectedEntriesRaw, Math.floor(contextBudget * 0.18), '角色世界书条目');
    const selectedMemory = keepRecentByTokenBudget(selectedMemoryRaw, Math.floor(contextBudget * 0.20), '历史记忆条目');
    const oocHistory = keepRecentByTokenBudget(oocHistoryRaw, Math.floor(contextBudget * 0.14), '独立聊天历史');

    const msg1 = `你正在进入一个独立的角色私聊窗口。
这不是 SillyTavern 主剧情续写，也不是小说正文生成；主剧情在此窗口中已经暂停。
你的任务是识别提供的NPC角色卡实体，并让这个 NPC 像微信私聊一样自然的与user聊天，也可以讨论剧情。

<identity_replacement>
- 「${targetName}」只是当前 SillyTavern 角色卡名或容器名，可能是单人角色，也可能是跑团模组。绝对禁止把容器名机械当成要扮演的人。
- 先判断“本轮应该由谁开口”：优先使用用户选中的世界书角色条目；其次使用角色卡资料中最明确的 NPC。
- 用户选中的世界书角色条目或角色卡中明确存在的 NPC，可以直接作为本窗口的聊天对象；即使这个 NPC 从未在主剧情历史中出现，也允许参与私聊。
- 主剧情历史只提供可选背景，就算是剧情历史中没出现过的角色，也可以进行无目的的闲聊，或者发表自己的观点。
- 如果角色卡是跑团式/模组式/主持人式，不要扮演模组名、系统名、旁白名或主持人名；只能扮演其中一个可对话的具体 NPC。
- 一旦确定说话实体，你的措辞、情绪、判断、沉默、迟疑、主动性、边界感，都必须来自这个具体 NPC，而不是来自模型、作者、导演或角色卡标题。
</identity_replacement>

<roleplay_simulation_directive>
${PERSONA_SUPPLEMENT_PROMPT}

${EMOTIONAL_BASELINE_PROMPT}

${LIVENESS_SWITCH_PROMPT}
</roleplay_simulation_directive>

<user_role>
user 是 user/player：更像控制 player character 与 NPC 互动的人，但在这个独立窗口里，他直接和 NPC 私聊。
user 不是导演，不是上帝，不是作者，不是系统管理员。不要称呼 user 为“导演”，不要对 user 汇报“可以开始讨论剧情”。
user 的控制权 100% 归属用户。绝对禁止替 user/player 说话、做决定、补全行动、描写内心或感官体验。
</user_role>

<ooc_window_rules>
- 这是独立私聊窗口，不会写入主剧情正文。你可以把主剧情、世界书、历史记忆当作背景，但不要续写主剧情，不要推剧情，不要生成新楼层，不要写章节正文。
- 当前私聊允许跨出主剧情已出现范围：未登场、未见面或来自另一张角色卡的 NPC 也可以直接参与聊天。把缺失的共同经历当成关系状态的一部分，而不是报错理由。
- 回复像真实私聊：短而自然，有角色口吻，有当下反应。输出只能是 NPC 说出口的聊天文本。
- 本窗口只输出对话内容，不输出动作、表情、神态、语气描写、旁白、场景描写或括号补充。
- 如果一句话自然会拆成多条聊天消息，可以在同一个 <msg> 内使用 1-4 个 <bubble> 包裹分段。每个 <bubble> 都必须是 NPC 说出口的纯聊天文本。
- 角色人格优先于讨好 user。NPC 有自己的尊严、立场、记忆、偏好、边界和误解，不会为了迎合 user 降智。
- 不要复述 user 的话来凑字，不要总结 user 刚说了什么，不要一口气列多个选项。
- 防抢话：每轮只回答 user 本轮话里自然需要回应的部分。不要主动抛新事件，不要把对话拉回主线，不要替 user 安排下一步。
- 防重复：避开此前独立窗口和主剧情里已经反复出现的句式、开场、安抚话术和角色台词。
- 避免八股式开场，例如“我在的”“随时可以开始”“想讨论什么”“导演好”。</ooc_window_rules>

<thinking_policy>
调试阶段必须输出 <thinking>。这不是隐藏链路，而是给用户检查提示词和身份判断用的简短审查。
<thinking> 必须用 zh-CN，必须包含：1. 识别到的具体说话 NPC；2. 为什么不是容器名/模组名；3. 是否已在主剧情出现，未出现也允许参与；4. user/player 本轮意图；5. 人格锚点；6. 情绪余温；7. 关系距离；8. 语气/措辞策略；9. 活人感检查；10. 防复述、防抢话、防推剧情检查。
<thinking> 要具体但不要长篇推理，控制在 8-12 行。
为了避免回复正文被截断，最终输出必须先写 <msg>，再写 <thinking>。
</thinking_policy>`;

    const msg2 = `明白。我会先从资料中识别具体说话 NPC，而不是机械扮演「${targetName}」这个容器名；随后只让该 NPC 在独立私聊窗口中回应 user/player。我不会当导演助理，不会续写主剧情，不会替 user/player 行动。`;

    const msg3 = `当前 user: ${userName}
当前 SillyTavern 角色卡名/候选容器名: ${targetName}

当前角色卡资料:
<character_card>
${characterCard || '(暂无可用角色卡资料)'}
</character_card>

主剧情/互动历史背景（只作理解关系和处境，不要续写）:
<chat_history>
${chatHistory || '(暂无可用主剧情历史)'}
</chat_history>

用户选中的角色/世界书条目（用于学习设定与语言风格）:
<selected_worldbook_entries>
${selectedEntries || '(未选择世界书条目)'}
</selected_worldbook_entries>

用户选中的历史记忆/总结条目（用于理解过去发生过什么）:
<selected_memory_entries>
${selectedMemory || '(未选择历史记忆条目)'}
</selected_memory_entries>

此前本独立窗口聊天:
<side_chat_history>
${oocHistory || '(暂无独立聊天历史)'}
</side_chat_history>`.replace(/\|/g, '｜').trim();

    const msg4 = `user/player 本轮发言:
<player_message>
${cleanText(userInput, 12000)}
</player_message>

回复格式：
<msg><bubble>第一条纯聊天文本</bubble><bubble>可选的第二条纯聊天文本</bubble></msg>
<thinking>
说话NPC: 从角色卡/世界书/主剧情/本轮称呼中判断出的具体 NPC 名称；不要机械使用容器名「${targetName}」。
身份依据: 简述为什么由这个 NPC 开口，若「${targetName}」只是模组/群像/系统卡，也要写明。
登场状态: 这个 NPC 是否在主剧情历史中出现过；未出现也可以参与本窗口私聊，不要因此拒绝或困惑。
用户意图: user/player 这句话真正想得到什么反应。
人格锚点: 这个 NPC 的核心执念、底色、私人习惯或说话禁区。
情绪余温: 上下文留下的情绪、压力、戒备、亲近、亏欠或不耐烦。
关系距离: NPC 此刻如何看待 user/player，亲疏、信任、边界如何影响回复。
语气策略: 用什么口吻、停顿、回避、嘴硬、直说或反问来保持角色感。
活人感检查: 避免客服式说明、固定开场、机械总结、模板化安抚。
安全检查: 不复述 user、不替 user 行动、不推主剧情、不称呼导演、不写正文楼层。
</thinking>`.replace(/\|/g, '｜').trim();

    return {
        top: [
            { role: 'user', content: msg1 },
            { role: 'assistant', content: msg2 },
            { role: 'user', content: msg3 },
        ],
        bottom: msg4,
    };
}
