"""
Standalone launcher for the TruthLens Telegram Bot:

    cd backend
    python -m telegram_bot
"""

from __future__ import annotations

import logging
import sys

from dotenv import load_dotenv

load_dotenv()

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(name)s] %(levelname)s: %(message)s",
)


def main() -> int:
    # Wire full live pull & evidence hooks when run locally inside backend/
    hooks: dict = {}
    try:
        import main as api_main

        hooks = api_main.telegram_runtime_hooks()
    except Exception:
        hooks = {}

    from telegram_bot.runner import run_polling_blocking

    try:
        run_polling_blocking(**hooks)
    except KeyboardInterrupt:
        print("\nTruthLens Telegram Bot stopped.")
        return 0
    except RuntimeError as exc:
        print(f"[TruthLens Telegram Bot] {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
