#!/bin/sh
# What the reference's testpmd_run() (references/virtual-devices.md) answers about captures that match,
# differ or are damaged: 0, 1 or 2, and for 2 the reason. A stand-in writes the output instead of testpmd,
# so this needs python3 and no DPDK. run.sh sets TEST_WORK (an empty directory) and BLOCKS (the
# reference's blocks).
set -u
cd "${TEST_WORK:?}" || exit 2
. "${BLOCKS:?}/testpmd_run.sh"

# The stand-in puts the scenario's file `sent` where port 1 writes, reports the `ports`, and ends with `code`.
cat > stand-in <<'S'
#!/bin/sh
for a; do
	case "$a" in net_pcap1,*tx_pcap=*) [ -e sent ] && cp sent "${a##*tx_pcap=}" ;; esac
done
for p in $(cat ports); do echo "  ---------------------- Forward statistics for port $p  ----------------------"; done
exit "$(cat code)"
S
chmod +x stand-in
export TESTPMD="$PWD/stand-in"

python3 - <<'P' || exit 2
import os
import struct

def head(order="<", magic=0xA1B2C3D4, version=(2, 4), snaplen=262144, link=1):
    return struct.pack(order + "IHHiIII", magic, *version, 0, 0, snaplen, link)

def frame(source, number, size=60):  # its content names the source and the number
    eth = bytes.fromhex("020000000002" "020000000001" "88b5")
    return (eth + f"source {source} frame {number:06d}".encode()).ljust(size, b"\0")

def record(data, size=None, original=None, order="<"):
    size = len(data) if size is None else size
    return struct.pack(order + "IIII", 1, 0, size, size if original is None else original) + data

def capture(*frames, order="<", **kind):
    return head(order, **kind) + b"".join(record(f, order=order) for f in frames)

a1, a2, a3 = (frame("A", n) for n in (1, 2, 3))
three = capture(a1, a2, a3)
changed = a2[:-1] + b"\1"
partial = head() + record(a1, original=1000)
SCENARIOS = {  # name: (in.pcap, what port 1 wrote, testpmd's exit code, the answer, its reason)
    "same": (three, three, 0, 0, ""),
    "same-jumbo": (capture(a1, frame("A", 2, 9018)), capture(a1, frame("A", 2, 9018)), 0, 0, ""),
    "same-big-endian-ns": (capture(a1, a2, order=">", magic=0xA1B23C4D), capture(a1, a2), 0, 0, ""),
    "same-as-long-as-the-snaplen": (three, capture(a1, a2, a3, snaplen=60), 0, 0, ""),
    "same-snaplen-0-from-26.11": (three, capture(a1, a2, a3, magic=0xA1B23C4D, snaplen=0), 0, 0, ""),
    "no-frame-left": (three, capture(), 0, 1, ""),
    "one-frame-less": (three, capture(a1, a2), 0, 1, ""),
    "one-frame-more": (three, capture(a1, a2, a3, a3), 0, 1, ""),
    "three-of-another-source": (three, capture(*(frame("B", n) for n in (1, 2, 3))), 0, 1, ""),
    "three-in-another-order": (three, capture(a2, a1, a3), 0, 1, ""),
    "three-one-byte-changed": (three, capture(a1, changed, a3), 0, 1, ""),
    "three-one-shorter": (three, capture(a1, a2, a3[:-1]), 0, 1, ""),
    "in-captured-in-part": (partial, capture(a1), 0, 2, "in.pcap: 60 bytes captured of 1000"),
    "both-captured-in-part": (partial, partial, 0, 2, "in.pcap: 60 bytes captured of 1000"),
    "out-captured-in-part": (capture(a1), partial, 0, 2, "out.pcap: 60 bytes captured of 1000"),
    "out-cut-in-a-frame": (capture(a1), head() + record(a1, 100), 0, 2, "out.pcap: cut inside a frame: 60 bytes of 100"),
    "both-cut-in-a-frame": (head() + record(a1, 100),) * 2 + (0, 2, "in.pcap: cut inside a frame"),
    "out-cut-in-a-record-header": (three, three + b"\0" * 15, 0, 2, "out.pcap: cut inside a record header"),
    "out-cut-in-the-file-header": (three, head()[:23], 0, 2, "out.pcap: not a classic pcap file"),
    "in-without-frames": (capture(), capture(), 0, 2, "in.pcap: no frames to compare"),
    "in-without-frames-out-empty": (capture(), b"", 0, 2, "in.pcap: no frames to compare"),
    "out-empty-file": (three, b"", 0, 2, "out.pcap: not a classic pcap file"),
    "out-not-written": (three, None, 0, 2, "out.pcap"),
    "pcapng": (bytes.fromhex("0a0d0d0a1c0000004d3c2b1a") + b"\0" * 16, three, 0, 2, "in.pcap: not a classic pcap file"),
    "other-version": (capture(a1, version=(2, 3)), three, 0, 2, "version 2.3"),
    "other-link-type": (capture(a1, link=101), three, 0, 2, "link type 101"),
    "out-snaplen-0-frame-too-long": (three, head(snaplen=0) + record(a1, 262145), 0, 2, "out.pcap: a frame of 262145 bytes"),
    "in-snaplen-0": (capture(a1, a2, a3, snaplen=0), three, 0, 2, "in.pcap: snapshot length 0"),
    "in-frame-above-snaplen": (capture(a1, snaplen=32), three, 0, 2, "in.pcap: a frame of 60 bytes, snapshot length 32"),
    "out-frame-above-snaplen": (three, capture(a1, a2, a3, snaplen=32), 0, 2, "out.pcap: a frame of 60 bytes, snapshot length 32"),
    "frame-too-short": (capture(a1[:13]), three, 0, 2, "in.pcap: a frame of 13 bytes"),
    # The right frames do not make up for a run that did not end as it should.
    "testpmd-failed": (three, three, 1, 2, "testpmd: exit code 1"),
    "testpmd-timed-out": (three, three, 124, 2, "testpmd: exit code 124"),
    "testpmd-crashed": (three, three, 139, 2, "testpmd: exit code 139"),
    "port-0-twice-no-port-1": (three, three, 0, 2, "testpmd: statistics for port 0 0, not for 0 and 1"),
    "port-1-missing": (three, three, 0, 2, "testpmd: statistics for port 0, not for 0 and 1"),
    "port-10-not-1": (three, three, 0, 2, "testpmd: statistics for port 0 10, not for 0 and 1"),
    "no-port": (three, three, 0, 2, "testpmd: statistics for port (none), not for 0 and 1"),
}
PORTS = {"port-0-twice-no-port-1": "0 0", "port-1-missing": "0", "port-10-not-1": "0 10", "no-port": ""}
for name, (given, sent, code, answer, reason) in SCENARIOS.items():
    os.makedirs(name + "/run")
    for file, data in (("in.pcap", given), ("sent", sent), ("code", b"%d" % code),
                       ("ports", PORTS.get(name, "0 1").encode()),
                       ("answer", b"%d" % answer), ("reason", reason.encode())):
        if data is not None:
            with open(f"{name}/{file}", "wb") as f:
                f.write(data)
P

for d in */; do
	( cd "$d" && { testpmd_run run 2> stderr; echo $? > rc; } ) &
done
wait
as_expected() { # as_expected <scenario>: the answer, and with a 2 its reason; nothing on stderr otherwise
	[ "$(cat "$1/rc")" = "$(cat "$1/answer")" ] || return 1
	if [ -s "$1/reason" ]; then grep -qF -- "$(cat "$1/reason")" "$1/stderr"; else [ ! -s "$1/stderr" ]; fi
}
failures=0
count=0
for d in */; do
	count=$((count + 1))
	as_expected "$d" && continue
	echo "check failed: ${d%/}: $(cat "$d/rc"), expected $(cat "$d/answer") $(cat "$d/reason")"
	sed 's/^/    /' "$d/stderr"
	failures=$((failures + 1))
done
[ "$count" -ge 38 ] || { echo "only $count scenarios"; exit 1; }
[ "$failures" -eq 0 ] || exit 1
echo "capture_check: $count scenarios ok"
