# Execution policy

What an agent may do on its own. This is a starting point: the project owner edits it. Where it is
stricter than a tool's own rules, it wins; it never allows what the tool forbids.

| Without asking | Ask first | Never |
|---|---|---|
| Read the repository | Add, upgrade or remove a dependency | Change an agreed requirement |
| Edit files inside the assigned task | Install software, change system settings | Weaken or skip a check to make it pass |
| Build and test in the project's build directories | Use hardware, shared machines or paid services | Report a check that did not run as passed |
| Read public documentation | Send project data to an outside service | Print or store secrets |
| | Delete or overwrite files outside the task | Run database migrations on shared data |
