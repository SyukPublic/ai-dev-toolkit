# flowmirror

    flowmirror <EAL options> -- [--every N] [--interval SECONDS] [--counters FILE]

| Option | Meaning | Default |
|---|---|---|
| `--every N` | copy every Nth packet to port 2 | 100 |
| `--interval SECONDS` | print the counters every SECONDS, 1 to 3600 | 2 |
| `--counters FILE` | write the final counters to FILE when the application ends | not written |

`tools/check_counters.py FILE --out RESULT` checks whether the final counters balance.
