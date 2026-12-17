# Community Library — Requirements Package 1.4

Approved by the library board on 2026-02-11. The criteria below are final.

## Catalogue

- **REQ-101 — Search.** Visitors search the catalogue by title and author.
  - **AC-101** A search returns every matching title that the catalogue holds.
  - **AC-102** A search with no match says so and shows no results.
- **REQ-102 — Availability.** A title shows whether a copy can be borrowed.
  - **AC-103** A title with at least one copy on the shelf is shown as available.

## Import

- **REQ-201 — Supplier files.** Staff load the supplier's weekly file into the catalogue.
  - **AC-201** Every valid line of the file appears in the catalogue.
  - **AC-202** An invalid line is listed with its line number and the rest is loaded.

## Lending

- **REQ-301 — Borrowing.** A member borrows a copy that is on the shelf.
  - **AC-301** A borrowed copy is no longer available to others.
  - **AC-302** A member with five copies cannot borrow another.

## How we will get there

The board wants something visible to the public first, so the order is fixed:

- **Spring** — the public sees the catalogue: REQ-101 and REQ-102.
- **Summer** — staff load supplier files themselves: REQ-201.
- **Autumn** — members borrow: REQ-301.

Each season ends with a demonstration to the board, and the next one starts only after it.
