# coipia-albeiro

Bot de Discord con reproductor de música y quiz musical. Reproduce canciones de YouTube y Spotify en tu canal de voz usando comandos de prefijo (por defecto `=`), o mencionándolo y pidiéndole las cosas con tus palabras.

## Características

- Reproducción desde YouTube (streaming directo con yt-dlp) y enlaces de Spotify
- Búsquedas por nombre en YouTube Music: solo devuelve canciones, no videos cualquiera
- Cola con controles completos: saltar, quitar, mezclar, repetir
- Audio de YouTube enviado a Discord tal cual (Opus, sin re-codificar) para que suene lo mejor posible
- Letra de la canción que está sonando (de [lrclib](https://lrclib.net), sin clave)
- Precarga de la siguiente canción para que no haya silencio entre temas
- Quiz musical: adivina el artista y/o título de canciones de una playlist de Spotify
- Órdenes en lenguaje natural mencionando al bot
- Órdenes habladas en el canal de voz ("ey alfonso, pon …") con un segundo bot opcional, Alfonso
- Prefijo configurable

## Comandos

Todos los comandos se escriben en un canal de texto del servidor. Usa `=help <comando>` para ver el detalle de cualquiera.

### Música

| Comando | Alias | Descripción |
|---------|-------|-------------|
| `=play <nombre o URL>` | `=p` | Reproduce una canción o playlist (YouTube / Spotify) |
| `=search <nombre>` | `=sc` | Busca canciones y te deja escoger cuál reproducir |
| `=pause` | — | Pausa la música |
| `=resume` | `=r` | Reanuda la música pausada |
| `=skip` | `=s` | Salta la canción actual |
| `=stop` | — | Detiene la música y limpia la cola |
| `=queue [página]` | `=q` | Muestra la cola |
| `=nowplaying` | `=np` | Muestra la canción actual |
| `=lyrics` | `=letra`, `=ly` | Muestra la letra de la canción actual |
| `=remove <número>` | `=rm`, `=quit` | Quita una canción de la cola (el número que muestra `=queue`) |
| `=clear` | `=clearqueue` | Limpia la cola sin detener la canción actual |
| `=loop [off\|track\|queue]` | `=repeat` | Cambia el modo de repetición |
| `=shuffle` | — | Mezcla la cola |
| `=volume` | `=vol` | Explica cómo ajustar el volumen desde Discord (el bot no tiene volumen propio) |

Al buscar por nombre (`=play`, `=search` y el quiz) el bot consulta YouTube Music, así que encuentra la canción y no un video con el mismo nombre. Si YouTube Music falla o no encuentra nada, busca en YouTube normal.

Mientras hay un quiz en el servidor, los comandos de música no están disponibles (salvo `=volume`, que solo explica cómo ajustarlo).

El bot no tiene volumen propio: manda a Discord el Opus de YouTube sin procesarlo, porque cambiar el volumen obligaría a decodificar y volver a codificar el audio, y se oiría peor. Cada persona lo ajusta con clic derecho sobre el bot en el canal de voz → *Volumen de usuario*.

### Quiz musical

| Comando | Alias | Descripción |
|---------|-------|-------------|
| `=quiz <url_playlist> <canciones> [artist\|title\|both]` | `=mq`, `=musicquiz` | Inicia un quiz con una playlist de Spotify |

```
=quiz https://open.spotify.com/playlist/37i9dQZEVXbMDoHDwVN2tF 10 both
```

- Debes estar en un canal de voz. Solo puede haber un quiz activo por servidor.
- `canciones`: entre 1 y 30.
- Modo: `artist` (3 pts), `title` (2 pts) o `both` (por defecto, se pueden ganar ambos).
- Cada canción empieza en el 0:45 y hay 60 segundos para adivinar. Las respuestas se escriben en el chat; no importan mayúsculas, tildes ni comillas.
- Durante el quiz: `=stop` lo termina y `=vskip` vota para saltar la canción (requiere unanimidad).
- Al final se muestra la tabla de puntos.

### Hablarle en lenguaje natural

También puedes mencionar al bot y pedirle las cosas con tus palabras:

- `@bot pon Tusa de Karol G`
- `@bot salta esta`
- `@bot qué está sonando`
- `@bot pásame la letra`
- `@bot para la música`
- `@bot haz un quiz de 10 canciones con esta playlist <url de Spotify>`

Ejecuta los mismos comandos de arriba, con las mismas respuestas. Las frases comunes se entienden con reglas, gratis y al instante; solo las que no encajan se mandan a la IA (DeepSeek), y solo si configuraste `DEEPSEEK_API_KEY`. Durante un quiz no toca la música ni revela la canción: usa `=stop` o `=vskip`.

### Hablarle por voz (Alfonso)

Alfonso es un segundo bot (opcional) que escucha el canal de voz y le pasa las órdenes al bot de música. Hace falta porque la conexión de voz del bot de música no puede recibir audio.

1. Desde un canal de voz, escribe `@Alfonso entra` (cualquier mención a Alfonso sirve). Entra a tu canal y publica un mensaje con dos botones.
2. Quien quiera que lo escuche toca **🎙️ Escúchame**. **A los demás no los escucha**: su voz no se procesa ni sale del bot. **🔇 Ya no** deja de escucharte al instante. Vale hasta que Alfonso salga del canal o tú te salgas; al volver hay que tocarlo otra vez.
3. Di la orden con su nombre: `ey alfonso, pon Sanka de Ryan Castro`, `bueno, ey alfonso, salta`, `pausa, Alfonso`. Alfonso escribe lo que entendió y el bot de música responde igual que con la mención.

- Entiende lo mismo que la mención, menos el quiz (no se puede dictar la URL de la playlist): el quiz se pide por texto.
- Durante un quiz no procesa voz.
- Para que escriba bien los nombres, aprende los artistas y canciones que suenan en el servidor.
- Sale solo cuando no queda nadie en el canal. Al reiniciar el bot hay que volver a mencionarlo.
- **Privacidad**: no guarda audio ni texto, y los logs nunca incluyen lo que se dijo. La voz de quien tocó *Escúchame* se envía a [Groq](https://groq.com/) (Whisper) para transcribirla.
- **Gasto**: hay topes diarios de audio transcrito (por persona y total). Con el plan gratis de Groq cuesta $0; si se pasa del límite por minuto, esas frases se pierden y Alfonso lo avisa.

### Info

| Comando | Alias | Descripción |
|---------|-------|-------------|
| `=help [comando]` | `=h` | Lista los comandos o detalla uno |
| `=ping` | — | Latencia del bot |
| `=debug` | — | Ping, servidores, RAM, uptime y estado de la cola |

## Requisitos

- Node.js 22 o superior
- Una aplicación de [Discord](https://discord.com/developers/applications) con el intent **Message Content** activado
- Opcional: una aplicación de [Spotify](https://developer.spotify.com/dashboard) (Client ID y Secret), solo para `=play` con enlaces de Spotify
- Opcional: una API key de [DeepSeek](https://platform.deepseek.com/), solo para las menciones que las reglas no entienden
- Opcional: para las órdenes por voz, una segunda aplicación de Discord (Alfonso) y una API key de [Groq](https://console.groq.com/)

yt-dlp y FFmpeg **no** hace falta instalarlos aparte: vienen con `youtube-dl-exec` y `ffmpeg-static` al hacer `npm install`.

## Configuración

Crea un archivo `.env` en la raíz:

```env
# Obligatoria
DISCORD_TOKEN=tu_token_de_discord

# Opcionales
PREFIX==

# Spotify: solo para `=play` con enlaces de Spotify (hacen falta las dos).
# Sin ellas el bot arranca igual y el quiz funciona (lee las playlists sin credenciales).
SPOTIFY_CLIENT_ID=tu_client_id
SPOTIFY_CLIENT_SECRET=tu_client_secret

# IA (DeepSeek) para las frases que las reglas no entienden al mencionar al bot.
# Sin ella las menciones entienden las frases comunes y los comandos con prefijo funcionan igual.
DEEPSEEK_API_KEY=

# Cookies de YouTube en base64 (ver abajo)
YOUTUBE_COOKIES_B64=

# Alfonso (órdenes por voz). Sin ALFONSO_TOKEN no se conecta y el bot de música funciona igual.
# Con token pero sin GROQ_API_KEY se conecta y responde que la voz no está configurada.
ALFONSO_TOKEN=
GROQ_API_KEY=
# Topes diarios, en minutos de lo que cobra Groq (mínimo 10 s por frase). Por defecto 30 y 180.
ALFONSO_TOPE_USUARIO_MIN=
ALFONSO_TOPE_GLOBAL_MIN=
```

El bot no arranca si falta `DISCORD_TOKEN`.

### Crear a Alfonso

1. En el [Developer Portal](https://discord.com/developers/applications), crea otra aplicación (p. ej. *Alfonso*) y en **Bot** copia el token en `ALFONSO_TOKEN`. No necesita intents privilegiados.
2. En **OAuth2 → URL Generator** marca el scope `bot` y los permisos **View Channels**, **Send Messages**, **Connect** y **Speak**. Abre la URL e invítalo al servidor.
3. Crea una API key en [console.groq.com](https://console.groq.com/) y ponla en `GROQ_API_KEY`.

### Cookies de YouTube

YouTube suele bloquear streams desde IPs de servidores cloud. Para evitarlo, exporta tus cookies en formato Netscape y:

- **Local:** guárdalas como `cookies.txt` en la raíz del proyecto (está en `.gitignore`).
- **Cloud:** pásalas en base64 por variable de entorno; el bot crea `cookies.txt` al arrancar.

  ```bash
  base64 -w0 cookies.txt   # pega el resultado en YOUTUBE_COOKIES_B64
  ```

Si no hay cookies, el bot lo avisa en consola pero sigue funcionando.

## Instalación y ejecución

```bash
npm install
npm run build   # compila src/ → dist/
npm start
```

Desarrollo con recarga automática (recompila al cambiar cualquier `.ts`):

```bash
npm run dev
```

Pruebas (compila y corre los `*.test.ts` con el runner de Node):

```bash
npm test
```

## Deploy

### Docker

```bash
docker build -t coipia-albeiro .
docker run --env-file .env coipia-albeiro
```

La imagen es multi-stage: no lleva devDependencies, herramientas de compilación ni secretos, y corre sin root. Actualiza yt-dlp a la última versión en el build, porque YouTube rompe versiones viejas con frecuencia: si la música deja de sonar, reconstruir la imagen suele arreglarlo.

### Railway / Heroku

En Railway el bot se construye con el `Dockerfile` (lo detecta solo al estar en la raíz). En plataformas sin Docker, como Heroku, el `Procfile` define el proceso como worker (`node dist/index.js`). En ambos casos configura las variables de entorno en el dashboard del proveedor.

### CI

GitHub Actions ([.github/workflows/ci.yml](.github/workflows/ci.yml)) instala dependencias, compila y corre los tests en cada push o PR a `master`/`main`.

## Estructura

```
src/
├── index.ts          # Arranque: cliente, player, extractores y carga de comandos/eventos
├── config/           # Lectura y validación de variables de entorno
├── commands/         # Un archivo por comando, agrupados por categoría (info, music, quiz)
├── events/           # Eventos de Discord (messageCreate, clientReady)
├── player/           # Eventos de discord-player (playerStart, emptyQueue, ...)
├── quiz/             # Lógica del quiz musical y comparación de respuestas
├── ai/               # Menciones en lenguaje natural: reglas + DeepSeek
├── voice/            # Alfonso: escucha la voz, transcribe con Groq y pasa las órdenes
├── services/         # Lectura de playlists de Spotify y búsqueda en YouTube Music
├── streamer.ts       # Streaming de YouTube con yt-dlp + precarga
├── utils/            # Utilidades compartidas (envíos seguros, letras, resultados de YouTube Music)
└── types/            # Tipos compartidos (Command, BotClient, ...)
```

Los comandos y eventos se cargan automáticamente desde sus carpetas. Para añadir un comando, crea un `.ts` en `src/commands/<categoría>/` que exporte un objeto `Command` con `module.exports` (ver [src/types/index.ts](src/types/index.ts)).

## Stack

- [Discord.js v14](https://discord.js.org/)
- [discord-player v7](https://discord-player.js.org/) + [discord-player-youtubei](https://github.com/retrouser955/discord-player-youtubei) (búsqueda en YouTube y YouTube Music)
- [youtube-dl-exec](https://github.com/microlinkhq/youtube-dl-exec) (yt-dlp) + [ffmpeg-static](https://github.com/eugeneware/ffmpeg-static)
- [spotify-url-info](https://github.com/microlinkhq/spotify-url-info) para leer las playlists del quiz sin credenciales
- [@discordjs/voice](https://github.com/discordjs/discord.js/tree/main/packages/voice) + [@snazzah/davey](https://github.com/Snazzah/davey) (cifrado DAVE) para que Alfonso reciba audio
- [DeepSeek](https://platform.deepseek.com/) (menciones) y [Groq](https://groq.com/) Whisper (voz), por `fetch` sin SDK
- TypeScript + Node.js 22
