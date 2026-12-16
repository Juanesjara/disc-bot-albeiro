import { Client, GatewayIntentBits, Collection } from 'discord.js';
import { Player, onBeforeCreateStream, onAfterCreateStream } from 'discord-player';
import { SpotifyExtractor, AttachmentExtractor } from '@discord-player/extractor';
import { YoutubeExtractor } from 'discord-player-youtubei';
import { initStreamer, keepYtDlpUpdated, LEAVE_ON_END_MS, spawnStream, takePrefetched, prefetchTrack, clearPrefetched, playable } from './streamer';
import path from 'path';
import fs from 'fs';
import { config } from './config/config';
import { BotClient, Command } from './types';
import { quizGuilds, QUIZ_SEEK_SECONDS } from './quiz/MusicQuiz';

// Un error puntual (mensaje que no se pudo enviar, stream roto...) no debe tumbar el bot:
// en Node 22 un rechazo sin capturar mata el proceso. Se registra y se sigue.
process.on('unhandledRejection', (reason: any) => {
    console.error('[Proceso] Promesa rechazada sin capturar:', reason?.stack ?? reason);
});
process.on('uncaughtException', (err: any) => {
    console.error('[Proceso] Excepción no capturada:', err?.stack ?? err);
});

const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.GuildVoiceStates,
        GatewayIntentBits.MessageContent,
    ],
}) as BotClient;

client.commands = new Collection<string, Command>();
client.prefix = config.prefix;

(async () => {
    const player = new Player(client, {
        connectionTimeout: 30000,
    });
    const cookiesFile = path.join(__dirname, '..', 'cookies.txt');

    // En servidores en la nube, las cookies se guardan como variable de entorno en base64
    if (process.env.YOUTUBE_COOKIES_B64 && !fs.existsSync(cookiesFile)) {
        fs.writeFileSync(cookiesFile, Buffer.from(process.env.YOUTUBE_COOKIES_B64, 'base64').toString('utf8'));
        console.log('[Player] cookies.txt creado desde variable de entorno YOUTUBE_COOKIES_B64');
    }

    const hasCookies = fs.existsSync(cookiesFile);
    if (hasCookies) {
        console.log('[Player] Usando cookies.txt para autenticación de YouTube');
    } else {
        console.warn('[Player] ADVERTENCIA: No se encontró cookies.txt — YouTube puede bloquear streams');
    }

    // YouTube: yt-dlp descarga y streamea el audio directamente (ver src/streamer.ts).
    initStreamer(hasCookies ? cookiesFile : null);
    keepYtDlpUpdated();

    // Hook global (aplica a todas las colas): es el único punto donde discord-player
    // entrega track + cola juntos. createStream del extractor no recibe la cola y
    // track.queue no sirve ahí (busca en queue.tracks y el track ya salió de la cola).
    // Con el servidor conocido: precarga por servidor y seek del quiz solo en su servidor.
    onBeforeCreateStream(async (track: any, _queryType, queue: any) => {
        const guildId: string | undefined = queue?.guild?.id;
        // Tracks que no son de YouTube (p. ej. Spotify) se resuelven por el extractor (bridge)
        if (!guildId || track?.source !== 'youtube' || !track.url) return null;

        const seek = quizGuilds.has(guildId) ? QUIZ_SEEK_SECONDS : 0;
        let stream = takePrefetched(guildId, track.url, seek);
        if (!stream) {
            console.log(`[Stream] Iniciando pipe de yt-dlp para: ${track.title ?? track.url}`);
            stream = spawnStream(track.url, track.title, seek);
        }
        // Si yt-dlp falla ANTES de entregar el stream, playable() rechaza y discord-player
        // emite playerError y pasa a la siguiente. Si falla DESPUÉS, discord-player no se
        // entera (el demuxer se queda esperando datos): avisar y forzar el fin de la canción,
        // solo si sigue siendo la actual (un stream viejo no debe cortar la siguiente).
        let handedOver = false;
        stream.once('error', (err: Error) => {
            if (!handedOver || queue.currentTrack !== track) return;
            queue.emit('playerError', queue, err, track);
            queue.dispatcher?.audioPlayer?.stop(true);
        });
        // Opus en webm → directo a Discord, sin re-codificar (ver streamer.ts).
        // Los tipos dicen Readable, pero discord-player 7.2 acepta también { stream, $fmt }
        // (lo trata igual que lo que devuelve un extractor).
        const playableStream = await playable(stream);
        handedOver = true;
        return playableStream as any;
    });

    // Bug de discord-player 7.2: su onAfterCreateStream por defecto devuelve siempre
    // type 'raw' y pisa el 'opus' del camino directo. Entonces discord-voip trataba
    // los paquetes Opus como PCM y la canción terminaba al instante (el bot entraba
    // y se salía). Los paquetes Opus salen del demuxer en objectMode; el PCM de
    // ffmpeg o del DSP es un stream de bytes.
    onAfterCreateStream(async (stream: any) => ({
        stream,
        type: (stream.readableObjectMode ? 'opus' : 'raw') as any,
    }));

    // El extractor sigue buscando en YouTube; su createStream solo se usa para tracks
    // puenteados (Spotify → YouTube), que no pasan por el hook de arriba. playable()
    // hace que un yt-dlp que muere antes de dar audio sea un error (discord-player pasa
    // a la siguiente) y no un stream vacío que dejaba la cola en silencio. El objeto
    // { stream, $fmt } lo devuelve tal cual el SpotifyExtractor: también va en Opus directo.
    await player.extractors.register(YoutubeExtractor, {
        createStream: async (track: any) => {
            console.log(`[Stream] Iniciando pipe de yt-dlp para: ${track.title ?? track.url}`);
            return playable(spawnStream(track.url, track.title)) as any;
        },
    });
    // Spotify (opcional): solo para `=play` con URLs de Spotify. El quiz no lo necesita.
    if (config.spotify) {
        await player.extractors.register(SpotifyExtractor, {
            clientId: config.spotify.clientId,
            clientSecret: config.spotify.clientSecret,
        });
    } else {
        console.warn('[Player] ADVERTENCIA: Sin SPOTIFY_CLIENT_ID/SPOTIFY_CLIENT_SECRET — play con URLs de Spotify desactivado (el quiz funciona igual)');
    }
    // Archivos adjuntos directos
    await player.extractors.register(AttachmentExtractor, {});
    client.player = player;

    // Cargar comandos desde src/commands/{categoria}/*.ts (compilado a .js)
    const commandsPath = path.join(__dirname, 'commands');
    for (const dir of fs.readdirSync(commandsPath)) {
        const dirPath = path.join(commandsPath, dir);
        if (!fs.statSync(dirPath).isDirectory()) continue;
        const files = fs.readdirSync(dirPath).filter(f => f.endsWith('.js'));
        for (const file of files) {
            const command: Command = require(path.join(dirPath, file));
            client.commands.set(command.name, command);
            if (command.aliases) {
                for (const alias of command.aliases) {
                    client.commands.set(alias, command);
                }
            }
        }
    }

    // Cargar eventos de Discord
    const eventsPath = path.join(__dirname, 'events');
    for (const file of fs.readdirSync(eventsPath).filter(f => f.endsWith('.js'))) {
        const eventName = file.split('.')[0];
        const event = require(path.join(eventsPath, file));
        client.on(eventName, (...args: any[]) => event(client, ...args));
    }

    // Cargar eventos del reproductor
    const playerEventsPath = path.join(__dirname, 'player');
    for (const file of fs.readdirSync(playerEventsPath).filter(f => f.endsWith('.js'))) {
        const eventName = file.split('.')[0];
        const event = require(path.join(playerEventsPath, file));
        player.events.on(eventName as any, (...args: any[]) => event(...args));
    }

    // Precargar la siguiente canción de la cola mientras suena la actual
    // (las del quiz se precargan desde MusicQuiz con su propio seek).
    // También al añadir canciones: si la cola estaba vacía en playerStart, la que se
    // añade después con =play no se precargaba y arrancaba en frío (silencio largo).
    const prefetchNext = (queue: any) => {
        const guildId = queue?.guild?.id;
        if (!guildId || quizGuilds.has(guildId) || !queue.currentTrack) return;
        const next = queue?.tracks?.at?.(0) ?? queue?.tracks?.data?.[0];
        if (next?.url && next.source === 'youtube') prefetchTrack(guildId, next.url, next.title);
    };
    player.events.on('playerStart', prefetchNext);
    player.events.on('audioTrackAdd', prefetchNext);
    player.events.on('audioTracksAdd', prefetchNext);

    // Al acabarse la cola, quedarse LEAVE_ON_END_MS por si piden otra (sin reconectar).
    // No se usa leaveOnEndCooldown: su temporizador no se cancela nunca y uno viejo
    // sacaba al bot mientras cargaba una canción nueva o en medio de un quiz.
    const leaveTimers = new Map<string, NodeJS.Timeout>();
    const cancelLeave = (queue: any) => {
        const guildId = queue?.guild?.id;
        clearTimeout(leaveTimers.get(guildId));
        leaveTimers.delete(guildId);
    };
    player.events.on('emptyQueue', (queue: any) => {
        const guildId = queue?.guild?.id;
        if (!guildId || quizGuilds.has(guildId)) return;
        cancelLeave(queue);
        leaveTimers.set(guildId, setTimeout(() => {
            leaveTimers.delete(guildId);
            if (quizGuilds.has(guildId) || player.nodes.get(guildId) !== queue || queue.isPlaying()) return;
            queue.delete();
        }, LEAVE_ON_END_MS).unref());
    });
    for (const event of ['playerStart', 'audioTrackAdd', 'audioTracksAdd', 'queueDelete'] as const) {
        player.events.on(event, cancelLeave);
    }
    // Limpiar solo las precargas de ESE servidor. Durante el quiz, la cola se queda
    // vacía entre canciones: no tocar sus precargas (MusicQuiz.cleanup las limpia).
    player.events.on('emptyQueue', (queue: any) => {
        const guildId = queue?.guild?.id;
        if (guildId && !quizGuilds.has(guildId)) clearPrefetched(guildId);
    });
    player.events.on('queueDelete', (queue: any) => {
        const guildId = queue?.guild?.id;
        if (guildId) clearPrefetched(guildId);
    });

    await client.login(config.token);

    // Alfonso (opcional) escucha la voz y le pasa las órdenes a este bot. Si falla, la música sigue.
    // Se carga aquí y no con import: su librería de voz trae un binario nativo (DAVE) y, si faltara
    // en el servidor, un import arriba tumbaría también al bot de música al arrancar.
    if (config.alfonso) {
        try {
            const { initAlfonso } = require('./voice/alfonso');
            initAlfonso(client).catch((err: any) => {
                console.error('[Alfonso] No se pudo conectar; órdenes por voz desactivadas:', err?.message ?? err);
            });
        } catch (err: any) {
            console.error('[Alfonso] No se pudo cargar; órdenes por voz desactivadas:', err?.message ?? err);
        }
    } else {
        console.warn('[Alfonso] Sin ALFONSO_TOKEN — órdenes por voz desactivadas');
    }
})().catch((err) => {
    // Un fallo al arrancar (token inválido, extractor que no carga) sí debe tumbar el proceso
    // para que Railway lo reinicie, en vez de quedar vivo sin conectarse
    console.error('[Proceso] Error fatal en el arranque:', err?.stack ?? err);
    process.exit(1);
});
