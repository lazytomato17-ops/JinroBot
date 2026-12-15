import { escapeMarkdown, type MessageCollector, type Message, type TextChannel } from 'discord.js';
import { continueTopic, consistency, findRemark, otherCandidate, topicOf, type Turn } from './npcTurns';
import { classifyQuestion, classifyTurn, type Intent as BasicIntent } from './intentModel';
import { matchLocally, understandTurn } from './npcUnderstanding';
import { clarify, selectTopic, compoundQuestion, type Choice } from './npcFollowUp';
import { games } from './state';
import { discussionVoice, fill, MSG, GAYA_DICTIONARY, TIMING } from './gameConfig';
import { polish, quoteLine } from './commentary';
import { acceptDefense, argumentIn, checkDefense, currentDefense, explainSwitch, type Seat, type Argument, type Defense } from './npcDebate';
import { ownBlack, publicClaims, publicEvidence, publicVotes } from './npcKnowledge';
import { rememberRead, yesterdayRead } from './npcLogic';
import type { GameState, Player } from './types';

type Intent = BasicIntent | 'switches' | 'yesterdaySeer' | 'change';
type OpenIntent = 'invite' | 'consistent' | 'other' | 'outlook' | 'pushback' | 'sacrifice' | 'open';
type Line = { speaker: Player; text: string; read: Read };
type Read = Turn & { target?: Seat; rebuttal?: string; comparison?: string;
    choices?: Choice; expectsName?: boolean; replyWhy?: string; quiet?: boolean; defense?: Defense; reset?: boolean; };
const display = (seat: Seat) => escapeMarkdown(seat.name);
const pick = <T>(items: T[]) => items[Math.floor(Math.random() * items.length)];

// 質問への回答では実際の役職や夜の行動を参照しない。発表された占いもあくまで主張として扱う。
export function discuss(game: GameState, speaker: Seat, name = display, reconsider = currentDefense(game, speaker)?.subject): Read {
    const others: Seat[] = game.players.filter(p => p.alive && p.id !== speaker.id);
    const claims = publicClaims(game, speaker.id);
    const own = claims.filter(e => e.from === speaker.id);
    const candidates = others.filter(p => p.id !== reconsider && !own.some(e => e.target === p.id && !e.result));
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
            replyWhy: `${name(speaker)}の黒だけで決めてほしくないんだ。ほかの人の占い結果も聞いた？`,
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
            replyWhy: `${name(source)}が本物かどうか、まだ分からないよね。投票先も見てほしい。`,
            rebuttal: `${name(source)}が本物って決まったわけじゃないよね？`,
        };
    }

    const otherClaims = publicEvidence(game, speaker.id).filter(e => ['medium_co', 'coroner_co', 'mason_co'].includes(e.type));
    const speakers = new Set([...otherClaims, ...claims].map(e => e.from));
    const gray = candidates.filter(p => !speakers.has(p.id) && !claims.some(e => e.target === p.id));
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
                    rebuttal: `うん、票を変えたよ。決選で${name(after)}に入れたのが気になる？`,
                    replyWhy: explainSwitch(game, target, before, after, name, yesterdayRead(target, game.dayCount)),
                };
            }
        }
        const voters = gray.filter(p => last?.votes[p.id] === speaker.id);
        const voter = voters.length ? pick(voters) : undefined;
        if (voter) return {
            target: voter, why: '昨日の票だよ。自分のどこが怪しかったのか、理由を聞いておきたい。', text: `${suspect(voter)}昨日、自分に入れた理由を聞きたい。`,
            replyWhy: `昨日は${name(speaker)}が一番気になったんだ。今日の意見も聞いてから決めるよ。`,
            rebuttal: '昨日の時点で一番気になったから。逆に、誰に入れてほしかった？',
        };
    }

    if (!gray.length) return { text: 'まだ決めてない。みんなが占いをどこまで信じてるか聞きたいな。' };
    const spoken = new Set(game.chatLog.filter(l => l.day === game.dayCount).map(l => l.id));
    const quiet = gray.filter(p => !spoken.has(p.id));
    if (spoken.size && quiet.length && quiet.length < gray.length) {
        const target = pick(quiet);
        return { target, quiet: true, why: 'まだ意見が聞けてなかったから。話を聞いたら変わるかも。', text: `${suspect(target)}今日はまだ意見を聞けてないし。`,
            rebuttal: '考えてたところ。先に話した人が村人とは限らないよ。' };
    }
    const target = pick(gray);
    if (gray.length === 1 && claims.length && !reconsider && !otherClaims.length) return {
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
    if (game.settings.gayaMode) conversation.startAmbient(round);
    game.collectors.push(round);
    round.once('end', () => {
        if (active.get(game) === round) active.delete(game);
        game.collectors = game.collectors.filter(c => c !== round);
    });
    round.on('collect', message => {
        if (day !== game.dayCount || active.get(game) !== round) return;
        return conversation.answer(message, round).catch(e => console.error('NPC reply failed:', e.message));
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
    if (/なんで|何で|なぜ|何故|どうして|理由|根拠|どういうこと|詳しく|くわしく|さっきの反論|さっきの話/.test(q)) return 'why';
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

// 質問の言い方よりも、明示された相手と直前の話題を優先する。
function turnIntent(q: string, addressed: boolean, subject: Player | undefined, followUp: boolean,
    explicit: boolean, solo: boolean): Intent | OpenIntent | undefined {
    if (!addressed && !solo) return;
    const kind = classifyTurn(q);
    if (kind === 'ignore' || !subject && /^(?:笑+|w+|草+|うん|はい|おけ|りょ|それな|了解|なるほど|ありがとう)[!。]*$/u.test(q)) return;
    if (!subject && !explicit && /^[!?。…]+$/.test(q)) return;
    if (!subject && /(?:ご飯|ごはん|夕飯|晩飯|天気|何時|おやすみ|おつかれ)/.test(q)) return;
    if (!subject && /^(?:が|は)?(?:村人|人狼|狼|怪しい|あやしい|黒)(?:だと思う)?[。!]*$/.test(q)) return;
    if (addressed && !subject && (!q || kind === 'invite' || /聞いて(?:も)?(?:いい|ええ)/.test(q))) return 'invite';
    if (addressed && /身内切|ライン切|仲間に(?:入れ|投票)|狼同士/.test(q)) return 'sacrifice';
    if (addressed && /一貫|ブレてない|ぶれてない|ずっと同じ/.test(q)) return 'consistent';
    // 仮定で候補を外す質問は、投票宣言や占い結果の申告として扱わない。
    if (addressed && followUp && /(?:白|村人|無実|違う|狼じゃない|間違い).*(?:たら|なら|仮定|場合|として)/.test(q) &&
        /次|別|代わり|ほか|他|誰|だれ/.test(q)) return 'other';
    if (addressed && (kind === 'other' || /保留に|その次|[二2]番|次点|以外|ほかには|他には|除い|抜きで/.test(q))) return 'other';
    if (addressed && subject && /の色|評価|どんな感じ|どんなかんじ/.test(q)) return 'opinion';
    if (addressed && !subject && (kind === 'reserve' || /残したい|残すなら|吊りたくな/.test(q))) return 'trust';
    if (addressed && !subject && /詰[みむん]|村の状況|あと何人|残り何人|(?:生存|生き|残っ).*(?:何人|何名)/.test(q)) return 'outlook';
    if (addressed && !subject && /どこ(?:行|い)く|どこ(?:行|い)こ|どこにする/.test(q)) return 'vote';
    if (addressed && !subject && followUp) {
        if (/(?:同意|納得|賛成|賛同|支持|共感)(?:は|に|し|でき)*(?:かね|ない|んわ|ません|づら)/.test(q)) return 'pushback';
        if (/(?:わけ|訳|決定打|きっかけ|経緯|判断材料|判断基準|着眼点)(?:が|を|も|って|は|や|だ|教|聞|知|[?]|$)|何を(?:もと|元|基)に/.test(q)) return 'why';
    }
    if (addressed && (kind === 'pushback' || /納得|違うと思|違くな|無理がある|決めつけ/.test(q))) return 'pushback';
    if (addressed && /自分で決め|自分の考え|お前の意見|君の意見/.test(q)) return 'suspect';
    const known = intentOf(q, addressed, !!subject);
    if (known) return known;
    // 名指し、Botへの返信、一人で会話中の続きは分類の成否にかかわらず受け取る。
    if (explicit || followUp && solo) return 'open';
}


class Conversation {
    private readonly lastLines = new Map<string, Read>();
    private readonly lastSpoken = new Map<string, number>();
    private readonly revisions = new Map<string, number>();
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
        const beforeSeat = seats.find(p => p.id === before);
        const afterSeat = seats.find(p => p.id === after);
        const ownReason = remaining && !stayed
            ? `${choice(before)}が決選に残らなかったから、残った中で${choice(after)}を選んだよ。`
            : beforeSeat && afterSeat ? explainSwitch(game, npc, beforeSeat, afterSeat, label, yesterdayRead(npc, game.dayCount))
            : `最初は${choice(before)}に入れたけど、決選で考え直したんだよね。`;
        return {
            text: `${who}は最初${choice(before)}に入れて、決選で${choice(after)}に変えてるよ。`,
            why: person === npc ? ownReason
                : stayed ? `${choice(before)}も決選に残ってたから、票を動かしたのが気になったんだよね。`
                : '決選では候補が絞られるし、票を変えただけで怪しいとは思わないよ。',
        };
    }

    private openTurn(intent: OpenIntent,
        npc: Player, subject: Player | undefined, previous: Read | undefined): Read {
        const { game, label } = this;
        const prior = this.reads.get(npc.id);
        const focus = subject ?? topicOf(previous) ?? prior?.target;
        if (intent === 'sacrifice') {
            if (game.settings.voteTransparency !== 'public') return {
                text: '身内切りはあり得るよ。ただ、匿名投票だから誰が誰に入れたかは分からないね。',
            };
            const last = publicVotes(game).filter(v => v.day === game.dayCount - 1).at(-1);
            const voted = focus && this.seats.find(p => p.id === last?.votes[focus.id]);
            return {
                text: focus && voted ? `${label(focus)}が${label(voted)}に入れたのは確かだね。でも身内切りなら、あの票だけで白とは言えないよ。`
                    : '身内切りもあるね。仲間に票を入れて、あとで自分を信じてもらう狙いはありそう。どの二人を見てる？',
                why: '票を入れる前から相手を疑ってたのか、決選で急に変えたのかも見たいんだ。', focus,
            };
        }
        if (intent === 'invite') return { text: 'うん、聞くよ。どうした？', expectsName: true };
        if (intent === 'consistent') return consistency(game, npc, subject, this.reads, label);
        if (intent === 'other') return otherCandidate(game, npc, previous, prior?.target, subject, label, currentDefense(game, npc)?.subject);
        if (intent === 'outlook') {
            const alive = this.seats.filter(p => p.alive).length;
            const claims = publicClaims(game, npc.id);
            const sources = new Set(claims.map(e => e.from));
            return { text: `今は${alive}人。${sources.size > 1 ? '占い結果を出した人が複数いるね。誰の結果を信じてる？' :
                sources.size ? '占いを信じるかどうかで変わるよね。どこで迷ってる？' : 'まだ占い結果が出てないから、まずみんなの候補を聞きたいな。'}` };
        }
        if (intent === 'pushback' && focus) {
            const reason = previous?.why ?? (prior?.target === focus ? prior.why : undefined);
            return { text: `${label(focus)}のこと？ どこに引っかかったか聞かせて。自分と違う見方も知りたい。`,
                focus, why: reason ?? '自分が見落としてることがあるかもしれないから。' };
        }
        if (focus) return continueTopic(game, npc, focus, label, previous, this.reads.get(focus.id)?.target);
        if (previous?.choices) return { text: '誰か気になる人がいる？ 名前を教えて。', expectsName: true };
        return clarify();
    }


    private answerFor(intent: Intent, npc: Player, subject?: Player, previous?: Read): Read {
        const { game, label } = this;
        const claims = publicClaims(game, npc.id);
        const player = (id: string) => this.seats.find(p => p.id === id);
        const prior = this.reads.get(npc.id);
        const changed = prior && publicEvidence(game, npc.id).length !== this.claimCounts.get(npc.id);
        if (intent === 'greet') return { text: pick(['よろしく。もう気になる人いる？', 'いるよ。今のところ誰を疑ってる？']), expectsName: true };
        if (intent === 'previous' || intent === 'switches') return this.yesterdayVotes(npc, intent === 'switches', subject);
        if (intent === 'defend') return { text: pick(['どの発言が引っかかった？ 理由を聞かせてほしい。', '自分は村側だよ。どこが怪しかった？']) };
        if (intent === 'why') {
            const last = previous ?? this.lastLines.get(npc.id) ?? prior;
            if (!last) return { text: 'どの話のこと？ 気になる人がいるなら名前を教えて。', expectsName: true };
            if (last.why) return { text: last.why, why: last.why, focus: topicOf(last), excluded: last.excluded };
            if (last.target) return { focus: last.target, text: `${label(last.target)}はまだ勘だよ。はっきりした根拠はない。` };
            return { text: '今出てる情報だけだと、まだ決めきれないんだよね。' };
        }
        if (intent === 'opinion' && subject) {
            if (subject.id === npc.id) return { text: '自分のこと？ どこが気になった？' };
            const credit = currentDefense(game, npc);
            if (credit?.subject === subject.id)
                return { text: `${label(subject)}はさっきの話でいったん候補から外したよ。`, why: checkDefense(game, npc, subject, credit.kind, label).why };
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

    private respondToEvidence(npc: Player, subject: Player, kind: Argument, namedTarget?: Player): Read {
        const { game, label } = this;
        const check = checkDefense(game, npc, subject, kind, label, namedTarget);
        const prior = this.reads.get(npc.id);
        if (!check.accepted || !subject.alive || subject === npc) return { text: check.fact };
        if (currentDefense(game, npc)?.subject === subject.id)
            return { text: `${label(subject)}は今もいったん候補から外してるよ。`, why: check.why };
        if (prior?.target?.id !== subject.id || kind === 'spoke' && !prior.quiet)
            return { text: check.fact + 'それも含めて考えてみるよ。' };
        if (publicClaims(game, npc.id).some(e => e.target === subject.id && e.result))
            return { text: check.fact + 'ただ、黒が出てるのはまだ気になってる。' };

        const next = discuss(game, npc, label, subject.id);
        const who = label(subject);
        const stance = discussionVoice(npc.personality ?? 'normal');
        const reason = stance === 'direct' && kind === 'ballot' ? '身内切りもあるけど、' : '';
        const conclusion = next.target ? `今は${label(next.target)}のほうが気になる。` : 'もう少し考えたいな。';
        return {
            ...next, defense: { subject: subject.id, kind }, reset: !next.target,
            comparison: `${check.fact}${reason}${who}はいったん外すよ。${conclusion}`,
            why: check.why,
        };
    }

    private compare(npc: Player, first: Player, second: Player): Read {
        const { game, label } = this;
        if (first === second || first === npc || second === npc || !first.alive || !second.alive)
            return { text: '自分以外で、今いる二人を挙げてくれる？' };
        const claims = publicClaims(game, npc.id);
        const prior = publicEvidence(game, npc.id).length === this.claimCounts.get(npc.id) ? this.reads.get(npc.id) : undefined;
        const credit = currentDefense(game, npc);
        const score = (p: Player) => {
            const results = claims.filter(e => e.target === p.id);
            const black = results.some(e => e.result), white = results.some(e => !e.result);
            if (black && white) return { value: 0, why: `${label(p)}は判定が割れてる` };
            if (black) return { value: 3, why: `${label(p)}には黒が出てる` };
            if (white) return { value: -2, why: `${label(p)}には白が出てる` };
            if (credit?.subject === p.id) return { value: -1, why: `${label(p)}はさっきの話でいったん外した` };
            if (prior?.target === p) return { value: 1, why: `${label(p)}はさっきから気になってる` };
            return { value: 0, why: '' };
        };
        const a = score(first), b = score(second);
        if (a.value === b.value) return {
            text: `${label(first)}と${label(second)}はまだ同じくらいかな。どっちのどこが気になった？`,
            why: '二人に差をつけられるほどの材料がまだないんだよね。',
        };
        const [high, low, choice, other] = a.value > b.value ? [a, b, first, second] : [b, a, second, first];
        const why = high.value === 1 && prior?.why ? prior.why : `${high.why || low.why}から。`;
        return { text: `${label(choice)}と${label(other)}なら、${label(choice)}かな。${why}`, why };
    }

    // 送信に成功した発言だけを記録。反論も発言者本人にひも付ける。
    private record(lines: Line[], publicCount: number, messageId?: string) {
        const { game } = this;
        const first = lines[0];
        if (messageId) this.replies.set(messageId, { npc: first.speaker, read: first.read });
        for (const { speaker, text, read } of lines) {
            this.lastLines.set(speaker.id, read);
            this.lastSpoken.set(speaker.id, Date.now());
            if (read.defense) {
                acceptDefense(speaker, game.dayCount, read.defense);
                this.revisions.set(speaker.id, (this.revisions.get(speaker.id) ?? 0) + 1);
            }
            if (read.reset) {
                this.reads.delete(speaker.id);
                rememberRead(speaker, game.dayCount, '');
            }
            if (read.target) {
                this.claimCounts.set(speaker.id, publicCount);
                this.reads.set(speaker.id, read);
                rememberRead(speaker, game.dayCount, read.target.id);
            }
            const entry = { id: speaker.id, name: speaker.name, content: text, day: game.dayCount };
            game.chatLog.push(entry);
            game.timeline.push({ ...entry, type: 'chat' });
        }
        if (game.chatLog.length > 100) game.chatLog.splice(0, game.chatLog.length - 100);
        if (game.timeline.length > 500) game.timeline.splice(0, game.timeline.length - 500);
    }

    private linesFor(npc: Player, read: Read, text: string, exchange: boolean): Line[] {
        const lines = [{ speaker: npc, text: this.render(text), read }];
        if (exchange && read.rebuttal && read.target?.isNpc && !this.reads.has(npc.id)) {
            const speaker = this.seats.find(p => p === read.target);
            if (speaker?.alive && !this.pending.has(speaker.id)) {
                const reply = { text: read.rebuttal, why: read.replyWhy ?? read.rebuttal };
                lines.push({ speaker, text: this.render(reply.text), read: reply });
            }
        }
        return lines;
    }

    // 自動発言も質問と同じ公開情報・記憶を使う。夜や別室には持ち越さない。
    startAmbient(round: MessageCollector) {
        const { game } = this;
        const day = game.dayCount;
        let next = Date.now() + TIMING.seerAnnounceDelay + 5000 + Math.random() * 5000;
        const interval = setInterval(() => {
            if (Date.now() < next || this.pending.size || game.dayCount !== day || round.ended ||
                active.get(game) !== round || game.state !== 'playing' || game.dividedGroups || game.winnerTeam) return;
            next = Date.now() + 8000 + Math.random() * 6000;
            const candidates = this.seats.filter(p => p.alive && p.isNpc &&
                Date.now() - (this.lastSpoken.get(p.id) ?? -Infinity) >= 15000);
            if (!candidates.length || Math.random() < TIMING.gayaSkipChance) return;
            const pool = candidates.filter(p => !this.reads.has(p.id));
            const weighted = (pool.length ? pool : candidates).flatMap(p => {
                const voice = discussionVoice(p.personality ?? 'normal');
                return voice === 'direct' ? [p, p, p] : voice === 'careful' ? [p] : [p, p];
            });
            const npc = pick(weighted);
            const count = publicEvidence(game, npc.id).length;
            const prior = this.reads.get(npc.id);
            const neutral = prior && this.claimCounts.get(npc.id) === count ||
                (day === 1 && !count && Math.random() < 0.7);
            const voice = discussionVoice(npc.personality ?? 'normal');
            const read: Read = neutral ? { text: pick(GAYA_DICTIONARY[day === 1 ? 'day1' : 'neutral'][voice]) }
                : this.answerFor('suspect', npc);
            if (game.chatLog.slice(-8).some(l => l.content === this.render(read.text))) return;
            const lines = this.linesFor(npc, read, read.text, true);
            const content = lines.map(l => `**${display(l.speaker)}**\n${quoteLine(l.text)}`).join('\n');
            for (const l of lines) this.pending.add(l.speaker.id);
            void game.channel.send({ content, allowedMentions: { parse: [] } })
                .then((message: Message) => {
                    if (!round.ended && active.get(game) === round && game.dayCount === day)
                        this.record(lines, count, message.id);
                })
                .catch((e: Error) => console.error('NPC discussion failed:', e.message))
                .finally(() => { for (const l of lines) this.pending.delete(l.speaker.id); });
        }, 1000);
        game.gayaInterval = interval;
        round.once('end', () => {
            clearInterval(interval);
            if (game.gayaInterval === interval) game.gayaInterval = null;
        });
    }

    async answer(message: Message, round: MessageCollector) {
        const { game } = this;
        if (game.state !== 'playing' || game.winnerTeam || game.dividedGroups || round.ended ||
            message.author.bot || message.channelId !== game.channel.id) return;
        const asker = this.seats.find(p => p.id === message.author.id && p.alive && !p.isNpc);
        if (!asker) return;

        const input = message.content.normalize('NFKC').toLowerCase().replace(/[\s、,:🤖]/gu, '');
        const npcs = this.seats.filter(p => p.alive && p.isNpc);
        const recent = this.recent.get(asker.id);
        const reference = message.reference?.messageId;
        const context = reference ? this.replies.get(reference) : recent && Date.now() - recent.at < 30000 ? recent : undefined;
        const named: Player[] = [];
        let unknown = false;
        const quote = input.match(/[「『“]([^」』”]+)[」』”]/u);
        const outside = quote ? input.replace(quote[0], '') : input;
        const q = outside.replace(/(?:npc|えぬぴーしー|エヌピーシー)(\d+)(?:さん|くん)?|<@!?(\d+)>/gu, (_, number, id) => {
            const seat = this.seats.find(p => id ? p.id === id : p.isNpc && p.name === '🤖NPC' + number);
            if (seat) named.push(seat);
            else unknown = true;
            return '';
        });
        if (unknown || named.length > 3) return;
        const pair = named.length >= 2 && /どっち|どちら|比べ|二択|2択/.test(q);
        const namedBallot = named.length >= 2 && /(?:に投票|に票|に入れ|にいれ)/.test(q) &&
            /昨日|きのう|入れた|入れてた|いれてた|投票した|決選/.test(q) && !/誰|だれ|変え|替え|つもり/.test(q);
        const topic = topicOf(context?.read);
        const ballotPoint = namedBallot && (named.length === 3 || topic === named[0]);
        const atStart = /^(?:ねえ|ねぇ|なあ|あのさ|おーい|ちょっと)?(?:npc|えぬぴーしー|エヌピーシー)\d+/u.test(input);
        const solo = this.seats.filter(p => p.alive && !p.isNpc).length === 1;
        const nameAnswer = !!(context?.read.expectsName && (reference || solo) && named.length === 1 &&
            named[0] !== context.npc && /^(?:えっと|じゃあ|多分)?(?:かな|かも|だよ|のこと|やな|[?!。])*$/.test(q));
        // 「NPC2じゃなくてNPC3」では、後ろの人が新しい話題。
        const correction = named.length >= 2 && (named.length === 3 || !!context) && /(?:じゃなく|ではなく|やなく|じゃない方|じゃないほう)/.test(q)
            && !/投票|吊|入れ|いれ/.test(q);
        const kind = ballotPoint ? 'ballot' : (context || named.length > 1) ? argumentIn(q) : undefined;
        // 直前に話題になった相手への反証では、文中の名前は呼びかけ先とは限らない。
        const contextual = nameAnswer || correction && named.length === 2 && context && named[0] !== context.npc ||
            (pair || ballotPoint) && named.length === 2 || context &&
            named.length === 1 && named[0] !== context.npc &&
            (kind && (reference || topic === named[0] || /^(でも|いや|けど|だって)/.test(q)) ||
                reference && (!atStart || /どう思う|どう見|について|のこと/.test(q)) ||
                /^(?:は|なら|って|のほうは)[?]+$/.test(q) || !atStart && /^(でも|いや|じゃあ|けど|なら|だって|俺は|僕は|私は)/.test(q));
        const direct = contextual ? undefined : named[0];
        if (direct && (!direct.alive || !direct.isNpc)) return;
        const subjects = correction ? named.slice(-1) : direct ? named.slice(1) : named;
        const self = /(?:俺|僕|私|自分|おれ|ぼく|わたし)(?:のこと|は|を|って)/.test(q);
        const subject = subjects[0] ?? (self && !/自分で決め|俺に乗っか/.test(q) ? asker : undefined);
        if (direct && named.length === 1 && !/[?]|誰|だれ|なんで|なぜ|どう/.test(q) &&
            /^(?:(?:俺|僕|私|自分|おれ|ぼく|わたし)(?:は|も)?)?(?:今日(?:は)?)?(?:に(?:投票|入れ|いれ)|(?:が|は|を)?(?:怪しい|あやしい|疑ってる|黒だ|狼だ|人狼だ)(?:と思う|と思ってる|よ|な|わ)?[。!]?$)/.test(q)) return;
        const explicit = !!((direct && atStart) || (reference && context));
        const followUp = !!context && (!direct || direct === context.npc);
        const evidenceSubject = subject ?? (context && (!direct || direct === context.npc)
            ? this.seats.find(p => p === topic) : undefined);
        const confirmVote = namedBallot && !ballotPoint && !kind && direct;
        const both = followUp && !subject && !quote && context?.read.choices &&
            /^(?:どっちも|両方|両方とも|ふたつとも|二つとも|どちらも)(?:で|お願い|聞きたい|教えて)?[!。?]*$/.test(q) &&
            context.read.choices.includes('trust') && context.read.choices.includes('suspect');
        const choice = both ? 'suspect' : followUp && !subject && !quote ? selectTopic(q, context?.read.choices) : undefined;
        const compound = (explicit || followUp) && !subject && !choice && !quote ? compoundQuestion(q) : undefined;
        const initial = quote && (explicit || solo && followUp) ? 'remark'
            : choice ? choice
            : compound ? compound
            : nameAnswer || correction ? 'opinion'
            : pair && subjects.length === 2 ? 'compare'
            : confirmVote ? 'previous'
            : kind && evidenceSubject && (direct || context) ? 'argument'
            : turnIntent(q, !!direct || !!context, subject, followUp, explicit, solo);
        if (!initial) return;
        const eligible = pair && !correction ? npcs.filter(p => !subjects.includes(p)) : npcs;
        const npc = direct ?? (context && eligible.includes(context.npc) ? context.npc : undefined)
            ?? (solo && initial !== 'why' && eligible.length ? pick(eligible) : undefined);
        if (!npc?.alive || this.pending.has(asker.id) || this.pending.has(npc.id)) return;

        const asksSelf = initial === 'switches' && /変え|替え|かえた|ずらし/.test(q) &&
            !/誰|だれ|人|ひと|いる|いた|やつ|奴|ほか/.test(q);
        const about = initial === 'argument' ? evidenceSubject : confirmVote ? npc : subject ?? (asksSelf ? npc : undefined);
        const publicCount = publicEvidence(game, npc.id).length;
        // 明確な質問や指名を小型モデルの推測で上書きしない。
        const ambiguous = !choice && !compound && (initial === 'open' ||
            (initial === 'suspect' && !subject && !/^(?:誰|だれ)(?:が|を)?(?:疑|怪し|あやし|黒|狼|気になる)/.test(q)) ||
            (initial === 'greet' && !explicit && followUp));
        const addressed = explicit || followUp && solo;
        const classify = process.env.JINRO_LOCAL_NLU === '1' && addressed && ambiguous;
        const byText = classify || ['open', 'pushback', 'other', 'remark'].includes(initial);
        const key = [asker.id, npc.id, initial, about?.id, subjects[1]?.id, kind, publicCount,
            initial === 'argument' ? 0 : this.revisions.get(npc.id), byText ? input : undefined,
            initial === 'why' || correction ? topic?.id : undefined, choice, compound, correction].join('/');
        const now = Date.now();
        for (const [id, at] of this.requests) if (now - at >= 10000) this.requests.delete(id);
        if (now - (this.requests.get(key) ?? -Infinity) < 5000) return;
        if (this.requests.size >= 12 || [...this.requests.keys()].filter(id => id.startsWith(asker.id + '/')).length >= 6) return;
        this.requests.set(key, now);
        this.pending.add(asker.id);
        this.pending.add(npc.id);
        let lines: Line[] = [];
        try {
            const previous = context?.npc.id === npc.id ? context.read : undefined;
            const address = /^(?:ねえ|ねぇ|なあ|あのさ|おーい|ちょっと)?[、,:\s]*(?:🤖?npc|えぬぴーしー|エヌピーシー)\d+(?:さん|くん)?[、,:\s]*/u;
            const question = direct && atStart ? message.content.normalize('NFKC').trim().toLowerCase().replace(address, '') : message.content;
            const meaning = classify ? await understandTurn(question, this.seats.map(p => p.name), !!previous) : undefined;
            const inferred = meaning && 'intent' in meaning ? meaning.intent
                : !meaning && ambiguous && addressed && !subject ? matchLocally(q) : undefined;
            if (inferred === 'ignore' && !subject) return;
            // 名前も返信もない雑談には、直前に会話していても割り込まない。
            if (followUp && !explicit && !direct && !subject && !choice &&
                (initial === 'greet' || (initial === 'open' && !inferred &&
                    !/^(?:でも|いや|けど|だって|なら|じゃあ|それ|そいつ|その|そこ|あいつ|あの|さっき|ほか|他)/.test(q)))) return;
            if (round.ended || active.get(game) !== round || game.dividedGroups || game.winnerTeam || !npc.alive || !asker.alive) return;
            const opinionSubject = subject ?? this.seats.find(p => p === topicOf(previous));
            const intent = inferred === 'ignore' || (inferred === 'opinion' && !opinionSubject) ||
                (subject && inferred !== 'opinion') ? initial : inferred ?? initial;
            const options = meaning && 'alternatives' in meaning && !subject && !topicOf(previous) && !previous?.choices
                ? meaning.alternatives : undefined;
            const read: Read = options ? clarify(options)
                : intent === 'remark' ? findRemark(game, quote![1], asker, npc, subject, this.label)
                : intent === 'argument' ? this.respondToEvidence(npc, evidenceSubject!, kind!, subjects[1])
                : intent === 'compare' ? this.compare(npc, subjects[0], subjects[1])
                : intent === 'open' || intent === 'other' || intent === 'consistent' || intent === 'pushback' ||
                    intent === 'invite' || intent === 'sacrifice' || intent === 'outlook' ? this.openTurn(intent, npc, subject, previous)
                : this.answerFor(intent, npc, intent === 'opinion' ? opinionSubject : about, previous);
            if (intent === 'opinion') read.focus = opinionSubject;
            if (intent === 'argument' && !read.target) read.focus = evidenceSubject;
            if (intent === 'switches' && read.why && /なんで|なぜ|どうして|理由/.test(q))
                read.text = read.why;
            const voice = discussionVoice(npc.personality ?? 'normal');
            const plan = intent === 'vote' && read.target;
            const description = intent === 'change' || intent === 'argument' ? read.comparison ?? read.text : read.text;
            const answer = plan ? `今のところ${this.label(plan)}に入れるつもり。` : description;
            const extra = both ? this.answerFor('trust', npc).text
                : compound && read.why && !answer.includes(read.why) ? read.why : '';
            const text = extra ? answer + ' ' + extra : answer;
            // 重複防止用のキーとは独立に、参照した公開情報と反証は原文のまま残す。
            const keepFacts = both || compound || read.choices || !['invite', 'greet', 'vote', 'suspect', 'why', 'defend', 'opinion', 'trust'].includes(intent)
                || /決選|票を変え|匿名|昨日|候補から外/.test(text);
            const draft = keepFacts ? text :
                await polish('npc', text, voice === 'polite' ? '丁寧な口調。' : '友達と話す口調。', now + 4000 - Date.now());
            if (round.ended || active.get(game) !== round || game.dividedGroups || game.winnerTeam || !npc.alive || !asker.alive) return;
            lines = this.linesFor(npc, read, draft, intent === 'suspect' && !compound && !both);
            for (const line of lines) this.pending.add(line.speaker.id);
            const reply = await message.reply({
                content: lines.map(l => `**${display(l.speaker)}**　${quoteLine(l.text)}`).join('\n'),
                allowedMentions: { parse: [], repliedUser: false },
            });
            if (round.ended || active.get(game) !== round) return;
            this.recent.set(asker.id, { npc, at: Date.now(), read });
            this.record(lines, publicCount, reply?.id);
        } catch (error) {
            this.requests.delete(key);
            throw error;
        } finally {
            for (const line of lines) this.pending.delete(line.speaker.id);
            this.pending.delete(asker.id);
            this.pending.delete(npc.id);
        }
    }
}
