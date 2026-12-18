# Concurrency: asyncio, threads, processes

Every example runs on Python 3.12 and 3.15 and passes `mypy --strict` and the ruff configuration in
[tooling.md](tooling.md), except the blocks that start with `# BAD`.

## Contents

- [Choosing](#choosing)
- [asyncio](#asyncio)
- [Threads](#threads)
- [Processes](#processes)

## Choosing

| Work | Tool |
| --- | --- |
| Many waits on the network, in a program that is already async | `asyncio` |
| A blocking library called from async code | `asyncio.to_thread()` |
| A few blocking calls in parallel, in sync code | `concurrent.futures.ThreadPoolExecutor` |
| CPU-bound work in pure Python | `concurrent.futures.ProcessPoolExecutor` |

Do not turn a synchronous program into an async one to speed up one loop; a thread pool does that.

## asyncio

- **One event loop, started once**: `asyncio.run(main())` at the entry of the program. Inside, get the
  loop with `asyncio.get_running_loop()`. `asyncio.get_event_loop()` without a running loop raises
  `RuntimeError` since 3.14.
- **Nothing in a coroutine blocks.** `time.sleep`, `requests`, a synchronous database driver,
  `open().read()` of a large file or a CPU-heavy loop stop every other task. Await the async
  version, or move the call to a thread:

```python
# BAD: the whole loop sleeps, and the queue this waits for is never drained
import asyncio
import time


async def wait_for_backlog(queue: asyncio.Queue[str]) -> None:
    while queue.qsize() > 1000:
        time.sleep(5)
```

A bounded queue does the waiting: `put()` suspends while the queue is full, and the CPU work runs in a
thread.

```python
import asyncio
import hashlib


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


async def consume(queue: asyncio.Queue[bytes], digests: list[str]) -> None:
    while True:
        item = await queue.get()
        digests.append(await asyncio.to_thread(digest, item))
        queue.task_done()


async def main(items: list[bytes]) -> list[str]:
    queue: asyncio.Queue[bytes] = asyncio.Queue(maxsize=1000)
    digests: list[str] = []
    async with asyncio.TaskGroup() as group:
        consumer = group.create_task(consume(queue, digests))
        for item in items:
            await queue.put(item)
        await queue.join()
        consumer.cancel()
    return digests


assert len(asyncio.run(main([b"a", b"b"]))) == 2
```

- **Structured tasks.** `asyncio.TaskGroup` (3.11) waits for all its tasks, and when one fails it
  cancels the rest and raises an `ExceptionGroup`:

```python
import asyncio


async def fetch(name: str) -> int:
    await asyncio.sleep(0)
    return len(name)


async def fetch_all(names: list[str]) -> dict[str, int]:
    async with asyncio.TaskGroup() as group:
        tasks = {name: group.create_task(fetch(name)) for name in names}
    return {name: task.result() for name, task in tasks.items()}


assert asyncio.run(fetch_all(["eu", "us-east"])) == {"eu": 2, "us-east": 7}
```

- **A task you start alone must be kept.** The loop holds only a weak reference to a task: one that
  nobody references can be garbage-collected before it ends, and its exception is never seen. Keep it,
  and await it or collect its result:

```python
import asyncio


class Flusher:
    def __init__(self) -> None:
        self._tasks: set[asyncio.Task[None]] = set()

    def start(self) -> None:
        task = asyncio.create_task(self._flush())
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)

    async def _flush(self) -> None:
        await asyncio.sleep(0)

    async def close(self) -> None:
        await asyncio.gather(*self._tasks)


async def main() -> None:
    flusher = Flusher()
    flusher.start()
    await flusher.close()


asyncio.run(main())
```

- **Cancellation is an exception, `asyncio.CancelledError`.** Clean up in `finally` or `async with` and
  let it pass. An `except BaseException` or `except asyncio.CancelledError` that does not re-raise makes
  the task impossible to stop. `except Exception` does not catch it.
- **Timeouts** with `async with asyncio.timeout(seconds):` (3.11), around the whole operation.
- Limit parallel calls to one service with an `asyncio.Semaphore`, not by starting fewer tasks by hand.
- A coroutine that is never awaited does nothing; Python only warns about it at garbage collection.
- An async function that never awaits is a plain function in disguise; make it one, unless an
  interface requires a coroutine.

## Threads

- Start them through an executor in a `with`, which waits for them:

```python
import concurrent.futures
import threading


class Counter:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._value = 0

    def add(self, amount: int) -> None:
        with self._lock:
            self._value += amount

    @property
    def value(self) -> int:
        with self._lock:
            return self._value


counter = Counter()
with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
    for _ in range(1000):
        pool.submit(counter.add, 1)
assert counter.value == 1000
```

- **Data that two threads use is changed under one lock, everywhere**, and the lock lives next to the
  data, in the same class. `x += 1` is not atomic, and the GIL does not make it so: free-threaded builds
  (supported since 3.14) run Python code in parallel.
- Prefer passing data through a `queue.Queue` to sharing it.
- Hold a lock for as short a time as possible: no I/O, no callbacks, no waiting under it.
- A future's exception surfaces only when you call `result()`. Collect the results, or the error is
  lost.
- A thread is stopped by asking: a `threading.Event` it checks. Daemon threads are killed at exit
  without cleanup; use them only for work that may be lost.

## Processes

- `ProcessPoolExecutor` in a `with`, created inside `main()` under `if __name__ == "__main__":`.
  Since 3.14 Linux starts workers with `forkserver`, and macOS and Windows with `spawn`: a worker does
  not inherit what the parent set up at runtime, so everything it needs is passed as an argument and
  must be picklable.
- A function given to a worker is defined at module level; a lambda or a nested function cannot be
  pickled.
- Processes pay for copying their arguments. Send the work, not the data: a path or an ID, not a large
  object.
