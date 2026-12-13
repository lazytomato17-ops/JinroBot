import { ButtonInteraction, ChatInputCommandInteraction, MessageFlags, TextChannel } from 'discord.js';
import { getLobbyPayload, getLobbyStatus, getPlayGuide } from './messages';
import { findGameByUserId, games, initGame, resetGame } from './state';

export async function openLobby(
    interaction: ChatInputCommandInteraction | ButtonInteraction,
    options: { targetPlayerCount?: number } = {},
): Promise<boolean> {
    const channel = interaction.channel as TextChannel;
    const existing = games.get(channel.id);
    const joined = findGameByUserId(interaction.user.id);
    let reason: string | undefined;
    if (existing && existing.state !== 'idle') {
        const link = existing.lobbyMessage?.url;
        reason = existing.state === 'recruiting'
            ? 'このチャンネルではすでに募集中です。' + (link ? `[ロビーを開く](${link})` : '')
            : 'このチャンネルではゲームを準備中、または進行中です。';
    } else if (joined) {
        reason = `すでに別の村（<#${joined.channel.id}>）に参加しています。`;
    }
    if (reason) {
        if (interaction.deferred) await interaction.editReply({ content: reason });
        else await interaction.reply({ content: reason, flags: MessageFlags.Ephemeral });
        return false;
    }

    // Reserve the channel before the first Discord or database request.
    const game = initGame(channel, interaction.user);
    if (options.targetPlayerCount) {
        game.scheduledSize = options.targetPlayerCount;
        game.npcCount = options.targetPlayerCount - 1;
    }

    const fromEvent = interaction.isButton();
    try {
        if (!fromEvent) await interaction.deferReply();
        const payload = await getLobbyPayload(game, game.hostId);
        if (games.get(channel.id) !== game) {
            await interaction.editReply('募集を取り消しました。');
            return false;
        }
        const message = fromEvent ? await channel.send(payload) : await interaction.editReply(payload);
        if (games.get(channel.id) !== game) {
            await message.edit({ content: 'この募集は終了しました。', embeds: [], components: [] }).catch(() => {});
            return false;
        }
        game.lobbyMessage = message;
        if (fromEvent) {
            await interaction.editReply(`ロビーを作成しました。[開く](${message.url})`).catch(() => {});
        }
        return true;
    } catch (error) {
        if (games.get(channel.id) === game) resetGame(channel.id, true);
        console.error('Lobby creation failed:', error);
        if (!interaction.deferred) throw error;
        await interaction.editReply('ロビーを作成できませんでした。Botの送信権限を確認して再試行してください。');
        return false;
    }
}

// 通常の開始処理には、募集画面と同じ条件を満たした場合だけ進む。
export function handleLobbyButton(interaction: ButtonInteraction) {
    const action = interaction.customId;
    if (!['lobby_help', 'lobby_share', 'npc_fill', 'game_start'].includes(action)) return;
    const game = games.get(interaction.channelId);
    const reply = (content: string) => interaction.reply({
        content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] },
    });
    if (!game?.lobbyMessage || game.lobbyMessage.id !== interaction.message.id) {
        return reply('古い募集画面です。最新のロビーを開いてください。');
    }
    if (game.state !== 'recruiting') return reply('この募集は終了しています。');
    if (action === 'lobby_help') return interaction.reply(getPlayGuide(game.settings));
    if (action === 'lobby_share') {
        const invite = `一緒に人狼やらない？ 下のリンクから「参加する / 退出」を押すと参加できるよ！\n${interaction.message.url}`;
        return reply(`このチャンネルを見られる友達に、下の文をコピーして送ってください。自動で通知は送りません。\n\`\`\`\n${invite}\n\`\`\``);
    }
    if (interaction.user.id !== game.hostId) return reply('ゲーム開始とNPCの補充はホスト専用です。');
    const { total, missing, reason } = getLobbyStatus(game);
    if (action === 'game_start') return reason ? reply(reason) : undefined;
    if (!missing || !game.players.length) return reply(reason || '開始に必要な人数は揃っています。');

    // 二度押しでも人数を増やしすぎないよう、通信を待つ前に不足分を確定する。
    game.scheduledSize = total + missing;
    game.npcCount += missing;
    return interaction.deferUpdate().then(async () => {
        const payload = await getLobbyPayload(game, game.hostId);
        if (games.get(interaction.channelId) === game && game.state === 'recruiting') {
            await game.lobbyMessage.edit(payload);
        }
    });
}
