#!/bin/sh
# What testpmd's exit code says about a run on net_pcap ports: nothing about ports or packets
# (references/virtual-devices.md), and the script that reference shows. run.sh sets TESTPMD, DPDK_BRANCH,
# TEST_WORK (an empty directory) and BLOCKS (the reference's blocks).
# test-needs: testpmd net_pcap
set -u
cd "${TEST_WORK:?}" || exit 2
. "${BLOCKS:?}/testpmd_run.sh"
failures=0
check() { # check <what> <test arguments...>
	what=$1; shift
	if [ "$@" ]; then return 0; fi
	echo "check failed: $what: [ $* ]"; failures=$((failures + 1))
}
size() { if [ -f "$1" ]; then wc -c < "$1" | tr -d ' '; else echo absent; fi; }
ports() { sed -n 's/.*Forward statistics for port \([0-9]*\).*/\1/p' "$1" | sort -n | paste -s -d ' ' -; }
same() { # same <input> <tx_pcap>: number, order and bytes of the frames: yes, no, or unreadable
	if one=$(frames "$1") && two=$(frames "$2" tx_pcap); then
		if [ "$one" = "$two" ]; then echo yes; else echo no; fi
	else
		echo unreadable
	fi
}

capture() { # capture <source, one letter> <frame number...>: 60-byte frames that name both
	source=$1; shift
	printf '\324\303\262\241\002\000\004\000\000\000\000\000\000\000\000\000\000\000\004\000\001\000\000\000'
	for number in "$@"; do
		printf '\001\000\000\000\000\000\000\000\074\000\000\000\074\000\000\000'
		printf '\002\000\000\000\000\002\002\000\000\000\000\001\210\265'
		printf 'source %s frame %06d' "$source" "$number" # 21 bytes
		head -c 25 /dev/zero
	done
}
length() { echo $((24 + $1 * 76)); } # of a capture with $1 such frames: 24 bytes of header, 16 + 60 a frame
capture A 1 2 3 > in.pcap    # what port 0 receives, and port 1 has to send
capture B 1 2 3 > other.pcap # what port 1 receives: as many frames, others
check "the input file" "$(size in.pcap)" -eq "$(length 3)"
check "the two inputs differ" "$(same in.pcap other.pcap)" = no

lines="" # testpmd's output line by line, so that the loop below sees it at once
command -v stdbuf > /dev/null 2>&1 && lines="stdbuf -oL"
limit=60 # seconds for one testpmd
run() { # run <directory> <input of port 0> <testpmd options...>: io forwarding from port 0 to port 1
	dir=$1 rx=$2; shift 2
	mkdir -p "$dir"
	: > "$dir/log"
	# shellcheck disable=SC2094 # the loop reads the log that the other side writes
	{
		tries=0
		until grep -q 'Press enter to exit' "$dir/log" || [ -e "$dir/rc" ] || [ "$tries" -ge 30 ]; do
			sleep 1; tries=$((tries + 1))
		done
		sleep 1; echo 2> /dev/null
	} | {
		# shellcheck disable=SC2086 # $lines is a command and its option
		timeout "$limit" $lines "$TESTPMD" -l 0,1 --no-huge -m 512 --no-pci --no-telemetry --no-shconf \
			--vdev "net_pcap0,rx_pcap=$rx,tx_pcap=$dir/back.pcap" \
			--vdev "net_pcap1,rx_pcap=other.pcap,tx_pcap=$dir/out.pcap" \
			-- --forward-mode=io --total-num-mbufs=4096 "$@" > "$dir/log" 2>&1
		echo $? > "$dir/rc"
	}
}
scatter() { run "$1" in.pcap --no-flush-rx --enable-scatter; }
option() { # EAL gets an option it does not know; the directory holds the output of an earlier run
	mkdir -p "$1"
	capture A 7 > "$1/out.pcap"
	timeout "$limit" "$TESTPMD" --no-such-option --vdev "net_pcap1,rx_pcap=other.pcap,tx_pcap=$1/out.pcap" -- \
		> "$1/log" 2>&1 < /dev/null
	echo $? > "$1/rc"
}
# A refusal is the exit code this release gives for it AND its reason in the log. "Not 0" is also what
# a timeout (124), a program that does not start (126, 127) and a crash (128 + signal) return.
refused() { # refused <directory> <exit code> <reason>
	if [ "$(cat "$1/rc")" = "$2" ] && grep -qF -- "$3" "$1/log"; then echo yes; else echo no; fi
}
scatter_code=1    # rte_exit(EXIT_FAILURE), 25.11.4
scatter_reason='does not support Rx offloads SCATTER'
option_code=234   # -EINVAL as an exit status, 25.11.4 and 26.11.0
option_reason='unknown argument --no-such-option'

run flush in.pcap &
run keep in.pcap --no-flush-rx &
run missing missing.pcap --no-flush-rx &
scatter scatter &
option option &

# Controls: a testpmd that fails in another way must not pass for one that refuses.
stub() { printf '#!/bin/sh\n%s\n' "$2" > "stub-$1"; chmod +x "stub-$1"; }
says="echo 'port 0 $scatter_reason'; echo '$option_reason!'"
stub hangs 'exec sleep 20'
stub crashes "$says; kill -SEGV \$\$"
stub ends-with-124 "$says; exit 124"
stub succeeds "$says; exit 0"
stub mute-1 "exit $scatter_code"
stub mute-234 "exit $option_code"
stub refuses "$says; case \" \$* \" in *' --no-such-option '*) exit $option_code ;; esac; exit $scatter_code"
: > stub-not-executable
controls="hangs crashes ends-with-124 succeeds mute-1 mute-234 refuses not-executable absent"
for c in $controls; do
	( TESTPMD=$PWD/stub-$c limit=2; scatter "control/$c/scatter" ) 2> /dev/null &
	( TESTPMD=$PWD/stub-$c limit=2; option "control/$c/option" ) 2> /dev/null &
done

# The reference's script: as it is; against a testpmd that never gets --no-flush-rx; without port 1.
mkdir -p shown flushed noport/out
stub flushes "for a; do shift; [ \"\$a\" = --no-flush-rx ] || set -- \"\$@\" \"\$a\"; done
exec \"$TESTPMD\" \"\$@\""
( testpmd_run "$PWD/shown" 2> shown/why; echo $? > shown/rc ) &
( TESTPMD=$PWD/stub-flushes; testpmd_run "$PWD/flushed" 2> flushed/why; echo $? > flushed/rc ) &
( cp in.pcap noport && cd noport && { testpmd_run "$PWD/out" 2> why; echo $? > rc; } ) &
wait

check "default: exit code" "$(cat flush/rc)" -eq 0
check "default: testpmd flushed the frames of the file" "$(size flush/out.pcap)" -eq "$(length 0)"
check "--no-flush-rx: exit code" "$(cat keep/rc)" -eq 0
check "--no-flush-rx: port 1 sends the frames of port 0" "$(same in.pcap keep/out.pcap)" = yes
check "--no-flush-rx: port 0 sends the frames of port 1" "$(same other.pcap keep/back.pcap)" = yes
check "--no-flush-rx: two ports" "$(ports keep/log)" = "0 1"
# net_pcap0 was not created; net_pcap1 is alone, has the number 0 now and sends to itself: exit code 0, the
# right number of frames, and every one of them of the wrong source.
check "missing input: exit code" "$(cat missing/rc)" -eq 0
check "missing input: one port of two" "$(ports missing/log)" = 0
check "missing input: as many frames as expected" "$(size missing/out.pcap)" -eq "$(length 3)"
check "missing input: not the expected ones" "$(same in.pcap missing/out.pcap)" = no
check "missing input: those of the other port" "$(same other.pcap missing/out.pcap)" = yes

if [ "${DPDK_BRANCH:?}" = 25.11 ]; then # scatter is not offered there: the ports are not configured
	check "--enable-scatter on 25.11: refused" "$(refused scatter $scatter_code "$scatter_reason")" = yes
	check "--enable-scatter on 25.11: no frame" "$(size scatter/out.pcap)" -eq "$(length 0)"
else
	check "--enable-scatter on 26.11: exit code" "$(cat scatter/rc)" -eq 0
	check "--enable-scatter on 26.11: every frame" "$(same in.pcap scatter/out.pcap)" = yes
fi
# EAL stops before the ports: an error, and the output of the run before stays where it was.
capture A 7 > earlier.pcap
check "EAL refuses an option" "$(refused option $option_code "$option_reason")" = yes
check "EAL refuses an option: the earlier output is untouched" "$(cksum < option/out.pcap)" = "$(cksum < earlier.pcap)"

for c in $controls; do
	expected=no
	[ "$c" = refuses ] && expected=yes
	check "control $c, scatter ($(cat "control/$c/scatter/rc"))" \
		"$(refused "control/$c/scatter" $scatter_code "$scatter_reason")" = $expected
	check "control $c, option ($(cat "control/$c/option/rc"))" \
		"$(refused "control/$c/option" $option_code "$option_reason")" = $expected
done
check "control hangs: a timeout" "$(cat control/hangs/scatter/rc) $(cat control/hangs/option/rc)" = "124 124"

check "the reference's script: exit code" "$(cat shown/rc)" -eq 0
check "the reference's script: every frame" "$(same in.pcap shown/out.pcap)" = yes
check "the reference's script, frames flushed: a difference" "$(cat flushed/rc)" -eq 1
check "the reference's script without port 1: no verdict" "$(cat noport/rc)" -eq 2
check "the reference's script without port 1: the reason" "$(grep -c 'statistics for port 0, not for 0 and 1' noport/why)" -eq 1

if [ "$failures" -ne 0 ]; then
	for d in flush keep missing scatter option; do
		echo "== $d: exit $(cat $d/rc), out.pcap $(size $d/out.pcap)"; tail -n 12 "$d/log"
	done
	cat shown/why flushed/why noport/why
	exit 1
fi
echo "testpmd_pcap: ok"
