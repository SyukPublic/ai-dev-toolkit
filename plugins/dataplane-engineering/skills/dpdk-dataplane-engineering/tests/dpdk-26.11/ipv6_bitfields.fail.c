/* The version/ds/ecn/flow_label bitfields of struct rte_ipv6_hdr were removed in 26.11: this must not compile there. */
#include <string.h>

#include <rte_ip6.h>

int
main(void)
{
	struct rte_ipv6_hdr h;

	memset(&h, 0, sizeof(h));
	return (int)h.flow_label;
}
