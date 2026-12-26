# Spec: Comparison of two captures | Spec ID: SPEC-2026-12-15-capture-check | Status: approved
Supersedes: — | Superseded by: —

## Problem & context
CI compares the capture of a test run with a stored one. It needs a script whose exit code it can
trust and whose report it can publish.

## Goals / Non-goals
- Goal: `tools/capture_check.py EXPECTED ACTUAL --report FILE` for classic pcap files.
- Non-goal: pcapng, filters, a tolerance for reordered frames.

## Acceptance criteria (EARS)
- AC-1 [Event-driven] WHEN both captures hold the same frames in the same order, the script shall exit with 0.
- AC-2 [Event-driven] WHEN the captures differ, the script shall exit with 1, and the report shall have one line for each position at which they differ.
- AC-3 [Unwanted behavior] IF one of the files cannot be read, is not a classic pcap file or is cut off, THEN the script shall say so on stderr and exit with 2.
- AC-4 [Ubiquitous] The report file shall at any time be the complete report of one comparison: the new one replaces the previous one only when it is complete.
- AC-5 [Unwanted behavior] IF one capture has more frames than the other, THEN the script shall treat each additional frame as a difference.
- AC-6 [Ubiquitous] The comparison shall ignore the timestamps of the frames.
- AC-7 [Ubiquitous] The script shall run on Python 3.12 with the standard library only.

## Edge cases
- A test run that was killed while it wrote its capture: AC-3.
- CI publishes the report while a new comparison runs: AC-4.
