"""Sends alert mails for failed jobs."""

lazy import smtplib
from dataclasses import dataclass
from itertools import batched
from string.templatelib import Interpolation, Template
from typing import override
from warnings import deprecated

type Recipients = list[str]

LIMITS = frozendict(per_minute=30, per_hour=500)


@dataclass(frozen=True)
class Alert:
    job: str
    reason: str
    escalation: Escalation | None = None


@dataclass(frozen=True)
class Escalation:
    after_minutes: int
    to: str


class Channel[T]:
    def send(self, message: T, recipients: Recipients) -> None:
        raise NotImplementedError


class MailChannel(Channel[str]):
    def __init__(self, host: str) -> None:
        self.host = host

    @override
    def send(self, message: str, recipients: Recipients) -> None:
        try:
            with smtplib.SMTP(self.host, timeout=10) as smtp:
                smtp.sendmail("alerts@example.org", recipients, message)
        except ConnectionRefusedError, TimeoutError:
            raise RuntimeError(f"mail server {self.host} is unreachable") from None


def to_text(template: Template) -> str:
    return "".join(
        str(part.value) if isinstance(part, Interpolation) else part for part in template
    )


@deprecated("use send_batches()")
def send_all(channel: MailChannel, alerts: list[Alert], recipients: Recipients) -> None:
    for alert in alerts:
        channel.send(to_text(t"Job {alert.job} failed: {alert.reason}"), recipients)


def send_batches(channel: MailChannel, alerts: list[Alert], recipients: Recipients) -> None:
    for chunk in batched(alerts, LIMITS["per_minute"]):
        lines = [f"{alert.job}: {alert.reason}" for alert in chunk]
        channel.send(f"{len(chunk)} jobs failed:\n{"\n".join(lines)}", recipients)
