import proxyAddr from "@fastify/proxy-addr";

export function trustedProxy(cidrs: string[]) {
  if (!cidrs.length) return false;
  const trustedPeer = proxyAddr.compile(cidrs);
  // Caddy is the sole ingress. Ignore client-supplied entries before its hop.
  return (address: string, hop: number) => hop === 0 && trustedPeer(address, hop);
}
