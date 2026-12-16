import { Message, GuildMember, TextChannel } from 'discord.js';
import { useMainPlayer, Track } from 'discord-player';
import { BotClient, Command } from '../../types';
import { config } from '../../config/config';
import { rejectIfQuizActive } from '../../quiz/MusicQuiz';
import { searchSongs } from '../../services/youtubeMusic';
import { QUEUE_AUDIO_OPTIONS, LEAVE_ON_END_MS } from '../../streamer';

const REMIX_KEYWORDS = [
    'remix', 'slowed', 'reverb', 'cover', 'hardstyle', 'dubstep',
    'nightcore', 'mashup', 'flip', 'bootleg', 'extended', 'sped up',
    'speed up', 'lofi', 'lo-fi', 'trap', 'bass boost', 'acoustic',
    'karaoke', 'instrumental', 'tribute',
];

function pickBestTrack(tracks: Track[], userQuery: string): Track {
    const queryLower = userQuery.toLowerCase();
    const userWantsRemix = REMIX_KEYWORDS.some(k => queryLower.includes(k));

    // Solo filtrar remixes si el usuario NO los pidió explícitamente
    let pool = tracks;
    if (!userWantsRemix) {
        const originals = tracks.filter(t => {
            const title = t.title.toLowerCase();
            return !REMIX_KEYWORDS.some(k => title.includes(k));
        });
        if (originals.length > 0) pool = originals;
    }

    // Ordenar por vistas si hay datos disponibles
    const hasViews = pool.some(t => t.views > 0);
    if (hasViews) {
        return pool.sort((a, b) => (b.views || 0) - (a.views || 0))[0];
    }

    return pool[0];
}

const command: Command = {
    name: 'play',
    aliases: ['p'],
    description: 'Reproduce una canción o playlist',
    usage: 'play <nombre o URL>',
    category: 'Music',
    async execute(client: BotClient, message: Message, args: string[]) {
        if (rejectIfQuizActive(message)) return;
        const member = message.member as GuildMember;
        const voiceChannel = member?.voice.channel;

        if (!voiceChannel) {
            return message.channel.send(':warning: Debes estar en un canal de voz.');
        }

        if (!args.length) {
            return message.channel.send(`:warning: Uso: \`${client.prefix}play <nombre o URL>\``);
        }

        const query = args.join(' ');
        const player = useMainPlayer();

        try {
            const isUrl = query.startsWith('http://') || query.startsWith('https://');
            let trackToPlay: any = query;

            // Sin credenciales de Spotify no se registra SpotifyExtractor (ver src/index.ts)
            if (isUrl && /^https?:\/\/([a-z0-9-]+\.)*spotify\.(com|link)\//i.test(query) && !config.spotify) {
                return message.channel.send(':warning: Reproducir enlaces de Spotify no está disponible: el bot no tiene credenciales de Spotify configuradas. Usa el nombre de la canción o un enlace de YouTube.');
            }

            if (!isUrl) {
                const tracks = await searchSongs(query, message.author);
                if (!tracks.length) {
                    return message.channel.send(':warning: No encontré resultados para esa búsqueda.');
                }
                trackToPlay = pickBestTrack(tracks, query);
            }

            // Pudo arrancar un quiz mientras se buscaba la canción
            if (rejectIfQuizActive(message)) return;

            const { track, searchResult, queue } = await player.play(voiceChannel, trackToPlay, {
                requestedBy: message.author,
                nodeOptions: {
                    metadata: { channel: message.channel as TextChannel },
                    ...QUEUE_AUDIO_OPTIONS,
                    leaveOnEnd: true,
                    // Quedarse un rato: un =play justo después no tiene que reconectar
                    leaveOnEndCooldown: LEAVE_ON_END_MS,
                    leaveOnEmpty: true,
                    leaveOnEmptyCooldown: 10000,
                },
            });
            // Si la canción arrancó ya, el embed de playerStart la anuncia; solo avisamos si quedó en cola
            const queued = queue.tracks.some(t => t.id === track.id);
            if (queued || searchResult.hasPlaylist()) {
                message.channel.send(`:white_check_mark: Añadido a la cola: **${track.title}** de **${track.author}**`);
            }
        } catch (error: any) {
            message.channel.send(`:warning: No pude encontrar esa canción: ${error.message}`);
        }
    },
};

module.exports = command;
