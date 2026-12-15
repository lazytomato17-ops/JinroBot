import { localChat } from './localModel';

// 入力はゲーム内の事実から組み立てた匿名の文だけ。質問原文やプレイヤー名は渡さない。
const instructions = {
    mvp: '人狼ゲームが終わった。MVPの仲間の活躍を具体的にほめる。指示や助言はしない。',
    npc: '人狼ゲームの昼の話し合い。相手への質問はそのまま。新しい質問は加えない。',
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
    return (text.normalize('NFKC').match(/【[A-O]】|[0-9]+|黒|白|護衛|騙|勝利|生存|投票|狂人|人狼|霊能|騎士|妖狐|昨日|初日|占い師|村人|襲撃|処刑|勝った|負け|死亡|投じ|成功|生き残|手がかり|気になる|自分|決めてない|まだ|理由/g) ?? []).join('|');
}

export async function polish(kind: keyof typeof instructions, draft: string, voice = '', remainingMs = Infinity): Promise<string> {
    if (!draft || process.env.JINRO_LOCAL_LLM !== '1') return draft;
    // 占った本人と対象が入れ替わるのを避ける。占い先や判定、役職を含むNPCの発言は固定する。
    if (kind === 'npc' && /占|黒|白|村人|村側|人狼|役職/.test(draft)) return draft;
    const limit = Math.min(kind === 'npc' ? 4000 : 6000, remainingMs);
    if (limit < 500) return draft;
    const prompt = [instructions[kind], voice,
        '意味を変えずに、日本語で友達に送る短い一言に書き換える。数字・白黒・【A】などは変えない。セリフだけ出力。'
    ].join('\n');
    const result = await localChat(prompt, draft, limit, { max_tokens: 64, temperature: 0.35, top_k: 20, top_p: 0.8 });
    if (!result) return draft;
    const text = result.replace(/^「([^「」]+)」[。]?$/, '$1');
    if (!text || text.length < 9 || text.length > 85 || /[\r\n@<>`*_#「」]|https?:|NPC|MVP|運命|闇を|神業|伝説|覚醒|確定|絶対|無能|バカ|馬鹿/i.test(text)
        || /ておいて|なさい|黒の手|すべき|ましょう|と良い|といいよ|ください|はずだ|おすすめ/.test(text)
        || (draft.includes('入れるつもり') && !/入れる(?:つもり|よ|予定)|にしようと思/.test(text))
        || (/聞きたい|聞いておきたい/.test(draft) && !/聞きたい|聞いておきたい/.test(text))
        || !/[ぁ-ん]/.test(text) || facts(text) !== facts(draft)
        || (text.match(/[?？]/g)?.length ?? 0) !== (draft.match(/[?？]/g)?.length ?? 0)
        || (kind === 'npc' && /占|狼|村人|村側|役職|CO|狂信|共有者|霊媒|狩人|妖狐|確白|確黒|視点漏れ/i.test(text))
        || (kind === 'npc' && /(?:入れ|吊|殺|死|噛)/.test(text) && !/入れ|吊|殺|死|噛/.test(draft))
        || (kind === 'mvp' && !/[。！!]$/.test(text))) return fallback(draft, 'validation');
    return text;
}

let nextNotice = 0;
function fallback(draft: string, reason: string) {
    if (Date.now() >= nextNotice) {
        console.warn(`[commentary] local model fallback (${reason})`);
        nextNotice = Date.now() + 60_000;
    }
    return draft;
}
