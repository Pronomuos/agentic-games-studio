export const START_MESSAGE = `Играй в игры или создай свою.

Нажми 🎮 Games — каталог.

Чтобы создать игру — просто напиши, что хочешь сделать.`;

export function gameReadyMessage(): string {
  return "Готово.\n\nНазвание задаётся при публикации.";
}

export function publishTitlePromptMessage(): string {
  return "Как назвать игру? (до 64 символов)";
}

export function publishTitleEmptyMessage(): string {
  return "Введите непустое название.";
}

export function publishedMessage(title: string): string {
  return `Опубликовано.\n\n«${title}»`;
}

export function outOfCreditsMessage(): string {
  return "Нужно пополнить Agent Credits.";
}

export function paymentCatalogMessage(balance: number, debt: number): string {
  const debtLine = debt > 0 ? `\nДолг после возврата: ${debt}` : "";
  return `Баланс: ${balance} кредитов${debtLine}\n\nВыберите пакет. Один кредит равен одной Telegram Star.`;
}

export function workingMessage(): string {
  return "Создаю игру… Это может занять минуту.";
}
