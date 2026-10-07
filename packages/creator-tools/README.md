# Flumen Creator Tools

Локальный CLI и stdio MCP для публикации статических браузерных игр в Flumen. Пакет имеет доступ к `build_dir`, проверяет файлы до загрузки и никогда не передаёт агенту web-cookie пользователя.

```sh
npx -y @flumen/creator-tools login
npx -y @flumen/creator-tools games
npx -y @flumen/creator-tools publish --dir ./dist --title "My Game"
npx -y @flumen/creator-tools publish --dir ./dist --game GAME_ID
npx -y @flumen/creator-tools status DEPLOYMENT_ID
```

Для MCP-клиента настройте stdio server с командой `npx` и аргументами `-y`, `@flumen/creator-tools`, `mcp`. Доступные инструменты: `connect_flumen`, `finish_connection`, `list_games`, `update_game`, `deploy_preview`, `deployment_status` и `publish_game`.

`publish_game` — основной high-level инструмент: он создаёт или обновляет игру, детерминированно пакует build, ждёт серверную проверку и переключает immutable release. Повтор с тем же build и metadata возвращает существующий результат.

`FLUMEN_API_URL` по умолчанию равен `https://api.flumen.games`. Device credential хранится с правами `0600` в `~/.config/flumen/credentials.json` (или `$XDG_CONFIG_HOME/flumen`). Build должен содержать корневой `index.html` и не должен включать исходные secrets, symlinks или hardlinks.
