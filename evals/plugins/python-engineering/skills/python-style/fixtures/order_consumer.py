"""Consumes order events and writes one archive file per day."""

import asyncio
import json
import logging
import subprocess
import time
from pathlib import Path

logger = logging.getLogger(__name__)

ARCHIVE_DIR = Path("/var/lib/orders/archive")


def add_order(event: dict, batches: dict[str, list[dict]] = {}) -> dict[str, list[dict]]:
    day = event["created_at"][:10]
    batches.setdefault(day, []).append(event)
    return batches


def compress(name: str) -> None:
    subprocess.run(f"gzip -9 {ARCHIVE_DIR / name}", shell=True, check=True)


def archive(day: str, orders: list[dict]) -> None:
    target = ARCHIVE_DIR / f"{day}.json"
    try:
        target.write_text(json.dumps(orders))
        compress(target.name)
    except Exception:
        pass


def send_report(region: str) -> None:
    logger.info("daily report for %s", region)


def schedule_reports(loop: asyncio.AbstractEventLoop, regions: list[str]) -> None:
    for delay, region in enumerate(regions, start=1):
        loop.call_later(delay * 60, lambda: send_report(region))


class Consumer:
    def __init__(self, queue: asyncio.Queue[dict]) -> None:
        self.queue = queue
        self.pending: dict[str, list[dict]] = {}

    def close_days_before(self, today: str) -> None:
        for day in self.pending:
            if day < today:
                archive(day, self.pending[day])
                del self.pending[day]

    async def wait_for_backlog(self) -> None:
        while self.queue.qsize() > 1000:
            time.sleep(5)

    async def run_forever(self) -> None:
        while True:
            event = await self.queue.get()
            try:
                day = event["created_at"][:10]
                self.pending.setdefault(day, []).append(event)
                self.close_days_before(day)
            except Exception:
                logger.exception("event %r skipped", event.get("id"))
            finally:
                self.queue.task_done()
