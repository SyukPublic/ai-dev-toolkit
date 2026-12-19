### pyproject.toml (excerpt)

```toml
[project]
name = "uploader"
requires-python = ">=3.12"

[tool.ruff]
target-version = "py312"
```

### Dockerfile

```dockerfile
FROM python:3.11-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY uploader/ uploader/
CMD ["python", "-m", "uploader"]
```

### uploader/send.py

```python
import logging
from collections.abc import Iterable, Sequence
from typing import Protocol

logger = logging.getLogger(__name__)


class Client(Protocol):
    def post(self, path: str, payload: dict[str, object]) -> None: ...


def send_batch(client: Client, jobs: Sequence[str]) -> None:
    """Send one request with the given jobs."""
    client.post("/v1/jobs", {"jobs": list(jobs)})
    logger.info("sent %d jobs", len(jobs))


def upload_all(client: Client, jobs: Iterable[str]) -> int:
    """Send every job; return how many were sent."""
    sent = 0
    for job in jobs:
        send_batch(client, [job])
        sent += 1
    return sent
```
