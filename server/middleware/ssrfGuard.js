import { URL } from 'url';
import dns from 'node:dns/promises';
import net from 'node:net';

/**
 * Checks if an IPv4 address is in a private or IANA reserved range.
 */
function isPrivateIpv4(ip) {
  const ipv4Regex = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
  const match = ip.match(ipv4Regex);
  if (!match) return false;

  const [, o1, o2, o3, o4] = match.map(Number);
  if ([o1, o2, o3, o4].some((o) => o < 0 || o > 255)) return false;

  if (o1 === 0) return true;                               // 0.0.0.0/8 (this network)
  if (o1 === 10) return true;                              // 10.0.0.0/8 (RFC1918)
  if (o1 === 100 && o2 >= 64 && o2 <= 127) return true;    // 100.64.0.0/10 (CGNAT)
  if (o1 === 127) return true;                             // 127.0.0.0/8 (loopback)
  if (o1 === 169 && o2 === 254) return true;               // 169.254.0.0/16 (link-local / metadata)
  if (o1 === 172 && o2 >= 16 && o2 <= 31) return true;     // 172.16.0.0/12 (RFC1918)
  if (o1 === 192 && o2 === 0 && o3 === 2) return true;     // 192.0.2.0/24 (TEST-NET-1)
  if (o1 === 192 && o2 === 168) return true;               // 192.168.0.0/16 (RFC1918)
  if (o1 === 198 && (o2 === 18 || o2 === 19)) return true; // 198.18.0.0/15 (benchmarking)
  if (o1 === 198 && o2 === 51 && o3 === 100) return true;  // 198.51.100.0/24 (TEST-NET-2)
  if (o1 === 203 && o2 === 0 && o3 === 113) return true;   // 203.0.113.0/24 (TEST-NET-3)
  if (o1 >= 224 && o1 <= 239) return true;                 // 224.0.0.0/4 (multicast)
  if (o1 >= 240) return true;                              // 240.0.0.0/4 (reserved + broadcast)
  return false;
}

/**
 * Expands an IPv6 literal (including :: compression and embedded IPv4 quads)
 * into an array of 8 16-bit unsigned integer hextets. Returns null if invalid.
 */
function expandIpv6ToHextets(ip) {
  let addr = ip.toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
  if (!addr) return null;

  // Convert trailing dotted-quad IPv4 (e.g. ::ffff:127.0.0.1 or 64:ff9b::192.0.2.1) into 2 hextets
  const lastColon = addr.lastIndexOf(':');
  if (lastColon !== -1 && addr.slice(lastColon + 1).includes('.')) {
    const ipv4Part = addr.slice(lastColon + 1);
    if (!net.isIPv4(ipv4Part)) return null;
    const [b1, b2, b3, b4] = ipv4Part.split('.').map(Number);
    const h6 = ((b1 << 8) | b2).toString(16);
    const h7 = ((b3 << 8) | b4).toString(16);
    addr = `${addr.slice(0, lastColon + 1)}${h6}:${h7}`;
  }

  const doubleColonParts = addr.split('::');
  if (doubleColonParts.length > 2) return null;

  let rawGroups;
  if (doubleColonParts.length === 2) {
    const left = doubleColonParts[0] ? doubleColonParts[0].split(':') : [];
    const right = doubleColonParts[1] ? doubleColonParts[1].split(':') : [];
    const missing = 8 - (left.length + right.length);
    if (missing < 0) return null;
    rawGroups = [...left, ...Array(missing).fill('0'), ...right];
  } else {
    rawGroups = addr.split(':');
  }

  if (rawGroups.length !== 8) return null;

  const hextets = [];
  for (const group of rawGroups) {
    if (!/^[0-9a-f]{1,4}$/.test(group)) return null;
    hextets.push(parseInt(group, 16));
  }
  return hextets;
}

function hextetsToIpv4(hi, lo) {
  return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
}

/**
 * Checks if an IPv6 address is loopback, unspecified, link-local, unique-local,
 * documentation, multicast, NAT64, or IPv4-mapped private.
 */
function isPrivateIpv6(ip) {
  const h = expandIpv6ToHextets(ip);
  if (!h) return true; // Fail closed if IPv6 parsing fails

  // Unspecified (::) and loopback (::1)
  const firstSevenZero = h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0 && h[6] === 0;
  if (firstSevenZero && (h[7] === 0 || h[7] === 1)) {
    return true;
  }

  // IPv4-mapped IPv6 (::ffff:0:0/96)
  if (h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0xffff) {
    return isPrivateIpv4(hextetsToIpv4(h[6], h[7]));
  }

  // NAT64 well-known prefix (64:ff9b::/96) - check embedded IPv4 and block reserved NAT64 prefix
  if (h[0] === 0x0064 && h[1] === 0xff9b && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0) {
    if (isPrivateIpv4(hextetsToIpv4(h[6], h[7]))) return true;
    return true;
  }

  if (h[0] === 0x2001 && h[1] === 0x0db8) return true; // 2001:db8::/32 (documentation)
  if ((h[0] & 0xfe00) === 0xfc00) return true;         // fc00::/7 (unique local)
  if ((h[0] & 0xffc0) === 0xfe80) return true;         // fe80::/10 (link-local)
  if ((h[0] & 0xff00) === 0xff00) return true;         // ff00::/8 (multicast)

  return false;
}

/**
 * Checks if an IP or hostname is private or reserved.
 */
export function isPrivateOrReservedHost(hostname) {
  const host = String(hostname || '').toLowerCase().trim().replace(/^\[|\]$/g, '');

  // Common loopback / local names
  if (host === 'localhost' || host.endsWith('.localhost') || host === '127.0.0.1' || host === '::1' || host === '0.0.0.0') {
    return true;
  }

  // AWS/GCP/Azure instance metadata
  if (host === '169.254.169.254' || host === 'metadata.google.internal' || host === 'metadata.internal') {
    return true;
  }

  if (isPrivateIpv4(host)) return true;
  if (net.isIPv6(host) && isPrivateIpv6(host)) return true;

  return false;
}

/**
 * Validates a target URL before outbound dispatch, including DNS revalidation.
 * Returns {
 *   safe: boolean,
 *   error?: string,
 *   resolvedUrl?: string,
 *   isInternalDemo?: boolean,
 *   pinnedAddress?: string,
 *   pinnedFamily?: number,
 *   pinnedAddresses?: Array<{ address: string, family: number }>
 * }
 */
export async function validateTargetUrl(rawUrl, localPort = 5000, lookupFn = dns.lookup) {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return { safe: false, error: 'Target URL is required' };
  }

  // Handle relative internal demo paths (e.g. '/api/demo/orders')
  if (rawUrl.startsWith('/api/demo/')) {
    return {
      safe: true,
      isInternalDemo: true,
      resolvedUrl: `http://127.0.0.1:${localPort}${rawUrl}`,
      pinnedAddress: '127.0.0.1',
      pinnedFamily: 4,
      pinnedAddresses: [{ address: '127.0.0.1', family: 4 }]
    };
  }

  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch (err) {
    return { safe: false, error: `Invalid URL format: ${err.message}` };
  }

  // Only http and https protocols allowed
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { safe: false, error: `Unsupported protocol '${parsed.protocol}'. Only http: and https: are allowed.` };
  }

  const cleanHost = parsed.hostname.replace(/^\[|\]$/g, '');

  // Special allowance: Requests to local server's own port for /api/demo/ routes are permitted
  const isLocalDemo = (cleanHost === 'localhost' || cleanHost === '127.0.0.1' || cleanHost === '::1') &&
    String(parsed.port || (parsed.protocol === 'http:' ? '80' : '443')) === String(localPort) &&
    parsed.pathname.startsWith('/api/demo/');

  if (isLocalDemo) {
    const isV6 = cleanHost === '::1';
    const pinnedAddress = isV6 ? '::1' : '127.0.0.1';
    const pinnedFamily = isV6 ? 6 : 4;
    return {
      safe: true,
      isInternalDemo: true,
      resolvedUrl: parsed.toString(),
      pinnedAddress,
      pinnedFamily,
      pinnedAddresses: [{ address: pinnedAddress, family: pinnedFamily }]
    };
  }

  // Block private network and metadata endpoints by literal hostname/IP
  if (isPrivateOrReservedHost(cleanHost)) {
    return {
      safe: false,
      error: `SSRF Guard blocked access to restricted private network / metadata target: ${parsed.hostname}`
    };
  }

  // DNS resolution revalidation for non-IP hostnames; return pinned IPs to close TOCTOU window
  const literalFamily = net.isIP(cleanHost);
  if (literalFamily === 0) {
    try {
      const addresses = await lookupFn(cleanHost, { all: true });
      if (!Array.isArray(addresses) || addresses.length === 0) {
        return {
          safe: false,
          error: `SSRF Guard could not resolve hostname: ${parsed.hostname}`
        };
      }
      const pinnedAddresses = [];
      for (const entry of addresses) {
        const ip = entry?.address;
        const family = net.isIP(ip);
        if (!ip || family === 0) {
          return {
            safe: false,
            error: `SSRF Guard rejected invalid DNS resolution result for ${parsed.hostname}`
          };
        }
        if (isPrivateOrReservedHost(ip)) {
          return {
            safe: false,
            error: `SSRF Guard blocked hostname resolving to private/reserved IP (${ip}): ${parsed.hostname}`
          };
        }
        pinnedAddresses.push({ address: ip, family: entry.family || family });
      }
      return {
        safe: true,
        isInternalDemo: false,
        resolvedUrl: parsed.toString(),
        pinnedAddress: pinnedAddresses[0].address,
        pinnedFamily: pinnedAddresses[0].family,
        pinnedAddresses
      };
    } catch (err) {
      return {
        safe: false,
        error: `SSRF Guard DNS resolution failed for ${parsed.hostname}: ${err.message}`
      };
    }
  }

  return {
    safe: true,
    isInternalDemo: false,
    resolvedUrl: parsed.toString(),
    pinnedAddress: cleanHost,
    pinnedFamily: literalFamily,
    pinnedAddresses: [{ address: cleanHost, family: literalFamily }]
  };
}
