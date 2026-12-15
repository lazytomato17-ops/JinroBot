import { localChat, type Shape } from './localModel';

// 入力はゲーム内の事実から組み立てた匿名の文だけ。質問原文やプレイヤー名は渡さない。
type Kind = 'mvp' | 'npc';

// 記録された事実を保持し、リアクションや聞き返しなどの短い一部分だけを生成する。
type Composition = { task: string; input: string; lead?: string; shape?: Shape };
function composition(kind: Kind, draft: string): Composition {
    if (kind === 'mvp') {
        const play = draft.match(/^.+?[！。](?=.+)/)?.[0] ?? draft;
        const lead = facts(play) === facts(draft) ? play : draft;
        const starts = /護衛|襲撃/.test(draft) ? ['よく', 'あそこで', 'その読み', 'そこまで']
            : /投票|一票|決選/.test(draft) ? ['あの時', 'よく', 'あそこで', 'その判断']
            : /黒|占い/.test(draft) ? ['よく', 'あそこで', 'そこを', 'その読み']
            : ['よく', 'あそこで', '最後まで', 'あの場面'];
        return { lead, shape: { starts, end: '！' }, input: lead,
            task: '友達の活躍を見て驚いた。何がうまかったか、本人に短い一言で伝えて。結果の説明は要らない。' };
    }
    const vote = draft.match(/^今のところ(【[A-O]】に)入れるつもり。$/);
    if (vote) return { task: '自分が投票する予定の相手を答えて。', input: draft,
        shape: { starts: [vote[1] + '入れる', '今は' + vote[1] + '入れる', '今日は' + vote[1] + 'しようと'], end: '。' } };
    const parts = draft.match(/^(.+?[。！？])\s*(.+)$/);
    if (parts && /[？?]/.test(draft)) {
        const question = /[？?]$/.test(parts[2]);
        const starts = /気になる人/.test(parts[2]) ? ['今、気になる人', '誰か気になる人', '気になる人']
            : /誰を疑ってる/.test(parts[2]) ? ['今、誰を疑って', '誰が怪しいと', '今一番怪しいのは']
            : /どうした/.test(parts[2]) ? ['どうした', '何か聞きたい', 'どうかした']
            : /理由/.test(parts[2]) ? ['その理由', '理由を', 'もう少し理由を'] : undefined;
        return { lead: parts[1], input: parts[2], shape: starts ? { starts, end: question ? '？' : '。' } : undefined,
            task: question ? '同じ質問を別の言い方で短く聞いて。' : '同じお願いを別の言い方で短く伝えて。' };
    }
    return { task: '意味は変えず、別の言い方で短く伝えて。質問には答えず質問のままにして。', input: draft };
}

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

export async function polish(kind: Kind, draft: string, voice = '', remainingMs = Infinity): Promise<string> {
    if (!draft || process.env.JINRO_LOCAL_LLM !== '1') return draft;
    // 占った本人と対象が入れ替わるのを避ける。占い先や判定、役職を含むNPCの発言は固定する。
    if (kind === 'npc' && /占|黒|白|村人|村側|人狼|役職/.test(draft)) return draft;
    const limit = Math.min(kind === 'npc' ? 4000 : 6000, remainingMs);
    if (limit < 500) return draft;
    const { lead, task, input, shape } = composition(kind, draft);
    const prompt = [task, voice || 'くだけた日本語。', '説明や前置きは不要。台詞一つだけ。'].join('\n');
    const result = await localChat(prompt, input, limit, shape);
    if (!result) return draft;
    const phrase = result.replace(/^「([^「」]+)」[。]?$/, '$1').trim();
    if (lead && kind === 'npc' && phrase.replace(/[\s。？！?!]/g, '') === input.replace(/[\s。？！?!]/g, '')) return draft;
    if (lead && (!phrase || lead.includes(phrase) || phrase.includes(lead)
        || /数字|事実|そのまま|繰り返|裏付け|友達|説明|最近|裏切|勝ち|負け|逆転|仲間|チーム|おかげで|全員|みんな|完璧|神|天才|最強|さらなる|素晴らしいです/.test(phrase))) return draft;
    if (kind === 'mvp' && /票|黒|白|占|人狼|襲撃|護衛|村人|投票|霊能|騎士|勝利|敗北|役職|[0-9０-９]/.test(phrase)) return draft;
    const text = lead ? lead + (kind === 'npc' ? '' : ' ') + phrase : phrase;
    if (!text || text.length < 9 || text.length > Math.min(85, draft.length + (kind === 'mvp' ? 18 : 10)) || /[\r\n@<>`*_#「」]|https?:|NPC|MVP|運命|闇を|神業|伝説|覚醒|確定|絶対|無能|バカ|馬鹿/i.test(text)
        || /数字と事実|言葉遣い|指示通り|(.{3,})\1|戦略|戦術|昼の話|プレー|セリフ|台詞|校正|言い換え|ておいて|なさい|黒の手|すべき|ましょう|と良い|といいよ|ください|はずだ|おすすめ/.test(text)
        || (draft.includes('入れるつもり') &&
            !/^(?:今は|今なら|今のところ、?|今のところは|今日は|自分は|今回は)?【[A-O]】(?:さん)?に(?:入れる(?:つもり|よ|予定)|しようと思ってる)(?:だよ|だ|です|よ|かな|ね|なんだ)?[。!！]?$/.test(text))
        || (/聞きたい|聞いておきたい/.test(draft) && !/聞きたい|聞いておきたい/.test(text))
        || !/[ぁ-ん]/.test(text) || facts(text) !== facts(draft)
        || (text.match(/[?？]/g)?.length ?? 0) !== (draft.match(/[?？]/g)?.length ?? 0)
        || (kind === 'npc' && /疑ってる/.test(draft) && !/疑|怪し|気に[なして]/.test(text))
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
