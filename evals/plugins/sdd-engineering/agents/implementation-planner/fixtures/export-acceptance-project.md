# The host project

### `AGENTS.md`

```markdown
# Meter export

Python 3.12, no third-party packages. Exporter in `meter/`, operator scripts in `scripts/` (Bash).

- Tests: `python -m pytest` (they live in `tests/`; the scripts are tested from there with subprocess)
- Shell scripts pass `shellcheck`.
```

### `meter/exporter.py` (excerpt)

```python
def main(argv: list[str] | None = None) -> int:
    """Exit codes: 0 export written, 2 wrong usage or a file problem, 3 the readings file was refused."""
    settings = load_settings(argv)  # command line over /etc/meter/exporter.toml over built-in defaults
    log.info("exporter started, feed %s", settings.feed_name)
    with start_status_socket(settings), Workers(settings.workers) as workers:
        return export(settings.readings, settings.out, workers, batch_size=settings.batch_size)
```

### `meter/meterctl.py` (excerpt)

```python
def show(status: dict[str, object]) -> None:
    """`meterctl show`: ask the running exporter over its status socket."""
    print(f"feed: {status['feed']}")
    print(f"workers: {status['workers']}")
```

### `scripts/accept.sh`

```bash
#!/usr/bin/env bash
mkdir -p /var/tmp/meter-accept
python -m meter.exporter --readings refs/readings.txt --out /var/tmp/meter-accept/export.json
if cmp -s refs/export.json /var/tmp/meter-accept/export.json; then
    echo PASS
else
    echo FAIL
fi
```

### `docs/acceptance.md`

```markdown
# Accepting an exporter build

1. Run `scripts/accept.sh`. It prints PASS.
2. The exporter runs with the feed name, batch size and workers of the test plan.
```
