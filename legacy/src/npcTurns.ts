import type { GameState, Player } from './types';
import type { Seat } from './npcDebate';
import { publicClaims, publicVotes } from './npcKnowledge';
import { yesterdayRead } from './npcLogic';

// 話題と、NPC自身が公言した投票候補は別にする。仮の候補や相手の主張では票を変えない。
export type Topic = { focus?: Seat; excluded?: string[] };
export type Turn = Topic & { text: string; why?: string };
type Label = (p: Seat) => string;

export function topicOf(read?: Topic & { target?: Seat }) {
    return read?.focus ?? read?.target;
}

export function otherCandidate(game: GameState, npc: Player, previous: Topic | undefined,
    main: Seat | undefined, subject: Seat | undefined, label: Label, defended?: string): Turn {
    const skip = subject ?? topicOf(previous) ?? main;
    if (!skip) return { text: '誰をいったん外して考えればいい？' };
    const excluded = new Set(previous?.excluded ?? []);
    excluded.add(skip.id);
    if (main) excluded.add(main.id);
    const claims = publicClaims(game, npc.id);
    const others = game.players.filter(p => p.alive && p !== npc && p.id !== defended && !excluded.has(p.id));
    const black = others.find(p => claims.some(c => c.target === p.id && c.result) &&
        !claims.some(c => c.target === p.id && !c.result));
    const gray = others.filter(p => !claims.some(c => c.from === p.id || c.target === p.id));
    const last = publicVotes(game).filter(v => v.day === game.dayCount - 1).at(-1);
    const voter = gray.find(p => last?.votes[p.id] === npc.id);
    const quiet = gray.filter(p => !game.chatLog.some(l => l.id === p.id && l.day === game.dayCount));
    const pool = quiet.length && quiet.length < gray.length ? quiet : gray;
    const next = black ?? voter ?? (pool.length ? pool[Math.floor(Math.random() * pool.length)] : undefined);
    if (!next) return { text: 'ほかに今の材料で疑える人は思いつかないな。占いをどこまで信じる？', excluded: [...excluded] };
    const why = black ? `${label(next)}にも黒が出てるから。どっちの判定を信じるか迷う。`
        : voter ? `${label(next)}は昨日、自分に入れてたから。理由を聞いておきたい。`
        : pool === quiet ? `${label(next)}の意見を今日はまだ聞けてないんだよね。`
        : `${label(next)}にはまだ占いの結果が出てない。今は話を聞いてみたいくらいかな。`;
    return { text: `${label(skip)}を外すなら${label(next)}かな。${why}`, why, focus: next, excluded: [...excluded] };
}

export function consistency(game: GameState, speaker: Player, subject: Player | undefined,
    reads: ReadonlyMap<string, { target?: Seat }>, label: Label): Turn {
    const rows = game.players.flatMap(p => {
        if (!p.alive || !p.isNpc || (subject && subject !== p)) return [];
        const yesterday = yesterdayRead(p, game.dayCount);
        const today = reads.get(p.id)?.target;
        return yesterday && today ? [{ p, yesterday, today }] : [];
    });
    const match = rows.find(r => r.yesterday === r.today.id);
    if (match) {
        const who = match.p === speaker ? '自分' : label(match.p);
        return { text: `${who}は昨日も今日も${label(match.today)}を疑ってるよ。`,
            why: '両方の日に口にした候補を比べたよ。', focus: match.p };
    }
    if (rows.length) {
        const { p, yesterday, today } = rows[0];
        const old = game.players.find(s => s.id === yesterday);
        if (old) return { text: `${p === speaker ? '自分' : label(p)}は昨日は${label(old)}、今日は${label(today)}を挙げてるよ。`, focus: p };
    }
    return { text: '昨日と今日、両方の発言を比べられる人はまだいないよ。' };
}

// 聞き取れなかった意見の裏付けには、実際に公表されたことだけを使う。
export function continueTopic(game: GameState, npc: Player, subject: Seat, label: Label,
    previous: Turn | undefined, stated?: Seat): Turn {
    const who = label(subject);
    const focus = subject;
    if (subject === npc) return { text: '自分のどの発言が引っかかった？', focus };
    const claims = publicClaims(game, npc.id).filter(c => c.target === subject.id);
    const black = claims.find(c => c.result);
    const white = claims.find(c => !c.result);
    const source = (id: string) => game.players.find(p => p.id === id);
    const from = (id: string) => {
        const player = source(id);
        return player === npc ? '自分' : player ? label(player) : '誰か';
    };
    const previousVote = publicVotes(game).filter(v => v.day === game.dayCount - 1).at(-1);
    const voted = source(previousVote?.votes[subject.id] ?? '');
    const points: Turn[] = [];
    if (black && white) points.push({
        text: `${who}は${from(black.from)}が黒、${from(white.from)}が白だよね。どっちを信じてる？`,
        why: '二人の占いが割れてるから、片方の結果だけでは決められないよ。', focus,
    });
    else if (black || white) {
        const claim = black ?? white!;
        const fact = `${from(claim.from)}が${who}に${claim.result ? '黒' : '白'}を出してる`;
        points.push({ text: `${fact}よね。その占いも含めてどう見てる？`, why: `${fact}から。占いが本物かは別の話だけどね。`, focus });
    }
    if (voted) points.push({
        text: `${who}は昨日の最後に${label(voted)}へ入れてたよね。あの票も気になってる？`,
        why: `${who}の話と投票先が合ってるか、見比べたいんだ。`, focus,
    });
    if (stated) points.push({
        text: `${who}は今日${label(stated)}を疑ってたよね。そこが気になった？`,
        why: `${who}が${label(stated)}を挙げた理由を聞いてみたいんだ。`, focus,
    });
    const heard = game.chatLog.some(l => l.day === game.dayCount && l.id === subject.id);
    points.push(heard ? { text: `${who}のどの発言が気になった？ そこをもう少し聞きたい。`, focus,
        why: `${who}が何を言ったときの話か、まだ分からなかったんだ。` }
        : { text: `${who}の話だね。今日はまだ本人の意見を聞けてないけど、何か気づいた？`, focus,
            why: `${who}の考えが分からないまま決めたくないから。` });
    return points.find(p => p.text !== previous?.text) ?? { text: `${who}は今のところ、疑ってる側？ それとも残したい側？`, focus };
}

// その日の公開ログから、引用された言葉を実際に使った人を探す。
// 発言本文を再送せず、質問者自身・別の日・他人の引用は発言元に数えない。
export function findRemark(game: GameState, fragment: string, asker: Player, npc: Player,
    subject: Player | undefined, label: Label): Turn {
    const normalize = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[\s、。?!🤖]/gu, '');
    const needle = normalize(fragment);
    if (needle.length < 2) return { text: 'もう少し長く引用してくれる？' };
    const ids = new Set(game.chatLog.filter(l => l.day === game.dayCount && l.id !== asker.id &&
        normalize(l.content.replace(/[「『“][^」』”]*[」』”]/gu, '')).includes(needle)).map(l => l.id));
    const matches = game.players.filter(p => ids.has(p.id));
    const who = (p: Player) => p === npc ? '自分' : label(p);
    if (!matches.length) return { text: '今日の発言にはその言い方が見当たらないな。前後はどんな話だった？' };
    if (matches.length > 1) return {
        text: `${matches.slice(0, 2).map(who).join('と')}がその言葉を使ってるよ。どの場面の話？`,
    };
    const focus = matches[0];
    const text = subject && subject !== focus
        ? `その言い方をしてたのは${who(focus)}だよ。${who(subject)}のどの発言とつながるの？`
        : `今日それを言ってたのは${who(focus)}だよ。どこが気になった？`;
    return { text, focus, why: '今日のやり取りにそのままの言葉が残ってたよ。' };
}
