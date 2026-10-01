export const START_MESSAGE = `Играй в игры или создай свою.

Нажми 🎮 Games — каталог.

Чтобы создать игру — просто напиши, что хочешь сделать.`;

export function gameReadyMessage(title?: string): string {
  return title ? `Игра «${title}» готова к запуску.` : "Игра готова к запуску.";
}

export function publishTitlePromptMessage(): string {
  return "Как назвать игру? (до 64 символов)";
}

export function publishTitleEmptyMessage(): string {
  return "Введите непустое название.";
}

export function publishedMessage(title: string, shareUrl: string): string {
  return `Опубликовано.\n\n«${title}»\n\nПоделиться: ${shareUrl}`;
}

export function outOfCreditsMessage(): string {
  return "Нужно пополнить Agent Credits.";
}

export function workingMessage(): string {
  return "Создаю игру… Это может занять минуту.";
}
