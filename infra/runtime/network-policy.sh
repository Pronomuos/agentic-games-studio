#!/usr/bin/env bash
set -eu
# Only runtime bridges match fg+. The trusted host and Docker's other networks are unaffected.
iptables -N FLUMEN-EGRESS 2>/dev/null || true
iptables -F FLUMEN-EGRESS
iptables -A FLUMEN-EGRESS -m conntrack --ctstate ESTABLISHED,RELATED -j RETURN
for cidr in 0.0.0.0/8 10.0.0.0/8 100.64.0.0/10 127.0.0.0/8 169.254.0.0/16 172.16.0.0/12 192.0.0.0/24 192.168.0.0/16 198.18.0.0/15 224.0.0.0/4 240.0.0.0/4; do
  iptables -A FLUMEN-EGRESS -d "$cidr" -j DROP
done
iptables -A FLUMEN-EGRESS -p tcp -m multiport --dports 25,465,587 -j DROP
iptables -A FLUMEN-EGRESS -j RETURN
iptables -C DOCKER-USER -i fg+ -j FLUMEN-EGRESS 2>/dev/null || iptables -I DOCKER-USER 1 -i fg+ -j FLUMEN-EGRESS
iptables -C INPUT -i fg+ -j DROP 2>/dev/null || iptables -I INPUT 1 -i fg+ -j DROP
# Established replies from a sandbox to the host-published gateway port must return.
iptables -C INPUT -i fg+ -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT 2>/dev/null || iptables -I INPUT 1 -i fg+ -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT
ip6tables -C INPUT -i fg+ -j DROP 2>/dev/null || ip6tables -I INPUT 1 -i fg+ -j DROP
ip6tables -C FORWARD -i fg+ -j DROP 2>/dev/null || ip6tables -I FORWARD 1 -i fg+ -j DROP
