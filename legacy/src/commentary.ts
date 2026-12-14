// 入力はゲーム内の事実から組み立てた匿名の文だけ。質問原文やプレイヤー名は渡さない。
const instructions = {
    mvp: '人狼ゲームのMVPを仲間としてほめる。',
    npc: '人狼ゲームの議論で仲間に話す。質問は質問のままにする。',
};

// AIの返答もローカルの文章も、表示時にだけ外側のカギ括弧をそろえる。
export function quoteLine(line: string): string {
    let text = line.trim();
    while (/^「[^「」]*」[。]?$/.test(text)) {
        text = text.replace(/^「|」[。]?$/g, '').trim();
    }
    return text ? `「${text}」` : '';
}

function facts(text: string) {
    return (text.normalize('NFKC').match(/【[A-O]】|[0-9]+|黒|白|護衛|騙|勝利|生存|投票|狂人|人狼|霊能|騎士|妖狐|昨日|初日|占い師|村人|襲撃|処刑|勝った|負け|死亡|投じ|成功|生き残|手がかり|自分|決めてない|まだ|理由/g) ?? []).join('|');
}

export async function polish(kind: keyof typeof instructions, draft: string, voice = ''): Promise<string> {
    if (!draft || process.env.JINRO_LOCAL_LLM !== '1') return draft;
    // 占った本人と対象が入れ替わるのを避ける。占い先や判定、役職を含むNPCの発言は固定する。
    if (kind === 'npc' && /占|黒|白|村人|村側|人狼|役職/.test(draft)) return draft;
    const limit = kind === 'npc' ? 4000 : 6000;
    try {
        // ローカルで用意したモデルのみ。別ホストへのリダイレクトも許可しない。
        const response = await fetch('http://127.0.0.1:18083/v1/chat/completions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            redirect: 'error',
            signal: AbortSignal.timeout(limit),
            body: JSON.stringify({
                model: 'jinro', stream: false,
                chat_template_kwargs: { enable_thinking: false },
                messages: [
                    { role: 'system', content: [instructions[kind], voice,
                        '自然な日本語に短く言い換えて。数字・白黒・【A】などはそのまま。事実を変えず、セリフだけ。'
                    ].join('\n') },
                    { role: 'user', content: draft },
                ],
                max_tokens: 64, temperature: 0.45,
            }),
        });
        if (!response.ok) return fallback(draft, 'http');
        const result = await response.json() as {
            choices?: { finish_reason: string; message?: { content?: string } }[];
        };
        const choice = result.choices?.[0];
        if (choice?.finish_reason !== 'stop') return fallback(draft, 'incomplete');
        const text = choice.message?.content?.trim().replace(/^「([^「」]+)」[。]?$/, '$1');
        if (!text || text.length < 9 || text.length > 85 || /[\r\n@<>`*_#「」]|https?:|NPC|MVP|運命|闇を|神業|伝説|覚醒|確定|絶対|無能|バカ|馬鹿/i.test(text)
            || /黒の手|すべき|ましょう|と良い|といいよ|ください|はずだ|おすすめ|しなさい/.test(text)
            || (draft.includes('入れるつもり') && !/入れる(?:つもり|よ|予定)|にしようと思/.test(text))
            || (/聞きたい|聞いておきたい/.test(draft) && !/聞きたい|聞いておきたい/.test(text))
            || !/[ぁ-ん]/.test(text) || facts(text) !== facts(draft)
            || (kind === 'npc' && /[?？]/.test(draft) !== /[?？]/.test(text))
            || (kind === 'mvp' && !/[。！!]$/.test(text))) return fallback(draft, 'validation');
        return text;
    } catch {
        return fallback(draft, 'unavailable');
    }
}

let nextNotice = 0;
function fallback(draft: string, reason: string) {
    if (Date.now() >= nextNotice) {
        console.warn(`[commentary] local model fallback (${reason})`);
        nextNotice = Date.now() + 60_000;
    }
    return draft;
}
