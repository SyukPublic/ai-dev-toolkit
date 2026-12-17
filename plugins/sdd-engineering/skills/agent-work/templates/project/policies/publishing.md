# Publishing policy

Nothing leaves the working tree without approval. An approval covers one action, not the next one. This is
a starting point: the project owner edits it.

| Action | Who approves |
|---|---|
| Local commit | the person who asked for the work, after seeing the change |
| Push of a branch, pull request | the same person, separately |
| Merge, tag, release | the project owner |
| Force push, deleting a remote branch or tag | the project owner, every time |

**May enter Git:** source, tests, small synthetic test data, specifications, plans, this directory.

**Must not enter Git:** secrets, customer or production data, raw logs and captures, build products, local
settings, agent chat logs.
