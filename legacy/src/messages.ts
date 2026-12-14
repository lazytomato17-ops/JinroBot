// src/messages.ts
import { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder } from 'discord.js';
import { MAX_PLAYERS, minimumPlayers, requiredRoles, ROLE_CATALOG, ROLE_SELECT_OPTIONS, getRoleDescription, getShortRoleName } from './roles';
import * as DB from './db';
import { observeDayPost } from './npcDiscussion';
import { GameState, Player, Settings } from './types';
import { COLORS, UI, MSG, fill, discussionVoice, GAYA_DICTIONARY } from './gameConfig';

// 占いのDMと公開発言は、進行処理が参照する共通のメッセージ定義に登録する。
MSG.night.results.seerResult = '🔮 「**{target}**を占いました。結果は**{result}**です」';
MSG.night.results.fakeResult = '🎭 「**{target}**に**{result}**を出します」';
MSG.night.forced.seer = '⏳ 時間切れのため、ランダムに占いました。\n「**{target}**の結果は**{result}**です」';
MSG.roleActions.seerCo = '🔮 **{seer}（占い師CO）**\n「昨夜は**{target}**を占いました。結果は**{result}**です」';
MSG.roleActions.seerCoWithHistory = '🔮 **{seer}（占い師CO）**\n「{pastResults}昨夜は**{today}**を占いました。結果は**{result}**です」';

function buildProgressBar(humanCount: number, npcCount: number): string {
    const max = MAX_PLAYERS;
    const filled  = '■';
    const npc     = '▨';
    const empty   = '□';
    const total   = humanCount + npcCount;

    let bar = '';
    for (let i = 0; i < max; i++) {
        if (i < humanCount)             bar += filled;
        else if (i < humanCount + npcCount) bar += npc;
        else                            bar += empty;
    }
    return `**待機中: ${total} / ${max} 名**\n\`${bar}\``;
}

export function getPlayGuide(settings?: Settings) {
    const overview = '「占い師です」が2人。どっちを信じる？\n村人側は投票で人狼を全員追い出せば勝ち。人狼側は正体を隠して、人間を人狼と同じ人数まで減らせば勝ちです。特殊な役職には別の勝利条件もあります。';
    const embed = new EmbedBuilder()
        .setColor(COLORS.LOBBY)
        .setTitle('人狼の遊び方')
        .setDescription(overview)
        .addFields(
            { name: '参加する', value: '「参加する / 退出」を押して参加しよう！ もう一度押すと退出できます。役職は開始時にDMで届きます。' },
            { name: '自分で募集する', value: 'サーバーで `/jinro` を使うと、自分も参加した状態で募集できます。1人で試すなら「NPCで補充」→「ゲーム開始」。日時を決めて集まるなら `/recruit` が使えます。' },
            { name: '試合の流れ', value: '🌙 **夜**　DMで役職を確認し、指示があれば相手を選びます。\n☀️ **昼**　「NPC1、誰が怪しい？」と聞いてみよう。答えが気になったら「なんで？」と聞き返せます。\n🗳️ **投票**　発言を信じる？ それとも投票先に違和感があった？ 人狼だと思う人に一票を。' },
        );
    if (settings) {
        const roles = [...new Set(requiredRoles(settings, MAX_PLAYERS))];
        embed.setDescription(`${overview}\n\n**この募集の役職**\n` +
            roles.map(role => `**${role}**　${getRoleDescription(role)}`).join('\n') +
            '\n残りの枠は村人です。');
    }
    return { embeds: [embed], ephemeral: true };
}

export function getLobbyStatus(game: GameState) {
    const humans = game.players.filter(p => !p.isNpc).length;
    const total = humans + game.npcCount;
    const minimum = minimumPlayers(game.settings, total);
    const missing = minimum === null ? 0 : Math.max(0, minimum - total);
    let reason = '';
    if (total > MAX_PLAYERS) reason = `上限は${MAX_PLAYERS}人です。NPCを減らしてください。`;
    else if (minimum === null) reason = `${MAX_PLAYERS}人でも役職が入りきりません。「詳細設定」で役職を減らしてください。`;
    else if (!humans) reason = '「参加する / 退出」から1人以上参加してください。';
    else if (missing) reason = `あと${missing}人で開始できます。参加を待つか、ホストが「NPCで補充」を押してください。`;
    return { total, missing, minimum, reason };
}

// ============================================================
// 設定のサマリーテキスト
// ============================================================
function buildSettingsSummary(settings: any): string {
    const matchText  = settings.matchType === 'ranked' ? '🏆 ランク' : '🔰 練習';
    const wolfText   = settings.wolfMode === 'auto' ? '自動' : `${settings.wolfMode}名`;
    const roles = settings.roles.map((r: string) => getShortRoleName(r)).join(' ・ ') || 'なし';

    const ruleChips: string[] = [];
    if (settings.voteTransparency === 'public') ruleChips.push('記名投票');
    if (settings.tieVoteHandling  === 'peace')  ruleChips.push('同票平和');
    if (settings.tieVoteHandling  === 'revote') ruleChips.push('決選投票');
    if (settings.continuousGuard)                ruleChips.push('連続護衛可');
    if (settings.firstNightPeace)                ruleChips.push('初日平和');
    if (!settings.autoFinishVoting)              ruleChips.push('時間固定');
    if (settings.gayaMode)                       ruleChips.push('ガヤあり');
    if (settings.loquaciousMode)                 ruleChips.push('饒舌モード');
    
    return [
        `**設定**：${matchText} (${settings.discussionTime}秒 / 狼: ${wolfText})`,
        `**役職**：${roles}`,
        `**追加**：${ruleChips.length > 0 ? ruleChips.join('、') : 'なし'}`
    ].join('\n');
}

// ============================================================
// 🏠 ロビー
// ============================================================
export async function getLobbyPayload(game: GameState, userId: string, member?: any) {
    const userPresets = await DB.getPresets(userId).catch(() => []);
    const humanPlayers = game.players.filter((p: Player) => !p.isNpc);
    const npcCount     = game.npcCount;
    const { total, missing, minimum, reason } = getLobbyStatus(game);

    let playerDisplay: string;
    if (humanPlayers.length === 0 && npcCount === 0) {
        playerDisplay = '*プレイヤーの参加を待っています...*';
    } else {
        const humanLines = humanPlayers.map((p: Player) => {
            const isHost = p.id === game.hostId;
            const rankIcon = isHost ? '👑' : '👤';
            return `${rankIcon} **${p.name}**`;
        });

        const all = [...humanLines];
        if (npcCount > 0) all.push(`🤖 *NPC (${npcCount}名)*`);

        playerDisplay = all.join('\n');
    }

    const progressBar = buildProgressBar(humanPlayers.length, npcCount);

    const warnings: string[] = [];
    if (minimum !== null && !humanPlayers.length) warnings.push(reason);
    if (game.scheduledSize) warnings.push('参加者が増えると、予定人数に合わせてNPCが減ります。');
    if (game.settings.matchType === 'ranked') {
        const bannedForRanked = ['teruteru', 'cupid', 'cat', 'thief', 'sorcerer', 'baker', 'psycho', 'ninja', 'fox'];
        if (humanPlayers.length < 2)
            warnings.push('⚠️ 人間が2人未満のため、開始時に自動で「練習試合」になります');
        if (game.settings.roles.some((r: string) => bannedForRanked.includes(r)))
            warnings.push('⚠️ ランクマッチ不可の役職が含まれています');
    }

    const hostPlayer = game.players.find(p => p.id === game.hostId);
    const hostName = hostPlayer ? hostPlayer.name : '不明';

    const startInfo = minimum === null ? reason : `最低 ${missing ? minimum : minimumPlayers(game.settings)} 名で開始可能`;
    const embed = new EmbedBuilder()
        .setTitle('🐺 人狼ゲーム')
        .setColor(COLORS.LOBBY)
        .setDescription(`${progressBar}\n\n${playerDisplay}`)
        .addFields({
            name: '⚙️ ルール',
            value: buildSettingsSummary(game.settings) + (warnings.length ? `\n\n${warnings.join('\n')}` : ''),
            inline: false,
        })
        .setFooter({ text: `ホスト: ${hostName} ｜ ${startInfo}` });

    const row1 = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId('join_leave').setLabel('参加する / 退出').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('npc_add').setLabel('🤖 NPC追加').setStyle(ButtonStyle.Secondary).setDisabled(total >= MAX_PLAYERS),
        new ButtonBuilder().setCustomId('npc_remove').setLabel('🤖 NPC削除').setStyle(ButtonStyle.Secondary).setDisabled(npcCount === 0),
        new ButtonBuilder().setCustomId('open_settings').setLabel('⚙️ 詳細設定').setStyle(ButtonStyle.Secondary),
    );

    const canStart = !reason;
    const row2 = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId('game_start').setLabel('▶️ ゲーム開始').setStyle(ButtonStyle.Success).setDisabled(!canStart),
        new ButtonBuilder().setCustomId('lobby_cancel').setLabel('✖ 解散').setStyle(ButtonStyle.Danger),
    );

    if (missing && humanPlayers.length) {
        row2.addComponents(new ButtonBuilder().setCustomId('npc_fill')
            .setLabel(`NPCで補充（+${missing}）`).setStyle(ButtonStyle.Secondary));
    }

    const presetOptions: any[] = [
        { label: '📋 スタンダード',          value: 'preset_standard',  description: '占い師のみ / 自動人狼 / 練習' },
        { label: '🎲 完全ランダム',          value: 'preset_random',    description: 'ランダムな役職が5〜7種類選ばれます' },
    ];

    userPresets.slice(0, 5).forEach((p: any) => {
        presetOptions.push({
            label: `💾 保存済み: ${p.name}`,
            value: `load_preset_${p.name}`,
            description: `役職: ${p.settings.roles?.slice(0, 3).map((r: string) => getShortRoleName(r)).join(' / ') || 'なし'}`,
        });
    });

    const row3 = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
            .setCustomId('lobby_preset')
            .setPlaceholder('📦 プリセットの読み込み (ホスト専用)')
            .addOptions(presetOptions)
    );

    return { embeds: [embed], components: [row1, row2, row3] };
}

// ============================================================
// ⚙️ 設定コンポーネント
// ============================================================
export function getSettingsComponents(settings: any, currentTab: string = 'basic', isPremium: boolean = false) {
    const tabRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
            .setCustomId('tab_basic')
            .setLabel('基本設定')
            .setStyle(currentTab === 'basic' ? ButtonStyle.Success : ButtonStyle.Secondary),
        new ButtonBuilder()
            .setCustomId('tab_rule')
            .setLabel('ルール設定')
            .setStyle(currentTab === 'rule' ? ButtonStyle.Success : ButtonStyle.Secondary),
        new ButtonBuilder()
            .setCustomId('tab_advanced')
            .setLabel('詳細設定')
            .setStyle(currentTab === 'advanced' ? ButtonStyle.Success : ButtonStyle.Secondary),
        new ButtonBuilder()
            .setCustomId('setting_back')
            .setLabel('✅ ロビーに戻る')
            .setStyle(ButtonStyle.Primary),
    );
    const rows: any[] = [tabRow];

    if (currentTab === 'basic') {
        const matchOptions = [
            { label: '🔰 練習試合 (レート変動なし)', value: 'casual', default: settings.matchType === 'casual', description: '気軽に楽しめる。人数・役職制限なし' },
            { label: '🏆 ランクマッチ (レート変動あり)', value: 'ranked', default: settings.matchType === 'ranked', description: '人間2名以上必須。一部役職使用不可' },
        ];
        const wolfOptions = [
            { label: '🐺 自動 (人数に合わせて調整)', value: 'auto', default: settings.wolfMode === 'auto', description: '4名=1匹 / 6名=2匹 / 11名=3匹' },
            { label: '🐺 1名', value: '1', default: settings.wolfMode === 1 },
            { label: '🐺🐺 2名', value: '2', default: settings.wolfMode === 2 },
            { label: '🐺🐺🐺 3名', value: '3', default: settings.wolfMode === 3 },
        ];
        const timeOptions = [
            { label: '⚡ 30秒 (スピード戦)', value: '30', default: settings.discussionTime === 30 },
            { label: '⏱️ 45秒', value: '45', default: settings.discussionTime === 45 },
            { label: '⏱️ 60秒 (標準)', value: '60', default: settings.discussionTime === 60 },
            { label: '🕐 90秒', value: '90', default: settings.discussionTime === 90 },
            { label: '🕑 120秒 (熟考型)', value: '120', default: settings.discussionTime === 120 },
            { label: '🕒 180秒 (じっくり)', value: '180', default: settings.discussionTime === 180 },
        ];
        const roleOptions = ROLE_SELECT_OPTIONS.map((opt: any) => ({ ...opt, default: settings.roles.includes(opt.value) }));

        rows.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
            new StringSelectMenuBuilder().setCustomId('setting_match_type')
                .setPlaceholder('🎮 マッチ種別の選択')
                .addOptions(matchOptions)
        ));
        rows.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
            new StringSelectMenuBuilder().setCustomId('setting_roles')
                .setPlaceholder('🃏 役職の編成')
                .setMinValues(1).setMaxValues(roleOptions.length).addOptions(roleOptions)
        ));
        rows.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
            new StringSelectMenuBuilder().setCustomId('setting_wolves')
                .setPlaceholder('🐺 人狼数の設定')
                .addOptions(wolfOptions)
        ));
        rows.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
            new StringSelectMenuBuilder().setCustomId('setting_time')
                .setPlaceholder('⏱️ 議論時間の設定')
                .addOptions(timeOptions)
        ));

    } else if (currentTab === 'rule') {
        const voteOptions = [
            { label: '📢 記名投票 (投票先を公開)', value: 'public', default: settings.voteTransparency === 'public', description: '誰が誰に投票したか全員わかる' },
            { label: '🔒 無記名投票 (投票先を隠す)', value: 'anonymous', default: settings.voteTransparency === 'anonymous', description: '集計結果の票数のみ公開される' },
        ];
        const tieOptions = [
            { label: '🕊️ 平和村 (同票時は処刑なし)', value: 'peace', default: settings.tieVoteHandling === 'peace', description: '同票の場合は誰も処刑されない' },
            { label: '🔁 決選投票 (同票者だけで再投票)', value: 'revote', default: settings.tieVoteHandling === 'revote', description: '再同票ならランダム処刑' },
            { label: '🎲 ランダム (同票時はランダム処刑)', value: 'random', default: settings.tieVoteHandling === 'random', description: 'サイコロで同票者の中から1人を処刑' },
        ];
        const guardOptions = [
            { label: '🛡️ 連続護衛あり', value: 'true', default: settings.continuousGuard === true, description: '前日護衛した人を翌日も護衛できる' },
            { label: '🛡️ 連続護衛なし', value: 'false', default: settings.continuousGuard === false, description: '前日護衛した人は翌日護衛できない' },
        ];

        rows.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
            new StringSelectMenuBuilder().setCustomId('setting_vote_transparency')
                .setPlaceholder('📋 投票公開の設定')
                .addOptions(voteOptions)
        ));
        rows.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
            new StringSelectMenuBuilder().setCustomId('setting_tie_vote')
                .setPlaceholder('⚖️ 同票処理の設定')
                .addOptions(tieOptions)
        ));
        rows.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
            new StringSelectMenuBuilder().setCustomId('setting_continuous_guard')
                .setPlaceholder('🛡️ 連続護衛の設定')
                .addOptions(guardOptions)
        ));

    } else if (currentTab === 'advanced') {
        const nightOptions = [
            { label: '🌕 初日襲撃あり (通常ルール)', value: 'false', default: settings.firstNightPeace === false, description: '1日目の夜から人狼が襲撃できる' },
            { label: '🌙 初日襲撃なし (競技ルール推奨)', value: 'true', default: settings.firstNightPeace === true, description: '1日目の夜は全員安全。2日目から襲撃' },
        ];
        const advancedOptions = [
            { label: '⚡ 全員投票完了で即終了', value: 'autofinish', default: settings.autoFinishVoting, description: '全プレイヤーが投票したら時間を待たず即集計' },
            //{ label: '💬 NPCのガヤ発言を有効化', value: 'gaya', default: settings.gayaMode, description: 'NPCが議論中に自然な相槌や発言をする' },
            { label: '🎯 饒舌モード (人狼にお題付与)', value: 'loquacious', default: settings.loquaciousMode, description: '人狼は議論中に指定キーワードを発言する必要がある' },
        ];

        rows.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
            new StringSelectMenuBuilder().setCustomId('setting_first_night')
                .setPlaceholder('🌙 初日襲撃の設定')
                .addOptions(nightOptions)
        ));
        rows.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
            new StringSelectMenuBuilder().setCustomId('setting_advanced')
                .setPlaceholder('📦 その他の詳細ルール (複数選択可)')
                .setMinValues(0).setMaxValues(advancedOptions.length)
                .addOptions(advancedOptions)
        ));
    }

    return rows;
}

// ============================================================
// 🎴 役職カード（極限までシンプルに。勝利条件とフッターを削除）
// ============================================================
export function createRoleCard(player: Player, alliesNames: string[], partnerName: string | null) {
    const roleData = ROLE_CATALOG[player.role || ''] || { icon: '❓', team: 'villager' };

    let cardColor = COLORS.VILLAGER;
    let teamName  = '🔵 村人陣営';
    if (roleData.team === 'wolf')  { cardColor = COLORS.WOLF;  teamName = '🔴 人狼陣営'; }
    if (roleData.team === 'third') { cardColor = COLORS.THIRD; teamName = '🟣 第三陣営'; }

    const descBlocks: string[] = [];
    
    // 役職の説明だけを配置
    descBlocks.push(getRoleDescription(player.role || ''));

    if (['人狼', '饒舌な人狼', '忍者'].includes(player.role || '')) {
        const allyStr = alliesNames.length ? alliesNames.join(' / ') : 'なし';
        descBlocks.push(`**【 仲間の人狼 】**\n${allyStr}`);
    } else if (player.role === '狂信者') {
        const allyStr = alliesNames.length ? alliesNames.join(' / ') : '不明';
        descBlocks.push(`**【 知っている人狼 】**\n${allyStr}`);
    }

    if (partnerName) {
        descBlocks.push(`**恋人**\n相手は **${partnerName}** です。どちらかが脱落すると、もう一人も脱落します。`);
    }

    return new EmbedBuilder()
        .setAuthor({ name: teamName })
        .setTitle(`${roleData.icon} ${player.role}`)
        .setDescription(descBlocks.join('\n\n'))
        .setColor(cardColor);
        // フッターと勝利条件フィールドを完全撤去！
}

// ============================================================
// ゲーム中ガヤ発言ヘルパー
// ============================================================
export function getDynamicGayaPhrase(situation: string, personality = 'normal', targetName: string | null = null) {
    const fallback = targetName ? 'attacking' : 'neutral';
    const key = !targetName && !['day1', 'neutral', 'defensive'].includes(situation) ? fallback : situation;
    const group = GAYA_DICTIONARY[key] ?? GAYA_DICTIONARY[fallback];
    const lines = group[discussionVoice(personality)];
    const template = lines[Math.floor(Math.random() * lines.length)];
    return template.replaceAll('TARGET', () => targetName ?? '');
}

// ============================================================
// ボタン・セレクトメニュー生成ヘルパー群
// ============================================================
export function createButtonRows(players: any[], actionType: string, style = ButtonStyle.Secondary) {
    const rows: ActionRowBuilder<ButtonBuilder>[] = [];
    let currentRow = new ActionRowBuilder<ButtonBuilder>();
    players.forEach((p, i) => {
        currentRow.addComponents(
            new ButtonBuilder().setCustomId(`${actionType}_${p.id}`).setLabel(p.name).setStyle(style)
        );
        if ((i + 1) % 5 === 0) { rows.push(currentRow); currentRow = new ActionRowBuilder<ButtonBuilder>(); }
    });
    if (currentRow.components.length > 0) rows.push(currentRow);
    return rows;
}

export function createNightActionRows(players: any[], actionType: string, roleName: string) {
    const rows: ActionRowBuilder<ButtonBuilder>[] = [];
    if (roleName === '占い師' || roleName === '偽占い') {
        rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder().setCustomId('strategy_co').setLabel(UI.night.coButton).setStyle(ButtonStyle.Primary),
            new ButtonBuilder().setCustomId('strategy_hide').setLabel(UI.night.hideModeButton).setStyle(ButtonStyle.Secondary),
        ));
    }
    let currentRow = new ActionRowBuilder<ButtonBuilder>();
    players.forEach((p, i) => {
        currentRow.addComponents(
            new ButtonBuilder().setCustomId(`${actionType}_${p.id}`).setLabel(p.name).setStyle(ButtonStyle.Secondary)
        );
        if ((i + 1) % 5 === 0) { rows.push(currentRow); currentRow = new ActionRowBuilder<ButtonBuilder>(); }
    });
    if (currentRow.components.length > 0) rows.push(currentRow);
    return rows;
}

export function createFakeResultRows(targetId: string, targetName: string) {
    return [new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(`fakeresult_white_${targetId}`).setLabel(fill(UI.night.fakeSeerWhiteBtn, { name: targetName })).setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId(`fakeresult_black_${targetId}`).setLabel(fill(UI.night.fakeSeerBlackBtn, { name: targetName })).setStyle(ButtonStyle.Danger),
    )];
}

export function createMediumPublishRow(targetId: string, targetName: string, executedRole: string) {
    return [new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
            .setCustomId(`medium_publish_${targetId}_${executedRole}`)
            .setLabel(fill(UI.night.mediumPublishBtn, { name: targetName }))
            .setStyle(ButtonStyle.Primary),
    )];
}

export function getCupidSelection(players: any[]) {
    const options = players.map(p => ({ label: p.name, value: p.id }));
    return [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
            .setCustomId('cupid_select')
            .setPlaceholder('💘 恋人にする2人を選んでください')
            .setMinValues(2).setMaxValues(2)
            .addOptions(options)
    )];
}

// ============================================================
// 安全送信ヘルパー
// ============================================================
export async function safeDM(user: any, content: any): Promise<boolean> {
    if (!user || typeof user.send !== 'function') return false;
    try { await user.send(content); return true; }
    catch (e: any) { console.log(`[SafeDM] スキップ: ${user.username} - ${e.message}`); return false; }
}

export async function safeSend(channel: any, content: any): Promise<any> {
    if (!channel || typeof channel.send !== 'function') return null;
    let sent;
    try { sent = await channel.send(content); }
    catch (e: any) { console.error(`[SafeSend] エラー: ${e.message}`); return null; }
    if (typeof content?.content === 'string' && typeof channel.createMessageCollector === 'function') {
        try { observeDayPost(channel, content.content); }
        catch (e: any) { console.error('NPC discussion unavailable:', e.message); }
    }
    return sent;
}
