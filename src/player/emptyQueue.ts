import { GuildQueue } from 'discord-player';
import { TextChannel } from 'discord.js';
import { QueueMetadata } from '../types';
import { logSendError } from '../utils/safeSend';
import { quizGuilds } from '../quiz/MusicQuiz';
import { LEAVE_ON_END_MS } from '../streamer';

module.exports = (queue: GuildQueue<QueueMetadata>) => {
    if (quizGuilds.has(queue.guild.id)) return;

    const channel = queue.metadata?.channel as TextChannel;
    channel?.send(`:white_check_mark: Cola vacía. Me quedo ${LEAVE_ON_END_MS / 60_000} minutos por si pones algo más.`).catch(logSendError);
};
