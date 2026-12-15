import type { GameState, Player } from './types';
import { classifyArgument } from './intentModel';
import { publicEvidence, publicVotes } from './npcKnowledge';

export type Seat = Pick<Player, 'id' | 'name' | 'personality' | 'isNpc' | 'alive'>;
type Name = (p: Seat) => string;
export type Argument = 'ballot' | 'white' | 'spoke';
export type Defense = { subject: string; kind: Argument };
type Check = { fact: string; accepted?: boolean; why?: string };

// プレイヤーの言葉は照合する項目の選択にだけ使う。人狼かどうかは調べない。
export function argumentIn(q: string): Argument | undefined {
    if (/誰|だれ|今日の投票|に入れる|にいれる|予定|つもり|投票する|結果は[?]/.test(q)) return;
    if (/(?:人狼|狼|黒|おおかみ|オオカミ)/.test(q) && /投票|票を?入れ|に入れ|にいれ|に投じ/.test(q)) return 'ballot';
    if (/白(?:判定|もら|貰|出|が出|を出|って出|だった|だよね)|占いで白/.test(q)) return 'white';
    if (/(?:さっき|もう|今日|今|ちゃんと).*(?:しゃべ|喋|話し|発言|答え|反論|説明).*(?:た|てる)/.test(q)) return 'spoke';
    const inferred = classifyArgument(q);
    if (inferred === 'ballot' && /狼|黒|おおかみ/.test(q)) return inferred;
    if (inferred === 'white' && /白|シロ/.test(q)) return inferred;
    if (inferred === 'spoke' && /喋|話|しゃべ|意見|発言|答え|反論/.test(q)) return inferred;
}

export function checkDefense(game: GameState, listener: Seat, subject: Seat, kind: Argument, name: Name, namedTarget?: Seat): Check {
    const claims = publicEvidence(game, listener.id);
    const who = name(subject);
    const onSubject = claims.filter(e => e.type === 'divine' && e.target === subject.id);
    const black = onSubject.find(e => e.result);
    const white = onSubject.find(e => !e.result);
    const by = (id: string) => {
        const player = game.players.find(p => p.id === id);
        return player ? name(player) : '誰か';
    };
    if (kind === 'spoke') {
        const spoke = game.chatLog.some(l => l.day === game.dayCount && l.id === subject.id);
        return spoke ? { fact: `確かに、${who}も話してたね。`, accepted: true,
            why: '発言が少ないのが気になってたけど、それだけで決めるのは早いと思って。' }
            : { fact: `今日の${who}の発言はまだ見つけられないな。どの話？` };
    }
    if (kind === 'white') {
        if (!white) return { fact: `${who}に白を出した人はまだ見当たらないよ。誰の占い？` };
        if (black) return { fact: `${by(white.from)}は白、${by(black.from)}は黒。判定が割れてるから、${who}を外すのはまだ早いかな。` };
        return { fact: `${by(white.from)}が${who}に白を出してるね。`, accepted: true,
            why: `${by(white.from)}の白をいったん信じることにした。対抗が出たら考え直すよ。` };
    }
    if (game.settings.voteTransparency !== 'public') return { fact: '匿名投票だから、誰が誰に入れたかは確認できないよ。' };
    const rounds = publicVotes(game).filter(v => v.day === game.dayCount - 1);
    const last = rounds.at(-1)?.votes[subject.id];
    if (!last) return { fact: `昨日の${who}の票は公開記録にないよ。` };
    if (last === 'skip') return { fact: `${who}の最後の票は「処刑なし」だったよ。` };
    const target = by(last);
    if (namedTarget && namedTarget.id !== last) return {
        fact: `昨日の最後の票を見たら、${who}が入れたのは${name(namedTarget)}じゃなくて${target}だったよ。`,
    };
    const fact = `${who}が昨日${rounds.length > 1 ? 'の決選で' : ''}${target}に入れたのは確かだね。`;
    const reports = claims.filter(e => e.target === last && (e.type === 'medium_co' || e.type === 'divine'));
    const report = reports.find(e => e.type === 'medium_co' && e.result) ?? reports.find(e => e.result);
    if (!report) return { fact: fact + `ただ、${target}に黒が出た話は聞いてないよ。` };
    if (reports.some(e => !e.result)) return { fact: fact + `でも${target}には白も出てる。どっちを信じる？` };
    const role = report.type === 'medium_co' ? '霊能' : '占い';
    const detail = `${by(report.from)}の${role}で黒が出た${target}に、${who}は昨日${rounds.length > 1 ? 'の決選で' : ''}入れてるね。`;
    if (black) return { fact: detail + `ただ、${who}自身にも黒が出てる。そこはどう思う？` };
    if (report.from === subject.id) return { fact: detail + '自分の判定に合わせてるから、それだけで白とは言い切れないな。' };
    return { fact: detail, accepted: true,
        why: `${by(report.from)}の${role}が本当なら、${who}は人狼に入れてる。身内切りの可能性はあるけど、今はほかを見たいな。` };
}

// 納得した論点は一人につき最新の一件だけ。連投で加点を重ねたり、翌日に持ち越したりしない。
const defenses = new WeakMap<Seat, Defense & { day: number }>();
export function acceptDefense(npc: Seat, day: number, defense: Defense) {
    defenses.set(npc, { ...defense, day });
}

export function currentDefense(game: GameState, npc: Seat) {
    const defense = defenses.get(npc);
    if (!defense || defense.day !== game.dayCount || game.dividedGroups) return;
    const subject = game.players.find(p => p.id === defense.subject && p.alive);
    if (!subject || publicEvidence(game, npc.id).some(e => e.type === 'divine' && e.target === subject.id && e.result)) return;
    if (checkDefense(game, npc, subject, defense.kind, p => p.id).accepted) return defense;
}

// 反論で使うのは本人の公言と公開された票だけ。内部の投票スコアや陣営には触れない。
export function explainSwitch(game: GameState, voter: Seat, before: Seat, after: Seat, name: Name, previous?: string) {
    if (previous === after.id) return `昨日から${name(after)}が気になってたんだ。決選でもう一度考えて、そっちに戻したよ。`;
    const votes = publicVotes(game).filter(v => v.day === game.dayCount - 1);
    const first = votes[0]?.votes;
    if (first?.[after.id] === voter.id) return `最初の投票で${name(after)}が自分に入れてたから。どこが怪しかったのか聞きたいんだよね。`;
    if (first?.[before.id] === after.id && first?.[after.id] === before.id)
        return `${name(before)}と${name(after)}、最初はお互いに入れてたよね。あの二人を比べて、決選では${name(after)}にしたよ。`;
    return `最初は${name(before)}に入れたけど、${name(after)}も同じくらい迷ってたんだ。決選でそっちに変えたよ。`;
}
