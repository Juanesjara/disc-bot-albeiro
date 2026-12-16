import { Message } from 'discord.js';
import { BotClient, Command } from '../../types';

// El bot manda el Opus de YouTube a Discord sin procesarlo (ver src/streamer.ts):
// cambiar el volumen obligaría a decodificar y re-codificar, y se oye peor.
// Se mantiene el comando (y la regla/herramienta de la IA) para explicar cómo hacerlo.
const command: Command = {
    name: 'volume',
    aliases: ['vol'],
    description: 'Explica cómo bajar o subir el volumen del bot',
    usage: 'volume',
    category: 'Music',
    execute(client: BotClient, message: Message) {
        const name = client.user?.username ?? 'el bot';
        return message.channel.send(
            `:information_source: Para que suene mejor, mando el audio tal cual sale de YouTube y no tengo volumen propio. `
            + `Cada uno lo ajusta en Discord: clic derecho sobre **${name}** en el canal de voz → *Volumen de usuario*.`,
        );
    },
};

module.exports = command;
