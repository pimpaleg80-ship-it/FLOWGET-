import os from 'node:os';

export interface LanInterface {
  name: string;
  address: string;
  netmask: string;
}

export function detectLanInterfaces(): LanInterface[] {
  const nets = os.networkInterfaces();
  const results: LanInterface[] = [];
  for (const [name, addrs] of Object.entries(nets)) {
    if (!addrs) continue;
    for (const addr of addrs) {
      if (addr.family === 'IPv4' && !addr.internal && !addr.address.startsWith('169.254.')) {
        results.push({ name, address: addr.address, netmask: addr.netmask });
      }
    }
  }
  return results.sort((a, b) => {
    const score = (n: string) => (/wi-?fi|wlan|en0|eth/i.test(n) ? 0 : 1);
    return score(a.name) - score(b.name);
  });
}

export function pickPrimaryLanIp(preferredIp?: string): string {
  const list = detectLanInterfaces();
  if (preferredIp && list.some((i) => i.address === preferredIp)) {
    return preferredIp;
  }
  return list[0]?.address ?? '127.0.0.1';
}
