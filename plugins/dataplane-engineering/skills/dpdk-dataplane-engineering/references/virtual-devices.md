# Virtual devices: what a run without a NIC shows

Read this before you write or judge a check that runs on `net_pcap`, `net_ring` or `net_null`, with
testpmd or with the application. What such a test should cover is in datapath-code.md, "Functional
checks without a NIC".

Every statement below carries its kind:

- **API**: DPDK documents it.
- **measured**: run on 2026-12-24 with 25.11.4 and 26.11.0 on x86-64 Linux, `--no-huge --no-pci`, one queue,
  capture files (`rx_pcap=`, `tx_pcap=`), a pool of `RTE_MBUF_DEFAULT_BUF_SIZE` buffers. `tests/run.sh`
  repeats most of it.
- **source**: read in the driver or in testpmd of those releases, not run.

None of it carries over to a physical NIC, to another PMD or to a release not named here.

## What a result is evidence of

| What ran | It shows | It does not show |
| --- | --- | --- |
| testpmd on virtual devices | EAL starts here, these vdevs exist, the frames of this capture pass through the PMD | anything about the application: no functional criterion closes with it |
| the application on virtual devices | what the application does with these frames: bytes, order, drops, accounting, stop | rates, offloads, RSS, link events, a NIC's counters |

## The check, step by step

1. **An output directory of its own for every run.** A run that EAL refuses at the start leaves the
   previous `tx_pcap=` file byte for byte (measured), and it still looks like a result.
2. **Ports by name, not by count or exit code.** EAL and testpmd go on without a vdev whose probe failed.
   With two pcap ports and the input of the first one missing, testpmd exits 0, and the port that is
   left forwards its own input to itself: the output file has frames in it, the wrong ones (measured).
3. **The input is complete.** `net_pcap` delivers the captured bytes (`caplen`) as the whole frame: 60
   bytes captured of 1000 arrive as a 60-byte frame, without an error (measured). Compare `caplen` with
   the original length of each record first (`frames` below refuses such a file). A file cut inside a
   record gives the frames before the cut and then counts `ierrors` (measured).
4. **Count what came in**: `ipackets` equals the records of the input; `ierrors` and `rx_nombuf` are 0.
   After the last record `rx_burst` returns 0, as it does on an idle port: decide the end by the number
   of frames. 26.11 has `eof=1`, which takes the link down (measured).
5. **Compare the frames that left**, number, order and bytes, with the expected ones, and give every
   input frame a content of its own (source and number), or a wrong order cannot be seen. An existing
   file proves nothing: 24 bytes are the header of an empty capture, and a capture that cannot be read
   to its end is no verdict, neither a pass nor a difference. After a testpmd run the first cause to look
   at is a missing `--no-flush-rx`: testpmd threw the input away before it forwarded anything (below).
6. **Copy the output before a port is started again.** `rte_eth_dev_start()` opens `tx_pcap=` anew and
   empties it. A stop alone and the end of the program keep every frame (measured).

```c vdev_port
#include <rte_ethdev.h>

/* rte_eal_init() succeeds without a vdev whose probe failed: ask for the port by its name. */
static int
vdev_port(const char *name, uint16_t *port)
{
	return rte_eth_dev_get_port_by_name(name, port); /* -ENODEV: it was not created */
}

/* Configure once, with every queue the test will need; scatter only where the device offers it. */
static int
vdev_configure(uint16_t port, uint16_t nb_rxq, uint16_t nb_txq)
{
	struct rte_eth_conf conf = { 0 };
	struct rte_eth_dev_info info;
	int rc = rte_eth_dev_info_get(port, &info);

	if (rc != 0)
		return rc;
	conf.rxmode.offloads = info.rx_offload_capa & RTE_ETH_RX_OFFLOAD_SCATTER;
	return rte_eth_dev_configure(port, nb_rxq, nb_txq, &conf);
}
```

## testpmd

- **testpmd is not the application.** A criterion about the application ("forwards every frame unchanged")
  stays open after the best testpmd run, whatever the script compares: run the same check with the
  application.
- **`--no-flush-rx` with a capture file, always.** testpmd reads and discards what the RX queues hold
  when forwarding starts (API). DPDK's guide speaks of the first 512 packets; all 5000 frames of a
  capture were gone on both releases, and with the option all 5000 arrived (measured): the loop ends when
  the queue is empty or after a second (source).
- **The exit code is no verdict.** 0 came back with every frame flushed and with a port missing. A port
  that could not be configured ended a run without `-i` with 1, an interactive one (`-i`) with 0
  (measured, 25.11.4). Judge by the ports, the counters and the output. A script sees the ports in the
  output: one statistics block for each port that exists, with the port's number.
- **A script that only gains the option still passes wrongly.** Replace its verdict too, with
  `testpmd_run` below, whole: both ports exist, and the sequence of frames is the expected one. An exit
  code, a file size, a count or a set of frames also passes with frames that are changed, in another
  order or from the other port.
- **`sleep 3` in it is a known limit of the example.** The newline ends forwarding, whether or not the
  frames are through: sent at once, it left 64 (25.11.4) and 5664 (26.11.0) of a million frames in the
  output, with exit code 0; after 3 seconds all of them were there (measured). On a slow host or with a
  large capture the answer can be 1 with nothing wrong: a false FAIL, not a false PASS. An acceptance
  procedure waits for the condition that ends the run (the expected number of frames in the output),
  with a time limit. For the procedure itself (its verdicts, its runs, clean-up, proof that it can fail)
  use `verification-engineering:check-procedures`, if it is installed.

```sh testpmd_run
# testpmd_run <new directory>: port 0 receives in.pcap, port 1 sends to <directory>/out.pcap.
# 0: the frames that left are those of in.pcap: number, order and every byte.
# 1: both captures are sound, and the frames differ.
# 2: no verdict, and stderr says why: testpmd failed or hung, a port was not created, or a capture is
#    damaged, of another format, holds partly captured frames, or (in.pcap) holds none.
testpmd_run() {
	frames in.pcap > "$1/want" || return 2
	[ -s "$1/want" ] || { echo "in.pcap: no frames to compare" >&2; return 2; }
	( sleep 3; echo ) | timeout 60 "${TESTPMD:-dpdk-testpmd}" -l 0,1 --no-huge -m 512 --no-pci --no-shconf \
		--vdev "net_pcap0,rx_pcap=in.pcap,tx_pcap=$1/back.pcap" \
		--vdev "net_pcap1,rx_pcap=other.pcap,tx_pcap=$1/out.pcap" \
		-- --forward-mode=io --no-flush-rx --total-num-mbufs=4096 > "$1/log" 2>&1 ||
		{ echo "testpmd: exit code $?, see $1/log" >&2; return 2; }
	ports=$(sed -n 's/.*Forward statistics for port \([0-9]*\).*/\1/p' "$1/log" | sort -n | paste -s -d ' ' -)
	[ "$ports" = "0 1" ] ||
		{ echo "testpmd: statistics for port ${ports:-(none)}, not for 0 and 1, see $1/log" >&2; return 2; }
	frames "$1/out.pcap" tx_pcap > "$1/got" || return 2
	cmp -s "$1/want" "$1/got"
	case $? in 0) return 0 ;; 1) return 1 ;; *) echo "cmp failed" >&2; return 2 ;; esac
}
# frames <capture> [tx_pcap]: one line of hex for each frame, without the time stamps. It reads classic
# pcap files of Ethernet frames, either byte order, and fails on anything else and on a frame that is not
# whole. tx_pcap: net_pcap wrote the file, so a snapshot length of 0 is let through (see net_pcap below).
frames() {
	python3 -c 'import struct, sys
ORDER = {"d4c3b2a1": "<", "4d3cb2a1": "<", "a1b2c3d4": ">", "a1b23c4d": ">"}  # micro- and nanoseconds
def need(ok, why):
    if not ok:
        sys.exit(f"{sys.argv[1]}: {why}")
with open(sys.argv[1], "rb") as f:
    head = f.read(24)
    order = ORDER.get(head[:4].hex())
    need(len(head) == 24 and order, "not a classic pcap file")
    major, minor, _, _, snaplen, link = struct.unpack(order + "HHiIII", head[4:])
    need((major, minor, link) == (2, 4, 1), f"version {major}.{minor}, link type {link}: not supported")
    need(snaplen > 0 or sys.argv[2:] == ["tx_pcap"], "snapshot length 0, which the format forbids")
    for record in iter(lambda: f.read(16), b""):
        need(len(record) == 16, "cut inside a record header")
        _, _, size, original = struct.unpack(order + "IIII", record)
        need(size == original, f"{size} bytes captured of {original}")
        need(14 <= size <= 262144, f"a frame of {size} bytes")  # 262144: the most libpcap accepts
        need(snaplen == 0 or size <= snaplen, f"a frame of {size} bytes, snapshot length {snaplen}")
        frame = f.read(size)
        need(len(frame) == size, f"cut inside a frame: {len(frame)} bytes of {size}")
        print(frame.hex())' "$@"
}
```

- With `--txq=0`, the `show` commands log `Invalid Tx queue_id=0` (measured): the display asks for a
  queue that does not exist, no packet is affected.
- `set verbose 1` prints a software packet type for a frame with TPID 0x9100 as `L2_ETHER`, on both
  (measured). Decide VLAN questions from the bytes.

## net_pcap

| Behaviour | 25.11.4 | 26.11.0 |
| --- | --- | --- |
| A frame larger than one mbuf's data room, no offload requested | split into segments | dropped and counted in `ierrors`; the next frame arrives |
| `RTE_ETH_RX_OFFLOAD_SCATTER` | not offered: `rte_eth_dev_configure()` returns `-EINVAL` | offered (not with `infinite_rx=1`: source); the frame arrives in segments |
| MTU above the data room, no scatter | accepted | `rte_eth_rx_queue_setup()` returns `-EINVAL` |
| RX timestamp in the mbuf | on every frame, in microseconds (unit: source) | only with `RTE_ETH_RX_OFFLOAD_TIMESTAMP`, in nanoseconds (unit: API) |
| `max_rx_queues`, `max_tx_queues` in `dev_info` | the number configured now | the same |
| Snapshot length (SnapLen) in the header of the `tx_pcap=` file | 65535 | 0, with and without `snaplen=` |

Measured, except where the cell says otherwise. The first three rows changed with one commit, [net/pcap:
add Rx scatter offload](https://github.com/DPDK/dpdk/commit/f28abe77f516da24371905dc5ca2ba49369a1e73),
which v26.07 contains and v26.03 does not (source; 26.07 itself was not run). No release note names them;
the notes of 26.07 name the nanoseconds, `eof` and `snaplen`.

- **How many segments** depends on the pool: 9018 bytes over 2048 bytes of data room are 5. Assert
  `pkt_len` and the bytes; assert `nb_segs` only against the room of the pool the test creates.
- **SnapLen 0 is a defect of the file, not a way to say "no limit".** The PCAP format forbids it. libpcap
  reads such a file all the same, with its fallback for Ethernet, 262144 (source: 1.10.4). `testpmd_run`
  makes the same exception for the file `net_pcap` wrote, and for no input: every other check stays. A
  match then says that the frames are the expected ones, not that the file's header conforms to the
  format.
- **The queue maximum moves.** After `rte_eth_dev_configure(port, 1, 0, ...)` the port reports
  `max_tx_queues` 0, and asking for one TX queue later gives `-EINVAL`. Configure once, with all the
  queues the test needs, or create the device anew. A port without `tx_pcap=` accepts a TX queue
  and drops what it is given (source).

## Counters

| Device | Packets | Bytes |
| --- | --- | --- |
| `net_ring` | counted | not filled: 0 whatever passed |
| `net_null`, `net_pcap` | counted | counted |

Measured on both releases. A zero in a counter the driver does not fill means "unknown": count the bytes in
the test, from `pkt_len`, and do not report the application's accounting as wrong because of it.

Sources: `drivers/net/pcap/pcap_ethdev.c`, `drivers/net/ring/rte_eth_ring.c` and `app/test-pmd/testpmd.c` of
v25.11 and v26.11; the testpmd User Guide (`--no-flush-rx`), the PCAP and ring driver guides; the release
notes of 25.11, 26.03, 26.07 and 26.11; the PCAP file format (draft-ietf-opsawg-pcap, "SnapLen"); libpcap
1.10.4, `savefile.c` and `pcap-common.c`.
