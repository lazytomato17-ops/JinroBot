import { ButtonInteraction, ChatInputCommandInteraction, MessageFlags, TextChannel } from 'discord.js';
import { getLobbyPayload } from './messages';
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
