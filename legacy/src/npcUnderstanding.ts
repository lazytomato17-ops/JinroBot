// 出力を日本語の分類名に限定する。発言本文、投票、記憶の書き込みは任せない。
const choices = {
    疑っている人: 'suspect', 投票先: 'vote', 信用する人: 'trust', 理由: 'why',
    別の候補: 'other', 反論: 'pushback', 残り人数: 'outlook', 身内切り: 'sacrifice',
    参加者の印象: 'opinion', 呼びかけ: 'invite', 弁明: 'defend', その他: undefined,
} as const;
const labels = Object.keys(choices);
const grammar = 'root ::= ' + labels.map(s => JSON.stringify(s)).join(' | ');
const prompt = [
    '人狼ゲームの会話を分類。質問に答えず、話題に最も近い分類名を一つだけ返す。',
    '分類名　' + labels.join('、'),
    '例　今日は誰に入れる？ → 投票先',
    '例　狼っぽいのはどの人？ → 疑っている人',
    '例　なんでそう思ったの？ → 理由',
    '例　誰なら信じられそう？ → 信用する人',
    '例　参加者はどう思う？ → 参加者の印象',
].join('\n');

let busy = false;
let retryAfter = 0;

export async function interpretTurn(text: string, names: string[], hasTopic: boolean) {
    if (process.env.JINRO_LOCAL_NLU !== '1' || busy || Date.now() < retryAfter) return;
    // ローカル専用。質問以外の試合ログや実際の役職・票は渡さない。
    const normalized = text.normalize('NFKC').toLowerCase();
    if (/https?:|www\./i.test(normalized)) return;
    let question = normalized.replace(/(?:🤖?npc|えぬぴーしー|エヌピーシー)\d+|<@!?\d+>/gu, '参加者');
    for (const name of names.filter(Boolean).sort((a, b) => b.length - a.length)) {
        question = question.replaceAll(name.normalize('NFKC').toLowerCase(), '参加者');
    }
    if (!question.trim() || question.length > 180 || /[@<>\x60]|\d{5,}|[a-z0-9_-]{16,}/i.test(question)) return;
    busy = true;
    try {
        const response = await fetch('http://127.0.0.1:18083/v1/chat/completions', {
            method: 'POST', redirect: 'error', signal: AbortSignal.timeout(2500),
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                model: 'jinro', stream: false, temperature: 0, max_tokens: 16, grammar,
                chat_template_kwargs: { enable_thinking: false },
                messages: [
                    { role: 'system', content: prompt },
                    { role: 'user', content: (hasTopic ? '続きの発言　' : '発言　') + question + ' →' },
                ],
            }),
        });
        if (!response.ok) throw Error('unavailable');
        const data = await response.json() as { choices?: { message?: { content?: unknown }; finish_reason?: string }[] };
        const choice = data.choices?.[0];
        const code = choice?.message?.content;
        if (choice?.finish_reason !== 'stop' || typeof code !== 'string' || !Object.hasOwn(choices, code.trim())) return;
        return choices[code.trim() as keyof typeof choices];
    } catch {
        retryAfter = Date.now() + 30000;
    } finally {
        busy = false;
    }
}
