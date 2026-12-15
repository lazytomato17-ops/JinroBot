import { localChat } from './localModel';

// 入力はゲーム内の事実から組み立てた匿名の文だけ。質問原文やプレイヤー名は渡さない。
const instructions = {
    mvp: '対戦後の友達へのほめ言葉。具体的なプレーはそのまま、語尾を少し変えて。',
    npc: '質問には答えず、質問のまま言い換えて。',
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
    const prompt = [
        '日本語の校正。台詞の意味と長さは保って、自然な話し言葉に少しだけ言い換えて。説明や前置きは不要。',
        instructions[kind], voice, '数字と記号はそのまま。別の話を付け足さない。',
    ].join('\n');
    // 投票予定では宛先を、試合後は最初のプレーを生成時点から固定する。
    const vote = kind === 'npc' && draft.match(/^今のところ(【[A-O]】に)入れるつもり。$/);
    const prefix = vote ? vote[1] : kind === 'mvp' ? draft.match(/^.+?[！。](?=.+)/)?.[0] ?? '' : '';
    const result = await localChat(prompt, '「' + draft + '」', limit, prefix);
    if (!result) return draft;
    const text = result.replace(/^「([^「」]+)」[。]?$/, '$1');
    if (!text || text.length < 9 || text.length > Math.min(85, draft.length + 10) || /[\r\n@<>`*_#「」]|https?:|NPC|MVP|運命|闇を|神業|伝説|覚醒|確定|絶対|無能|バカ|馬鹿/i.test(text)
        || /戦略|戦術|昼の話|プレー|セリフ|台詞|校正|言い換え|ておいて|なさい|黒の手|すべき|ましょう|と良い|といいよ|ください|はずだ|おすすめ/.test(text)
        || (draft.includes('入れるつもり') &&
            !/^(?:今は|今なら|今のところ、?|今のところは|今日は|自分は|今回は)?【[A-O]】(?:さん)?に(?:入れる(?:つもり|よ|予定)|しようと思ってる)(?:だよ|だ|です|よ|かな|ね|なんだ)?[。!！]?$/.test(text))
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
