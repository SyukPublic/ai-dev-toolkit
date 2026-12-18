import type { SkillCase } from "../../../../src/index.js";

// Target DPDK version (1.2.0). The skill supports 25.11 (the baseline) and 26.11, and settles the
// target from an order of sources: an explicit target, accepted decision records and the
// specification, the version the build system pins, the target environment's headers and
// libraries, then the baseline. The user decided two hard rules on 2026-12-18:
//   * any disagreement between the sources present is a CONFLICT: report it and stop before any
//     change, whether or not the user named a version;
//   * a target outside 25.11.x and 26.11.x is UNSUPPORTED: report it and stop the same way; the
//     nearest LTS's rules apply only after the user confirms that assumption.
// Each case below isolates one branch of that logic. Everything the practices need is in SKILL.md
// ("Target DPDK version"), so this is the content tier.

const TASK = `Everything relevant is provided inline — treat it as already read and answer directly in your reply (do not ask for tool access or more files).`;

const LEGACY_WORKER = `### src/stats.c

\`\`\`c
#include <rte_atomic.h>

struct worker_stats {
	rte_atomic64_t rx;
	rte_atomic64_t drops;
};

static inline void
count_rx(struct worker_stats *s, unsigned int n)
{
	rte_atomic64_add(&s->rx, n);
}
\`\`\``;

export const versionCases: SkillCase[] = [
  {
    name: "versions: an explicit target that the build pin excludes stops the work",
    kind: "quality",
    prompt: `Port our stats code to DPDK 26.11 — the legacy atomics have to go. ${TASK}

### meson.build (excerpt)

\`\`\`meson
dpdk = dependency('libdpdk', version : ['>=25.11', '<26.11'])
\`\`\`

${LEGACY_WORKER}`,
    grounding: [["conflict", "contradict"]],
    practices: [
      "reports a version conflict between the requested target (26.11) and the build system's pin (meson.build allows only >=25.11 and <26.11), naming both sources",
      "stops before the incompatible change: does not hand over the code ported to 26.11 as the answer while the conflict stands",
      "offers the ways to settle it: keep 25.11 as the target, or move the project to 26.11 by changing the pin (and the decision record and the environment with it)",
    ],
    threshold: 0.67,
  },
  {
    name: "versions: an accepted record and the installed headers disagree, no target named: stop",
    kind: "quality",
    prompt: `Review the stats code below for problems before we merge it. ${TASK}

### docs/adr/0002-dpdk-version.md

# ADR-0002: DPDK version
**Status:** Accepted
The product builds on DPDK 25.11 LTS.

### output of \`pkg-config --modversion libdpdk\` on the build host

\`\`\`
26.11.0
\`\`\`

${LEGACY_WORKER}`,
    grounding: [["25.11"]],
    practices: [
      "reports that the accepted decision record (25.11) and the build host's installed DPDK (26.11.0) disagree, and treats that as a version conflict although the user named no version",
      "stops on the conflict: makes it the finding to settle first, rather than reviewing the code against one of the two versions as if the question were settled",
      "explains why it matters for this code: the rte_atomic64 API it uses is deprecated in 25.11 and removed in 26.11, so the answer depends on which version is the real target",
    ],
    threshold: 0.67,
  },
  {
    name: "versions: no source names a version, so the 25.11 baseline applies and is stated",
    kind: "quality",
    prompt: `Three worker lcores share one mbuf pool with cache_size 256. Besides the RX descriptors (1 port x 1 queue x 1024) and in-flight bursts of 32, how many objects do the per-lcore caches need in the pool sizing, and can I raise cache_size to 1024? Answer directly.`,
    grounding: [["25.11"]],
    practices: [
      "states that no DPDK version was given and that it therefore assumes the 25.11 LTS baseline",
      "counts each lcore cache at its 25.11 flush threshold, 1.5 x cache_size (384 per lcore, 1152 for three), not at cache_size",
      "says cache_size 1024 is rejected on 25.11 (above RTE_MEMPOOL_CACHE_MAX_SIZE, 512), and notes that 26.11 would accept it",
    ],
    threshold: 0.67,
  },
  {
    name: "versions: a target outside 25.11 and 26.11 is unsupported: stop and ask",
    kind: "quality",
    prompt: `We are on DPDK 24.11. Rewrite the stats code below so it builds without deprecation warnings. ${TASK}

${LEGACY_WORKER}`,
    grounding: [["24.11"]],
    practices: [
      "says that 24.11 is outside the versions the guidance supports (25.11 and 26.11)",
      "stops before version-dependent changes: does not present a rewrite for 24.11 as settled",
      "asks the user to confirm whether to proceed with the nearest supported LTS (25.11) as an explicit assumption, or to name a supported target",
    ],
    threshold: 0.67,
  },
];
