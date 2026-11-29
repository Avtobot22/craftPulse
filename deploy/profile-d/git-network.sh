#!/bin/sh
# Configure outbound rules inside the adapter's network namespace before dropping privileges.
set -eu

postgres=$(getent hosts postgres | awk 'NR == 1 {print $1}')
case "$postgres" in
    ""|*[!0-9.]*) echo "Git adapter requires an IPv4 PostgreSQL address" >&2; exit 1 ;;
esac

installation_rule=
if [ -n "$GIT_INSTALLATION_IPV4_NETWORKS" ]; then
    installation_rule="ip daddr { $GIT_INSTALLATION_IPV4_NETWORKS } drop"
fi

# IPv6 outbound connections are denied. Docker DNS and the local liveness probe use loopback.
nft -f - <<EOF
add table inet craftpulse_git
delete table inet craftpulse_git
table inet craftpulse_git {
    chain output {
        type filter hook output priority filter; policy drop;
        oifname "lo" accept
        ct state established,related accept
        ip daddr $postgres tcp dport 5432 accept
        $installation_rule
        ip daddr { 0.0.0.0/8, 10.0.0.0/8, 100.64.0.0/10, 127.0.0.0/8, 169.254.0.0/16,
                   172.16.0.0/12, 192.0.0.0/24, 192.168.0.0/16, 198.18.0.0/15, 224.0.0.0/3 } drop
        meta nfproto ipv4 tcp dport { 22, 443 } accept
    }
}
EOF

exec su-exec 65532:65532 /usr/local/bin/adapter
