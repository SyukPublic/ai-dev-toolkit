/**
 * Vitest's own default reporter, but a print while test files are being loaded does not end `vitest list`.
 *
 * Vitest 2.1.9 calls `onInit` of the reporters for `run` and not for `list`, so there the default reporter has no
 * context. The first console.log of a file that loads then becomes an unhandled rejection: exit code 1, no list, and if
 * that file fails to load as well, its own error is never shown. Without a context the text goes to stderr here, so it
 * mixes neither with the list nor with its JSON. With one, which is every `vitest run`, nothing is different.
 *
 * When this can go: once the installed Vitest survives such a print by itself. The control "a print on load" in
 * vitest-list.test.ts fails then; delete this file and put "default" back in vitest.config.ts.
 */

import type { UserConsoleLog } from "vitest";
import { DefaultReporter } from "vitest/reporters";

export default class extends DefaultReporter {
  override onUserConsoleLog(log: UserConsoleLog): void {
    if (this.ctx) super.onUserConsoleLog(log);
    else process.stderr.write(log.content);
  }
}
