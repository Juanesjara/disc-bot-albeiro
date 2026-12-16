import { PassThrough } from 'stream';
import { spawn } from 'child_process';
import youtubeDl, { update as updateYtDlp } from 'youtube-dl-exec';
import ffmpegPath from 'ffmpeg-static';

// ==========================================================================
// Streaming de YouTube vía yt-dlp (pipe directo de stdout) + cache de precarga.
//
// - Pipe directo: dejar que yt-dlp baje el CDN con su propio contexto evita el
//   403 que daba resolver la URL y bajarla con https.get desde IPs de datacenter.
// - seekSeconds: para el quiz — el audio se entrega YA empezando en ese segundo
//   (yt-dlp | ffmpeg -ss N -c copy), sin el doble silencio de reproducir desde
//   0:00 y luego saltar con node.seek() (que re-crea el stream desde cero).
// - Precarga: prefetchTrack() arranca el stream de la siguiente canción mientras
//   suena la actual; createStream lo recoge con takePrefetched() → transición
//   casi instantánea. La cache es por servidor y distingue el seek.
// - Opus directo: si YouTube dio Opus en webm, playable() lo marca como tal y
//   discord-player manda esos paquetes a Discord sin decodificar ni re-codificar
//   (requiere QUEUE_AUDIO_OPTIONS en la cola). Por eso el bot no tiene volumen.
// ==========================================================================

interface CacheEntry {
    stream: PassThrough;
    title: string;
    timer: NodeJS.Timeout;
}

let cookiesFile: string | null = null;
const MAX_CACHE = 2; // por servidor
const TTL_MS = 15 * 60 * 1000; // si en 15 min no se usó, descartar (canción muy larga o cola cambiada)
// Línea informativa de yt-dlp con el formato elegido, p. ej. "Downloading 1 format(s): 251"
const FORMAT_LINE = /Downloading \d+ format\(s\): (\S+)/;
// Si en este tiempo yt-dlp no dijo el formato, se entrega sin marcar (pasa por ffmpeg)
const FORMAT_TIMEOUT_MS = 20_000;
// Formato elegido por yt-dlp para cada stream (se conoce antes de que llegue el audio)
const streamFormats = new WeakMap<PassThrough, string>();

// Opciones de cola para mandar el Opus tal cual: con cualquier filtro o volumen
// activo, discord-player decodifica a PCM y vuelve a codificar (peor calidad).
export const QUEUE_AUDIO_OPTIONS = {
    disableVolume: true,
    disableBiquad: true,
    disableEqualizer: true,
    disableFilterer: true,
    disableResampler: true,
    disableCompressor: true,
    disableReverb: true,
    disableSeeker: true,
};

// itags Opus en webm que se mandan directo a Discord (con sufijos como 251-drc o 251-1).
// 774 (Opus ~256 kbps, cuentas Premium) NO: enviado directo sonaba con micro-cortes
// en Discord; si llega, se re-codifica. Uno desconocido tampoco se marca: va por ffmpeg.
export function isWebmOpusFormat(formatId: string | undefined): boolean {
    return /^(249|250|251)(-|$)/.test(formatId ?? '');
}

// Cuánto se queda el bot en el canal cuando se acaba la cola (leaveOnEndCooldown)
export const LEAVE_ON_END_MS = 2 * 60_000;

// YouTube rompe versiones viejas de yt-dlp seguido y el bot puede pasar semanas sin
// redeploy: se actualiza al arrancar y cada día. En Docker su carpeta es del usuario
// `node` para que pueda reemplazarlo; los yt-dlp que ya corren siguen con el viejo.
const YTDLP_UPDATE_EVERY_MS = 24 * 60 * 60 * 1000;
export function keepYtDlpUpdated(): void {
    const lastLine = (text: unknown) => String(text ?? '').trim().split('\n').pop();
    const run = () => updateYtDlp()
        .then((r: any) => console.log('[yt-dlp]', lastLine(r?.stdout)))
        .catch((err: any) => console.error('[yt-dlp] No se pudo actualizar:', lastLine(err?.stderr || err?.message)));
    run();
    setInterval(run, YTDLP_UPDATE_EVERY_MS).unref();
}

export function initStreamer(cookies: string | null): void {
    cookiesFile = cookies;
}

// Lanza yt-dlp (y ffmpeg si hay seek) y devuelve un PassThrough con el audio
export function spawnStream(url: string, title?: string, seekSeconds = 0): PassThrough {
    const ytdlOptions: any = {
        // Primero 251 (Opus ~130 kbps): es el que se manda directo sin cortes (ver
        // isWebmOpusFormat). Con seek forzamos webm/opus: es lo que ffmpeg remuxea desde un pipe
        format: seekSeconds > 0
            ? '251/bestaudio[acodec=opus]/bestaudio[ext=webm]'
            : '251/bestaudio[acodec=opus]/bestaudio/18',
        output: '-',
        // Sin quiet: con -o - yt-dlp escribe su progreso en stderr, y de ahí se saca
        // el formato elegido (251 = Opus; 18 = audio del video 360p, peor calidad)
        noProgress: true,
        noWarnings: true,
        noPlaylist: true,
        jsRuntime: 'node',
        // Sin player_client forzado: los clientes por defecto de yt-dlp siguen los
        // cambios de YouTube. En dic-2026 forzar tv,web_safari,mweb ya no daba audio
        // solo (SABR) y caía al formato 18: AAC del video 360p, con agudos cortados.
        forceIpv4: true,
    };
    if (cookiesFile) ytdlOptions.cookies = cookiesFile;

    const subprocess = (youtubeDl as any).exec(url, ytdlOptions, {
        stdio: ['ignore', 'pipe', 'pipe'],
    });

    // Buffer intermedio para suavizar la lectura hacia discord-player/ffmpeg
    const buffered = new PassThrough({ highWaterMark: 4 * 1024 * 1024 });
    // Al saltar o parar, discord-player destruye lo que lee de aquí (demuxer o ffmpeg)
    // pero solo hace unpipe de este stream: yt-dlp seguía vivo y, en pistas largas,
    // bloqueado para siempre con el buffer lleno. Si el lector se cierra, cerrar también.
    // Y al revés: pipe() no pasa los errores, así que si yt-dlp falla a mitad de canción
    // se cierra el lector para que la canción termine en vez de quedarse en Buffering.
    const pipe = buffered.pipe.bind(buffered);
    buffered.pipe = ((dest: NodeJS.WritableStream, options?: { end?: boolean }) => {
        (dest as any).once?.('close', () => buffered.destroy());
        buffered.once('error', () => (dest as any).destroy?.());
        return pipe(dest, options);
    }) as typeof buffered.pipe;

    let lastErr = '';
    subprocess.stderr?.on('data', (chunk: Buffer) => {
        for (const line of chunk.toString().split('\n').map(l => l.trim()).filter(Boolean)) {
            if (line.startsWith('[')) {
                // Mensajes informativos ([youtube], [info], [download]...): solo interesa el formato
                const format = line.match(FORMAT_LINE)?.[1];
                if (format) {
                    console.log(`[Stream] formato ${format}: ${title ?? url}`);
                    streamFormats.set(buffered, format);
                    buffered.emit('format', format);
                }
            } else {
                lastErr = line;
                console.error('[yt-dlp]', line);
            }
        }
    });
    // CRÍTICO: capturar el rechazo del subproceso para que un track fallido
    // NO tumbe todo el proceso (unhandled rejection -> crash del bot).
    if (typeof subprocess.catch === 'function') {
        subprocess.catch((err: any) => {
            const msg = lastErr || err?.shortMessage || err?.message || 'yt-dlp falló';
            console.error('[Stream] yt-dlp falló:', msg);
            if (!buffered.destroyed) buffered.destroy(new Error(msg));
        });
    }
    subprocess.on?.('error', (err: any) => {
        if (!buffered.destroyed) buffered.destroy(err);
    });

    if (!subprocess.stdout) {
        buffered.destroy(new Error('yt-dlp no expuso stdout'));
        return buffered;
    }

    let ff: ReturnType<typeof spawn> | null = null;
    if (seekSeconds > 0 && ffmpegPath) {
        // yt-dlp stdout → ffmpeg (descarta hasta seekSeconds, copia sin recodificar) → buffered
        ff = spawn(ffmpegPath as unknown as string, [
            '-hide_banner', '-loglevel', 'error',
            '-ss', String(seekSeconds),
            '-i', 'pipe:0',
            '-c', 'copy', '-f', 'webm',
            'pipe:1',
        ], { stdio: ['pipe', 'pipe', 'pipe'] });

        ff.stderr?.on('data', (chunk: Buffer) => {
            const line = chunk.toString().trim();
            if (line) console.error('[ffmpeg-seek]', line.split('\n')[0]);
        });
        ff.on('error', (err: any) => {
            if (!buffered.destroyed) buffered.destroy(err);
        });
        // EPIPE al cerrar temprano no debe tumbar nada
        ff.stdin!.on('error', () => {});
        subprocess.stdout.on('error', () => {});

        subprocess.stdout.pipe(ff.stdin!);
        ff.stdout!.pipe(buffered);
    } else {
        subprocess.stdout.pipe(buffered);
        subprocess.stdout.on('error', (err: any) => {
            if (!buffered.destroyed) buffered.destroy(err);
        });
    }

    // Al destruirse el stream (fin, skip, stop, error), matar los procesos
    // para no dejar yt-dlp/ffmpeg zombis acumulándose en el contenedor.
    buffered.once('close', () => {
        try { subprocess.kill?.('SIGKILL'); } catch {}
        try { ff?.kill('SIGKILL'); } catch {}
    });

    return buffered;
}

// Precargas por servidor: guildId → (clave → entrada). La clave incluye el seek
// para que un stream del quiz (desde 0:45) nunca se entregue a un =play normal,
// y cada servidor tiene su propio límite para no expulsar las precargas de otro.
const cache = new Map<string, Map<string, CacheEntry>>();

function cacheKey(url: string, seekSeconds: number): string {
    return `${seekSeconds}|${url}`;
}

function evict(guildId: string, key: string, reason: string): void {
    const guildCache = cache.get(guildId);
    const entry = guildCache?.get(key);
    if (!guildCache || !entry) return;
    guildCache.delete(key);
    if (guildCache.size === 0) cache.delete(guildId);
    clearTimeout(entry.timer);
    entry.stream.destroy(); // el 'close' del stream mata los procesos
    console.log(`[Prefetch] descartado (${reason}): ${entry.title}`);
}

// Arranca el stream de un track por adelantado para que createStream lo encuentre listo
export function prefetchTrack(guildId: string, url: string, title = url, seekSeconds = 0): void {
    if (!guildId || !url) return;
    const key = cacheKey(url, seekSeconds);
    let guildCache = cache.get(guildId);
    if (guildCache?.has(key)) return;
    while (guildCache && guildCache.size >= MAX_CACHE) {
        const oldest = guildCache.keys().next().value;
        if (oldest === undefined) break;
        evict(guildId, oldest, 'cache llena');
        guildCache = cache.get(guildId);
    }
    console.log(`[Prefetch] precargando${seekSeconds ? ` (desde ${seekSeconds}s)` : ''}: ${title}`);
    const stream = spawnStream(url, title, seekSeconds);
    // Solo descartar si la entrada sigue siendo ESTE stream (ya pudo entregarse y re-precargarse)
    stream.on('error', () => {
        if (cache.get(guildId)?.get(key)?.stream === stream) evict(guildId, key, 'error');
    });
    const timer = setTimeout(() => evict(guildId, key, 'expiró'), TTL_MS);
    timer.unref?.();
    if (!guildCache) {
        guildCache = new Map();
        cache.set(guildId, guildCache);
    }
    guildCache.set(key, { stream, title, timer });
}

// Devuelve el stream precargado para ese servidor, URL y seek si existe (y lo saca de la cache)
export function takePrefetched(guildId: string, url: string, seekSeconds = 0): PassThrough | null {
    const key = cacheKey(url, seekSeconds);
    const guildCache = cache.get(guildId);
    const entry = guildCache?.get(key);
    if (!guildCache || !entry) return null;
    guildCache.delete(key);
    if (guildCache.size === 0) cache.delete(guildId);
    clearTimeout(entry.timer);
    if (entry.stream.destroyed) return null;
    console.log(`[Prefetch] HIT: ${entry.title}`);
    return entry.stream;
}

// Descarta las precargas pendientes de un servidor (fin de cola, fin de quiz),
// o de todos si no se indica servidor
export function clearPrefetched(guildId?: string): void {
    const guildIds = guildId ? [guildId] : [...cache.keys()];
    for (const id of guildIds) {
        for (const key of [...(cache.get(id)?.keys() ?? [])]) evict(id, key, 'limpieza');
    }
}

// Espera a que yt-dlp diga el formato y, si es Opus en webm, lo marca para que
// discord-player lo mande directo a Discord. Si no (u otro formato, o yt-dlp falló
// antes), devuelve el stream sin marcar y discord-player lo pasa por ffmpeg.
// Si el stream murió antes (yt-dlp falló), rechaza: discord-player avisa con
// playerError y pasa a la siguiente. Entregar un stream muerto dejaba la cola colgada.
// No retrasa nada: el formato se conoce antes de que llegue el primer byte de audio.
export function playable(stream: PassThrough): Promise<PassThrough | { stream: PassThrough; $fmt: 'webm/opus' }> {
    return new Promise((resolve, reject) => {
        let timer: NodeJS.Timeout | undefined;
        const done = () => {
            clearTimeout(timer);
            stream.off('format', done);
            stream.off('close', done);
            if (stream.destroyed) return reject(stream.errored ?? new Error('el stream de yt-dlp se cerró antes de empezar'));
            resolve(isWebmOpusFormat(streamFormats.get(stream)) ? { stream, $fmt: 'webm/opus' } : stream);
        };
        if (streamFormats.has(stream) || stream.destroyed) return done();
        timer = setTimeout(done, FORMAT_TIMEOUT_MS);
        stream.once('format', done);
        stream.once('close', done);
    });
}
