import { escapeMarkdown, type MessageCollector, type Message, type TextChannel } from 'discord.js';
import { classifyQuestion, type Intent as BasicIntent } from './intentModel';
import { games } from './state';
import { discussionVoice, fill, MSG } from './gameConfig';
import { polish, quoteLine } from './commentary';
import { ownBlack, publicClaims, publicVotes } from './npcKnowledge';
import { rememberRead, yesterdayRead } from './npcLogic';
import type { GameState, Player } from './types';

type Intent = BasicIntent | 'switches' | 'yesterdaySeer' | 'change';
type Seat = Pick<Player, 'id' | 'name' | 'personality' | 'isNpc' | 'alive'>;
type Line = { speaker: Seat; text: string };
type Read = { target?: Seat; text: string; rebuttal?: string; why?: string; comparison?: string };
const display = (seat: Seat) => escapeMarkdown(seat.name);
const pick = <T>(items: T[]) => items[Math.floor(Math.random() * items.length)];

// 質問への回答では実際の役職や夜の行動を参照しない。発表された占いもあくまで主張として扱う。
export function discuss(game: GameState, speaker: Seat, name = display): Read {
    const others: Seat[] = game.players.filter(p => p.alive && p.id !== speaker.id);
    const claims = publicClaims(game, speaker.id);
    const own = claims.filter(e => e.from === speaker.id);
    const candidates = others.filter(p => !own.some(e => e.target === p.id && !e.result));
    const voice = discussionVoice(speaker.personality ?? 'normal');
    const suspect = (p: Seat) => {
        switch (voice) {
            case 'polite': return `${name(p)}さんが気になります。`;
            case 'careful': return `まだ迷ってるけど、${name(p)}かな。`;
            case 'direct': return `今は${name(p)}を疑ってる。`;
            default: return `今のところ${name(p)}かな。`;
        }
    };
    const blackClaim = ownBlack(game, speaker.id, claims);
    const myBlack = blackClaim && others.find(p => p.id === blackClaim.target);
    if (myBlack && blackClaim) {
        const when = blackClaim.day === game.dayCount ? '' : `${blackClaim.day}日目に`;
        return {
            target: myBlack,
            why: `${when}自分で占って黒が出たから。ほかの人の推測より、その結果を優先してる。`,
            text: when ? `${name(myBlack)}。${when}黒が出てるし、今もそこを疑ってる。` : `${name(myBlack)}。占ったら黒だったよ。`,
            rebuttal: when ? 'その黒を今も信じてるの？ ほかの占い結果も見てほしい。' : 'え、こっちに黒？ その結果は違うよ。ほかに占い師いない？',
        };
    }
    const accusers = candidates.filter(p => claims.some(e => e.from === p.id && e.target === speaker.id && e.result));
    const accuser = accusers.length ? pick(accusers) : undefined;
    if (accuser) return {
        target: accuser, why: '自分に黒が出たからだよ。あの占い師を本物だとは思えない。', text: `${name(accuser)}。自分に黒を出してるし、その占いは信じられない。`,
        rebuttal: 'こっちは占った結果をそのまま言ってるよ。',
    };
    for (const target of candidates) {
        const black = claims.find(e => e.target === target.id && e.result);
        const source = black && game.players.find(p => p.id === black.from);
        if (!source) continue;
        const white = claims.find(e => e.target === target.id && !e.result && e.from !== source.id);
        if (white) {
            const rival = game.players.find(p => p.id === white.from);
            if (rival) return {
                text: `${name(target)}の結果、${name(source)}は黒で${name(rival)}は白だよね。みんなはどっちを信じてる？`,
            };
        }
        return {
            target, why: `${name(source)}が出した黒が気になってる。ただ、占いが本物かはまだわからないよ。`, text: `${suspect(target)}${name(source)}の黒をどう見てるか聞きたい。`,
            rebuttal: `${name(source)}が本物って決まったわけじゃないよね？`,
        };
    }

    const gray = candidates.filter(p => !claims.some(e => e.target === p.id || e.from === p.id));
    if (game.settings.voteTransparency === 'public') {
        const rounds = publicVotes(game).filter(v => v.day === game.dayCount - 1);
        const last = rounds.at(-1);
        // 決選に元の候補が残っていた場合だけ、他の候補に動いた理由を聞く。
        if (rounds.length > 1 && last) {
            const first = rounds[0].votes;
            const final = last.votes;
            const remaining = new Set(last.runoffCandidates ?? Object.values(final));
            const movers = gray.filter(p => first[p.id] && final[p.id] && first[p.id] !== final[p.id]
                && remaining.has(first[p.id]) && first[p.id] !== 'skip' && final[p.id] !== 'skip');
            if (movers.length) {
                const target = pick(movers);
                const before = game.players.find(p => p.id === first[target.id]);
                const after = game.players.find(p => p.id === final[target.id]);
                if (before && after) return {
                    target,
                    text: `${suspect(target)}昨日、${name(before)}から${name(after)}に票を変えたのはなんで？`,
                    why: `${name(before)}も決選に残ってたよね。何が決め手で${name(after)}に変えたのか聞きたい。`,
                    rebuttal: 'うん、票を変えたよ。逆に、そこまで気になるのはなんで？',
                };
            }
        }
        const voters = candidates.filter(p => last?.votes[p.id] === speaker.id);
        const voter = voters.length ? pick(voters) : undefined;
        if (voter) return {
            target: voter, why: '昨日の票だよ。自分のどこが怪しかったのか、理由を聞いておきたい。', text: `${suspect(voter)}昨日、自分に入れた理由を聞きたい。`,
            rebuttal: '昨日の時点で一番気になったから。逆に、誰に入れてほしかった？',
        };
    }

    if (!gray.length) return { text: 'まだ決めてない。みんなが占いをどこまで信じてるか聞きたいな。' };
    const spoken = new Set(game.chatLog.filter(l => l.day === game.dayCount).map(l => l.id));
    const quiet = gray.filter(p => !spoken.has(p.id));
    if (spoken.size && quiet.length && quiet.length < gray.length) {
        const target = pick(quiet);
        return { target, why: 'まだ意見が聞けてなかったから。話を聞いたら変わるかも。', text: `${suspect(target)}今日はまだ意見を聞けてないし。`,
            rebuttal: '考えてたところ。先に話した人が村人とは限らないよ。' };
    }
    const target = pick(gray);
    if (gray.length === 1 && claims.length) return {
        target, why: 'これまでに白が出た人と占い師を外すと、候補が一人になったんだよね。', text: `${suspect(target)}占いを信じるなら、ほかに候補が残ってないんだよね。`,
        rebuttal: 'ちょっと待って。そもそも、どうしてその占いを信じたの？',
    };
    return {
        target, text: suspect(target) + pick(['まだ勘だけど、そっちは誰だと思う？', '決め手はないから、意見を聞いてから決めたい。']),
        rebuttal: pick(['それだけで決めるのは早くない？', '自分もまだ迷ってる。ほかの人はどう？']),
    };
}

const active = new WeakMap<GameState, MessageCollector>();

// 朝の告知に合わせて、その日の質問だけを受け付ける。表示内容は変更しない。
export function observeDayPost(channel: TextChannel, content: string) {
    const game = games.get(channel.id);
    if (!game || game.state !== 'playing') return;
    if (content === MSG.day.discussionEnd) {
        active.get(game)?.stop();
        return;
    }
    if (game.dividedGroups || !game.players.some(p => p.alive && p.isNpc)) return;
    const day = game.dayCount;
    const duration = game.settings.discussionTime;
    const alive = game.players.filter(p => p.alive).length;
    if (content !== fill(MSG.day.morningAnnounce, { day, alive, duration })) return;
    active.get(game)?.stop();
    const conversation = new Conversation(game);
    const round = channel.createMessageCollector({
        time: duration * 1000,
        filter: m => !m.author.bot && m.content.length > 0 && m.content.length <= 180 && !m.content.startsWith('/'),
    });
    active.set(game, round);
    game.collectors.push(round);
    round.once('end', () => {
        if (active.get(game) === round) active.delete(game);
        game.collectors = game.collectors.filter(c => c !== round);
    });
    round.on('collect', message => {
        if (day !== game.dayCount || active.get(game) !== round) return;
        conversation.answer(message, round).catch(e => console.error('NPC reply failed:', e.message));
    });
}

function intentOf(q: string, addressed: boolean, hasSubject: boolean): Intent | undefined {
    if (addressed && /^(?:おはよ[うー]?|おっす|やっほー?|こんにちは|よろしく|いる|話せる)[?!。]*$/.test(q)) return 'greet';
    const yesterday = /昨日|きのう|前日|前の日|前の投票|前回/.test(q);
    if (addressed && yesterday && /意見|考え|本命|予想|疑い先|印象/.test(q) && /変|かわ|違|同じ/.test(q)) return 'change';
    if (/票|決選|再投票|入れ先/.test(q) && /変え|替え|変わ|動い|かえた|ずらし|変化/.test(q)) return 'switches';
    if (yesterday && /投票|票|入れ|いれ|吊|いった/.test(q)) return 'previous';
    if (yesterday && /占い|占った|判定|うらない/.test(q)) return 'yesterdaySeer';
    if (addressed && !hasSubject && /^(?:は|って|も)?(?:狼|人狼|おおかみ|オオカミ|黒)(?:なの|なん|ですか|なのか|か)?[?]+$/.test(q)) return 'defend';
    if (hasSubject && /疑|うたが|村目|気になる|信じ|どう|怪し|あやし|思う|おもう|印象|見て|黒|白|狼|信用/.test(q)) return 'opinion';
    if (/なんで|何で|なぜ|何故|どうして|理由|根拠|どういうこと|詳しく|くわしく/.test(q)) return 'why';
    // 明示的な呼びかけ・返信のときだけ、言い換えも拾う。曖昧なら従来の判定を続ける。
    if (addressed && !hasSubject && !/^(?:が|は)?(?:怪しい|あやしい|黒|人狼|狼|村人)(?:だと思う)?[。!]*$/.test(q)) {
        const inferred = classifyQuestion(q);
        if (inferred && inferred !== 'previous') return inferred;
    }
    if (addressed && /占い(?:師|結果)|占った|うらない/.test(q)) return 'seer';
    if (/誰|だれ|どこ|吊り先|投票先/.test(q)) {
        if (/信じ|信用|白い|白っぽ|村目/.test(q)) return 'trust';
        if (/投票|入れ|いれ|吊|つる|票/.test(q)) return 'vote';
        if (/怪|あやし|疑|うたが|気になる|狼|黒|オオカミ|おおかみ|思|おもう|にする|誰[?]|だれ[?]/.test(q)) return 'suspect';
    }
    if (!addressed) return;
    if (/怪しい人|怪しいやつ|怪しい奴|黒い人|人狼っぽい人/.test(q)) return 'suspect';
    if (/占い|占った|占って|うらない|結果|対抗/.test(q)) return 'seer';
    if (/^(?:が|は)?(?:村人|狼|人狼|怪しい|黒)だと思う[。!]*$/.test(q)) return;
    if (/^(?:が|は)?(?:怪しい|あやしい|黒|人狼|狼|村人)[。!]*$/.test(q)) return;
    if (/疑ってる|怪しく|怪しい|黒い|黒っぽ|人狼|狼なの|弁明|反論|村人|役職|co[?]/.test(q)) return 'defend';
    if (/投票|入れる|いれる|吊り|票先/.test(q)) return 'vote';
    if (/どう|意見|考え|予想|推理|怪し|あやし|聞かせ|話して|教えて|誰|だれ|どっち|^は?[?]+$/.test(q)) return 'suspect';
}

class Conversation {
    private readonly claimCounts = new Map<string, number>();
    private readonly reads = new Map<string, Read>();
    private readonly recent = new Map<string, { npc: Player; at: number; read: Read }>();
    private readonly replies = new Map<string, { npc: Player; read: Read }>();
    private readonly requests = new Map<string, number>();
    private readonly pending = new Set<string>();
    private readonly aliases: Map<string, string>;
    private readonly seats: Player[];

    constructor(private readonly game: GameState) {
        this.seats = [...game.players];
        this.aliases = new Map(this.seats.map((p, i) => [p.id, `【${String.fromCharCode(65 + i)}】`]));
    }

    private label = (p: Seat) => this.aliases.get(p.id) ?? 'その人';
    private render = (s: string) => s.replace(/【([A-O])】/g, (_, key: string) => {
        const p = this.seats[key.charCodeAt(0) - 65];
        return p ? display(p) : 'その人';
    });

    private yesterdayVotes(npc: Player, switches: boolean, subject?: Player): Read {
        const { game, label, seats } = this;
        if (game.dayCount === 1) return { text: '今日が最初の投票だよ。' };
        if (game.settings.voteTransparency !== 'public') return { text: '今回は匿名投票だから、昨日の投票先は伏せておくね。' };
        const rounds = publicVotes(game).filter(v => v.day === game.dayCount - 1);
        const first = rounds[0]?.votes;
        const last = rounds.at(-1)?.votes;
        if (!first || !last) return { text: '昨日の投票先は公表されてないよ。' };
        const choice = (id: string) => {
            if (id === 'skip') return '処刑なし';
            const target = seats.find(p => p.id === id);
            return target && label(target);
        };
        const voter = subject ?? npc;
        if (!switches) {
            const target = choice(last[voter.id]);
            if (!target) return { text: '昨日の票は記録に残ってないみたい。' };
            const who = voter === npc ? '昨日の最後の投票は' : `昨日の最後の投票で${label(voter)}は`;
            return { text: `${who}${target}に入れたよ。` };
        }
        if (rounds.length < 2) return { text: '昨日は決選投票までいってないよ。' };
        const moved = seats.filter(p => first[p.id] && last[p.id] && first[p.id] !== last[p.id]
            && choice(first[p.id]) && choice(last[p.id]));
        const person = subject ? moved.find(p => p === subject) : moved.length ? pick(moved) : undefined;
        if (!person && subject) {
            const same = first[subject.id] === last[subject.id] && choice(last[subject.id]);
            const who = subject === npc ? '自分' : label(subject);
            return { text: same ? `${who}は最初も決選も${same}。変えてないよ。` : `${who}の票は両方そろってないから、比べられないよ。` };
        }
        if (!person) return { text: '公表された票を見た限り、変更は見当たらないよ。' };
        const before = first[person.id];
        const after = last[person.id];
        const who = person === npc ? '自分' : label(person);
        const remaining = rounds.at(-1)?.runoffCandidates;
        const stayed = (remaining ?? Object.values(last)).includes(before);
        const ownReason = remaining && !stayed
            ? `${choice(before)}が決選に残らなかったから、残った中で${choice(after)}を選んだよ。`
            : `最初は${choice(before)}に入れたけど、決選で考え直したんだよね。`;
        return {
            text: `${who}は最初${choice(before)}に入れて、決選で${choice(after)}に変えてるよ。`,
            why: person === npc ? ownReason
                : stayed ? `${choice(before)}も決選に残ってたから、票を動かしたのが気になったんだよね。`
                : '決選では候補が絞られるし、票を変えただけで怪しいとは思わないよ。',
        };
    }

    private answerFor(intent: Intent, npc: Player, subject?: Player, previous?: Read): Read {
        const { game, label } = this;
        const claims = publicClaims(game, npc.id);
        const player = (id: string) => this.seats.find(p => p.id === id);
        const prior = this.reads.get(npc.id);
        const changed = prior && claims.length !== this.claimCounts.get(npc.id);
        if (intent === 'greet') return { text: pick(['よろしく。もう気になる人いる？', 'いるよ。今のところ誰を疑ってる？']) };
        if (intent === 'previous' || intent === 'switches') return this.yesterdayVotes(npc, intent === 'switches', subject);
        if (intent === 'defend') return { text: pick(['どの発言が引っかかった？ 理由を聞かせてほしい。', '自分は村側だよ。どこが怪しかった？']) };
        if (intent === 'why') {
            const last = previous ?? prior;
            if (!last) return { text: 'どの話のこと？ 気になる人がいるなら名前を教えて。' };
            if (last.why) return { text: last.why };
            if (last.target) return { text: `${label(last.target)}はまだ勘だよ。はっきりした根拠はない。` };
            return { text: '今出てる情報だけだと、まだ決めきれないんだよね。' };
        }
        if (intent === 'opinion' && subject) {
            if (subject.id === npc.id) return { text: '自分のこと？ どこが気になった？' };
            const onTarget = claims.filter(c => c.target === subject.id).reverse();
            const who = label(subject);
            if (onTarget.some(c => c.result) && onTarget.some(c => !c.result)) {
                return { text: `${who}は白と黒が割れてる。どっちの占いを信じるかで変わるね。` };
            }
            if (onTarget.length) {
                const source = player(onTarget[0].from);
                const by = source && source.id !== npc.id ? label(source) : '自分';
                const color = onTarget[0].result ? '黒' : '白';
                const when = onTarget[0].day === game.dayCount ? '' : `${onTarget[0].day}日目に`;
                return { text: `${who}には${when}${by}が${color}を出してる。${onTarget[0].result ? '今は疑ってるよ。' : 'いったん候補から外してるよ。'}`,
                    why: `${by}の占いで${color}が出てるからだよ。` };
            }
            if (!changed && prior?.target?.id === subject.id) return { text: `${who}はさっきから気になってる。`, why: prior.why ?? 'まだ勘だよ。' };
            const spoke = game.chatLog.some(l => l.id === subject.id && l.day === game.dayCount);
            return { text: spoke ? `${who}はまだ判断できないな。今日どこに投票するか見たい。` : `${who}の意見をまだ聞けてないから、先に話を聞きたいな。` };
        }
        if (intent === 'seer' || intent === 'yesterdaySeer' || intent === 'trust') {
            const day = intent === 'yesterdaySeer' ? game.dayCount - 1 : game.dayCount;
            const daily = claims.filter(c => c.day === day);
            const claim = intent === 'trust'
                ? [...claims].reverse().find(c => !c.result && c.target !== npc.id && player(c.target)?.alive &&
                    !claims.some(d => d.target === c.target && d.result))
                : daily.find(c => c.from === npc.id) ?? daily[0];
            const target = claim && player(claim.target);
            const source = claim && player(claim.from);
            if (!claim || !source || !target) {
                if (intent === 'trust') return { text: '今のところ、安心して任せられる人は決めてないよ。' };
                return { text: intent === 'seer' ? '今日の占い結果はまだ出てないよ。' : '昨日の占い結果は見当たらないよ。' };
            }
            const by = source.id === npc.id ? '自分' : label(source);
            const when = claim.day === game.dayCount ? '' : `${claim.day}日目に`;
            const result = `${when}${by}が${label(target)}に${claim.result ? '黒' : '白'}を出してるよ。`;
            return { text: intent === 'trust' ? `${label(target)}かな。${result}` : result, why: result };
        }
        const read = prior && !changed && prior.target?.alive ? prior : discuss(game, npc, label);
        if (intent === 'change') {
            const old = player(yesterdayRead(npc, game.dayCount) ?? '');
            if (!old) return { text: '昨日の自分の発言とは比べられないな。今日の候補なら話せるよ。' };
            const before = label(old);
            if (!read.target) return { text: `昨日は${before}が気になってた。今日はまだ決めてない。` };
            const text = old.id === read.target.id
                ? `昨日も今日も${before}が気になってる。`
                : `昨日は${before}を疑ってたけど、今日は${label(read.target)}かな。`;
            return { ...read, comparison: text };
        }
        return read;
    }

    async answer(message: Message, round: MessageCollector) {
        const { game } = this;
        if (game.state !== 'playing' || game.winnerTeam || game.dividedGroups || round.ended ||
            message.author.bot || message.channelId !== game.channel.id) return;
        const asker = this.seats.find(p => p.id === message.author.id && p.alive && !p.isNpc);
        if (!asker) return;

        const input = message.content.normalize('NFKC').toLowerCase().replace(/[\s、,:🤖]/gu, '');
        const npcs = this.seats.filter(p => p.alive && p.isNpc);
        const named = [...input.matchAll(/(?:npc|えぬぴーしー|エヌピーシー)(\d+)(?:さん|くん)?/gu)];
        const find = (n: string) => npcs.find(p => p.name === `🤖NPC${n}`);
        const recent = this.recent.get(asker.id);
        const reference = message.reference?.messageId;
        const context = reference ? this.replies.get(reference) : recent && Date.now() - recent.at < 18000 ? recent : undefined;
        const direct = named[0] && find(named[0][1]);
        if (named.length && !direct) return;
        const q = input.replace(/(?:npc|えぬぴーしー|エヌピーシー)\d+(?:さん|くん)?/gu, '');
        // 「NPC1に投票する」は他の参加者に向けた宣言。質問扱いしない。
        if (direct && named.length === 1 && !/[?]|誰|だれ|なんで|なぜ|どう/.test(q) &&
            /^(?:(?:俺|僕|私|自分|おれ|ぼく|わたし)(?:は|も)?)?(?:今日(?:は)?)?(?:に(?:投票|入れ|いれ)|(?:が|は|を)?(?:怪しい|あやしい|疑ってる|黒だ|狼だ|人狼だ)(?:と思う|と思ってる|よ|な|わ)?[。!]?$)/.test(q)) return;
        const subject = named[1] ? find(named[1][1]) :
            /(?:俺|僕|私|自分|おれ|ぼく|わたし)(?:のこと|は|を|って)/.test(q) ? asker : undefined;
        if (named[1] && !subject) return;
        const intent = intentOf(q, !!direct || !!context, !!subject);
        if (!intent) return;
        const solo = this.seats.filter(p => p.alive && !p.isNpc).length === 1;
        const npc = direct ?? context?.npc ?? (solo && intent !== 'why' && npcs.length ? pick(npcs) : undefined);
        if (!npc?.alive || this.pending.has(asker.id) || this.pending.has(npc.id)) return;

        // 「票を変えた？」は本人への質問。「票を変えた人いる？」なら全員から探す。
        const asksSelf = intent === 'switches' && /変え|替え|かえた|ずらし/.test(q) &&
            !/誰|だれ|人|ひと|いる|いた|やつ|奴|ほか/.test(q);
        const about = subject ?? (asksSelf ? npc : undefined);
        const key = [asker.id, npc.id, intent, about?.id].join('/');
        const now = Date.now();
        if (now - (this.requests.get(key) ?? 0) < 5000) return;
        const available = [...this.requests.values()].filter(at => now - at < 10000);
        if (available.length >= 6) return;
        this.requests.set(key, now);
        this.pending.add(asker.id);
        this.pending.add(npc.id);
        try {
            const publicCount = publicClaims(game, npc.id).length;
            const previous = context?.npc.id === npc.id ? context.read : undefined;
            const read = this.answerFor(intent, npc, about, previous);
            const voice = discussionVoice(npc.personality ?? 'normal');
            // 投票予定だけを聞かれても、その根拠と疑いの発言を上書きしない。
            const plan = intent === 'vote' && read.target;
            const description = intent === 'change' ? read.comparison ?? read.text : read.text;
            const text = plan ? `今のところ${this.label(plan)}に入れるつもり。` : description;
            const keepFacts = intent === 'switches' || intent === 'previous' || intent === 'change' || /決選|票を変え/.test(text);
            const draft = keepFacts ? text :
                await polish('npc', text, voice === 'polite' ? '丁寧な口調。' : '友達と話す口調。');
            if (round.ended || active.get(game) !== round || game.dividedGroups || game.winnerTeam || !npc.alive || !asker.alive) return;
            const lines: Line[] = [{ speaker: npc, text: this.render(draft) }];
            if (intent === 'suspect' && read.target?.isNpc && read.rebuttal && !this.reads.has(npc.id)) lines.push({ speaker: read.target, text: read.rebuttal });
            const reply = await message.reply({
                content: lines.map(l => `**${display(l.speaker)}**　${quoteLine(l.text)}`).join('\n'),
                allowedMentions: { parse: [], repliedUser: false },
            });
            if (round.ended || active.get(game) !== round) return;
            const last = { npc, at: Date.now(), read };
            this.recent.set(asker.id, last);
            if (reply?.id) this.replies.set(reply.id, last);
            if (read.target) {
                this.claimCounts.set(npc.id, publicCount);
                this.reads.set(npc.id, read);
                rememberRead(npc, game.dayCount, read.target.id);
            }
            for (const { speaker, text } of lines) {
                const entry = { id: speaker.id, name: speaker.name, content: text, day: game.dayCount };
                game.chatLog.push(entry);
                game.timeline.push({ ...entry, type: 'chat' });
            }
            if (game.chatLog.length > 100) game.chatLog.splice(0, game.chatLog.length - 100);
            if (game.timeline.length > 500) game.timeline.splice(0, game.timeline.length - 500);
        } catch (error) {
            this.requests.delete(key);
            throw error;
        } finally {
            this.pending.delete(asker.id);
            this.pending.delete(npc.id);
        }
    }
}
