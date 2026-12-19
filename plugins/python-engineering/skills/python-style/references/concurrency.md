# Concurrency: asyncio, threads, processes

Every example except the blocks that start with `# BAD` is checked as a file of its own under `tests/`:
it runs with assertions on under Python 3.12 and 3.15 and passes `mypy --strict` and ruff with the
configuration in [tooling.md](tooling.md), whose `tests/**` entry turns off `D` and `S101`. The
examples leave out docstrings to stay short; library code follows the docstring rules.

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
  loop with `asyncio.get_running_loop()`. Since 3.14 `asyncio.get_event_loop()` raises
  `RuntimeError` when no current loop has been set.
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

- **A task you start alone must be kept, and its result read.** The loop holds only a weak reference to
  a task: one that nobody references can be garbage-collected before it ends, and its exception is never
  seen. Tasks that belong to one piece of work go into that work's `TaskGroup`, which does both. A task
  that outlives the call that started it needs an owner that keeps it, reads its result when it ends,
  and waits for the rest when it closes:

```python
import asyncio


class Flusher:
    def __init__(self) -> None:
        self._tasks: set[asyncio.Task[None]] = set()
        self._errors: list[BaseException] = []
        self._closed = False

    def start(self) -> None:
        if self._closed:
            raise RuntimeError("the flusher is closed")
        task = asyncio.create_task(self._flush())
        self._tasks.add(task)
        task.add_done_callback(self._finished)

    def _finished(self, task: asyncio.Task[None]) -> None:
        self._tasks.discard(task)
        if task.cancelled():
            return
        error = task.exception()  # retrieving it also stops the loop's warning
        if error is not None:
            self._errors.append(error)

    async def _flush(self) -> None:
        await asyncio.sleep(0)

    async def close(self) -> None:
        self._closed = True
        if self._tasks:
            await asyncio.wait(self._tasks)
        if self._errors:
            errors, self._errors = self._errors, []
            raise BaseExceptionGroup("flushes failed", errors)


async def main() -> None:
    flusher = Flusher()
    flusher.start()
    await flusher.close()


asyncio.run(main())
```

The callback is what keeps a failure: a task that ends before `close()` has already left the set, and
`gather` over the set would not see it. A service that runs for days reports each failure from the
callback as it happens (`logger.error("flush failed", exc_info=error)`) instead of collecting them
until `close()`.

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
    futures = [pool.submit(counter.add, 1) for _ in range(1000)]
for future in futures:
    future.result()  # raises the exception of a call that failed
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
- An exception raised in a worker comes back pickled, and the parent rebuilds it by calling its class
  with `args`. An exception class of your own must survive that (see "Exception classes" in
  [errors-and-resources.md](errors-and-resources.md)), and carries only data that may cross over.
- Processes pay for copying their arguments. Send the work, not the data: a path or an ID, not a large
  object.
