import os from 'node:os';

export interface NetworkInterfaceInfo {
  name: string;
  address: string;
  family: string;
  internal: boolean;
  isPrivateLan: boolean;
}

export function isPrivateIp(ip: string): boolean {
  if (ip === '127.0.0.1' || ip === '::1') return true;

  // 10.0.0.0 - 10.255.255.255
  if (/^10\./.test(ip)) return true;

  // 172.16.0.0 - 172.31.255.255
  if (/^172\.(1[6-9]|2[0-9]|3[0-1])\./.test(ip)) return true;

  // 192.168.0.0 - 192.168.255.255
  if (/^192\.168\./.test(ip)) return true;

  return false;
}

export function getAvailableNetworkInterfaces(): NetworkInterfaceInfo[] {
  const interfaces = os.networkInterfaces();
  const result: NetworkInterfaceInfo[] = [];

  for (const [name, addrs] of Object.entries(interfaces)) {
    if (!addrs) continue;
    for (const addr of addrs) {
      if (addr.family === 'IPv4') {
        result.push({
          name,
          address: addr.address,
          family: addr.family,
          internal: addr.internal,
          isPrivateLan: !addr.internal && isPrivateIp(addr.address)
        });
      }
    }
  }

  return result;
}

export function getPreferredLanAddress(): string {
  const ifaces = getAvailableNetworkInterfaces();
  const lanIface = ifaces.find(i => i.isPrivateLan);
  return lanIface ? lanIface.address : '127.0.0.1';
}
