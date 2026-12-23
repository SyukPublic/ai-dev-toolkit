// fail-reason: undefined reference to `rte_ring_create_elem(
//
// rte_ring_elem.h of 25.11.4 and 26.11.0 declares rte_ring_create_elem() outside extern "C", and
// rte_ring.h includes it before opening its own extern "C" block, so a C++ call names the
// C++-mangled symbol and the link fails (datapath-code.md, "A ring of rte_mbuf* without a cast").
// The program compiles; only the link fails, for this reason. When a DPDK release fixes the
// header this test fails: then the text and create_mbuf_ring() can change.
#include <rte_ring.h>

int main()
{
    rte_ring* r = rte_ring_create_elem("elem", sizeof(void*), 8, SOCKET_ID_ANY, 0);
    return r == nullptr ? 1 : 0;
}
