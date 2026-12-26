# 0004. The main lcore does not pause

Status: accepted, 2026-12-12

## Context
The main lcore has a core of its own.

## Decision
The forwarding loop polls port 0 without a pause instruction and without a sleep when there is
nothing to receive.

## Consequences
The core is always busy. That is accepted for this application.
