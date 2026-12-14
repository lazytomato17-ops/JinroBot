import { escapeMarkdown, type MessageCollector, type Message, type TextChannel } from 'discord.js';
import { classifyQuestion, type Intent } from './intentModel';
import { games } from './state';
import { discussionVoice, fill, MSG } from './gameConfig';
import { polish, quoteLine } from './commentary';
import { rememberRead } from './npcLogic';
import type { GameState, Player } from './types';

type Seat = Pick<Player, 'id' | 'name' | 'personality' | 'isNpc' | 'alive'>;
type Line = { speaker: Seat; text: string };
type Read = { target?: Seat; text: string; rebuttal?: string; why?: string };
const display = (seat: Seat) => escapeMarkdown(seat.name);
const pick = <T>(items: T[]) => items[Math.floor(Math.random() * items.length)];

// 質問への回答では実際の役職や夜の行動を参照しない。発表された占いもあくまで主張として扱う。
export function discuss(game: GameState, speaker: Seat, name = display): Read {
    const others: Seat[] = game.players.filter(p => p.alive && p.id !== speaker.id);
    const claims = game.evidence.filter(e => e.visible && e.type === 'divine' && e.day === game.dayCount);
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
    const myBlack = candidates.find(p => own.some(e => e.result && e.target === p.id));
    if (myBlack) return {
        target: myBlack, why: '自分で占って黒が出たから。ほかの人の推測より、その結果を優先してる。', text: `${name(myBlack)}。占ったら黒だったよ。`,
        rebuttal: 'え、こっちに黒？ その結果は違うよ。ほかに占い師いない？',
    };
    const accuser = candidates.find(p => claims.some(e => e.from === p.id && e.target === speaker.id && e.result));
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

    if (game.settings.voteTransparency === 'public') {
        const last = game.voteLog.filter(v => v.day === game.dayCount - 1).at(-1);
        const voter = candidates.find(p => last?.votes[p.id] === speaker.id);
        if (voter) return {
            target: voter, why: '昨日の票だよ。自分のどこが怪しかったのか、理由を聞いておきたい。', text: `${suspect(voter)}昨日、自分に入れた理由を聞きたい。`,
            rebuttal: '昨日の時点で一番気になったから。逆に、誰に入れてほしかった？',
        };
    }

    const gray = candidates.filter(p => !claims.some(e => e.target === p.id || e.from === p.id));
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
        target, why: '今日の占いで白が出た人と占い師を外すと、候補が一人になったんだよね。', text: `${suspect(target)}占いを信じるなら、ほかに候補が残ってないんだよね。`,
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
    if (/昨日|きのう|前日|前の日|前の投票|前回/.test(q) && /投票|票|入れ|いれ|吊|いった/.test(q)) return 'previous';
    if (hasSubject && /どう|怪し|あやし|思う|おもう|印象|見て|黒|白|狼|信用/.test(q)) return 'opinion';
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

    private answerFor(intent: Intent, npc: Player, subject?: Player, previous?: Read): Read {
        const { game, label } = this;
        const claims = game.evidence.filter(e => e.type === 'divine' && e.visible && e.day === game.dayCount);
        const player = (id: string) => this.seats.find(p => p.id === id);
        const prior = this.reads.get(npc.id);
        const changed = prior && claims.length !== this.claimCounts.get(npc.id);
        if (intent === 'greet') return { text: pick(['よろしく。もう気になる人いる？', 'いるよ。今のところ誰を疑ってる？']) };
        if (intent === 'previous') {
            if (game.dayCount === 1) return { text: '今日が最初の投票だよ。' };
            if (game.settings.voteTransparency !== 'public') return { text: '今回は匿名投票だから、昨日の投票先は伏せておくね。' };
            const vote = game.voteLog.filter(v => v.day === game.dayCount - 1).at(-1)?.votes[npc.id];
            const target = vote && player(vote);
            if (target) return { text: `昨日の最後の投票は${label(target)}に入れたよ。` };
            return { text: vote === 'skip' ? '昨日は処刑なしに入れたよ。' : '昨日の票は記録に残ってないみたい。' };
        }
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
            const onTarget = claims.filter(c => c.target === subject.id);
            const who = label(subject);
            if (onTarget.some(c => c.result) && onTarget.some(c => !c.result)) {
                return { text: `${who}は白と黒が割れてる。どっちの占いを信じるかで変わるね。` };
            }
            if (onTarget.length) {
                const source = player(onTarget[0].from);
                const by = source && source.id !== npc.id ? label(source) : '自分';
                const color = onTarget[0].result ? '黒' : '白';
                return { text: `${who}には${by}が${color}を出してる。${onTarget[0].result ? '今は疑ってるよ。' : 'いったん候補から外してるよ。'}`,
                    why: `${by}の占いで${color}が出てるからだよ。` };
            }
            if (prior?.target?.id === subject.id) return { text: `${who}はさっきから気になってる。`, why: prior.why ?? 'まだ勘だよ。' };
            const spoke = game.chatLog.some(l => l.id === subject.id && l.day === game.dayCount);
            return { text: spoke ? `${who}はまだ判断できないな。今日どこに投票するか見たい。` : `${who}の意見をまだ聞けてないから、先に話を聞きたいな。` };
        }
        if (intent === 'seer' || intent === 'trust') {
            const claim = intent === 'seer'
                ? claims.find(c => c.from === npc.id) ?? claims[0]
                : claims.find(c => !c.result && c.target !== npc.id && !claims.some(d => d.target === c.target && d.result));
            const target = claim && player(claim.target);
            const source = claim && player(claim.from);
            if (!claim || !source || !target) return { text: intent === 'seer' ? '今日の占い結果はまだ出てないよ。' : '今のところ、安心して任せられる人は決めてないよ。' };
            const by = source.id === npc.id ? '自分' : label(source);
            const result = `${by}が${label(target)}に${claim.result ? '黒' : '白'}を出してるよ。`;
            return { text: intent === 'seer' ? result : `${label(target)}かな。${result}`, why: result };
        }
        const read = prior && !changed ? prior : discuss(game, npc, label);
        if (intent === 'vote' && read.target) return {
            target: read.target, text: `今のところ${label(read.target)}に入れるつもり。`, why: read.why,
        };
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
        const subject = named[1] ? find(named[1][1]) :
            /(?:俺|僕|私|自分|おれ|ぼく|わたし)(?:のこと|は|を|って)/.test(q) ? asker : undefined;
        if (named[1] && !subject) return;
        const intent = intentOf(q, !!direct || !!context, !!subject);
        if (!intent) return;
        const solo = this.seats.filter(p => p.alive && !p.isNpc).length === 1;
        const npc = direct ?? context?.npc ?? (solo && intent !== 'why' && npcs.length ? pick(npcs) : undefined);
        if (!npc?.alive || this.pending.has(asker.id) || this.pending.has(npc.id)) return;

        const key = [asker.id, npc.id, intent, subject?.id].join('/');
        const now = Date.now();
        if (now - (this.requests.get(key) ?? 0) < 5000) return;
        const available = [...this.requests.values()].filter(at => now - at < 10000);
        if (available.length >= 6) return;
        this.requests.set(key, now);
        this.pending.add(asker.id);
        this.pending.add(npc.id);
        try {
            const publicCount = game.evidence.filter(e => e.type === 'divine' && e.visible && e.day === game.dayCount).length;
            const read = this.answerFor(intent, npc, subject, context?.npc.id === npc.id ? context.read : undefined);
            const voice = discussionVoice(npc.personality ?? 'normal');
            const draft = await polish('npc', read.text, voice === 'polite' ? '丁寧な口調。' : '友達と話す口調。');
            if (round.ended || active.get(game) !== round || game.dividedGroups || !npc.alive || !asker.alive) return;
            const lines: Line[] = [{ speaker: npc, text: this.render(draft) }];
            if (read.target?.isNpc && read.rebuttal && !this.reads.has(npc.id)) lines.push({ speaker: read.target, text: read.rebuttal });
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
