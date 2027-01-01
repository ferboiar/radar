Recibir un mensaje cuando algo se sale de lo normal, sin tener que abrir Radar.
---
Está en **Ajustes, Protección, Avisos**.

![Los avisos y la conexión con Telegram](avisos.webp 1440x900)

Cada aviso se guarda al tocar su interruptor. Hasta que conectes Telegram no llegan a ningún sitio, y la página te lo recuerda.

## Crear el bot

1. En Telegram, abre [@BotFather](https://t.me/BotFather) y envía `/newbot`. Ponle un nombre y te dará un token.
2. Abre tu bot nuevo y pulsa **Iniciar**. Si quieres los avisos en un grupo, añade el bot al grupo y escribe algo en él.
3. En Radar, despliega **Configurar el bot**, pega el token y pulsa **Buscar mis chats**.
4. Elige el chat y guarda. Radar te pide su contraseña para confirmarlo.
5. Pulsa **Enviar mensaje de prueba**.

:::aviso
Quien tenga el token puede enviar mensajes como tu bot y leer lo que le escriban. Si se te escapa, pide otro a BotFather con `/revoke`.
:::

El token se guarda en tu servidor y no se vuelve a enseñar. Para cambiarlo o quitarlo, abre otra vez **Configurar el bot**.

## Qué avisos hay

| Aviso | Cuándo llega |
|---|---|
| Una entrada deja de dar señales | Pasa un tiempo sin registros. Otro mensaje avisa cuando vuelve |
| Pico de intentos | En 10 minutos llegan muchos más que la media del día. Uno cada 3 horas como máximo |
| Se abre un puerto nuevo | El router acepta desde Internet algo que antes no |
| Una lista que bloquea deja de actualizarse | Pasan 3 días, una semana o un mes, como elijas, sin poder descargar una [lista pública](/manual/bloqueos#listas-publicas) con la que estás bloqueando |
| Una copia de seguridad falla | Después de tres intentos, con el motivo. También si se hace a medias |
| Hay una versión nueva de Radar | Una sola vez por versión, si Radar las busca |
| Resumen semanal | Los lunes a las 9:00, con un apartado por entrada |

Cada mensaje empieza por **Radar** y dice de qué entrada viene. En el primero se elige qué entradas se vigilan y si se esperan 15, 30 o 60 minutos antes de avisar. En el segundo, cuánto es un pico: 3, 5 o 10 veces lo normal.

:::consejo El más útil
«Se abre un puerto nuevo» descubre lo que abren por su cuenta las consolas, las cámaras o las teles con UPnP. Déjalo activado.
:::
