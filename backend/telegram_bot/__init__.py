"""TruthLens Telegram Bot package — full interactive portal over Telegram."""

from telegram_bot.runner import (
    BOT_NAME,
    bot_status,
    maybe_start_telegram_bot,
    run_polling_blocking,
    stop_telegram_bot,
    telegram_router,
)

__all__ = [
    "BOT_NAME",
    "bot_status",
    "maybe_start_telegram_bot",
    "run_polling_blocking",
    "stop_telegram_bot",
    "telegram_router",
]
