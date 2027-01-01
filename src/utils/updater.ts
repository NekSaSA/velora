export const APP_VERSION = '3.1.0';
export const GITHUB_REPO = 'NekSaSA/velora';

function parseSemver(v: string): { nums: number[]; pre: string } {
  const cleaned = v.trim().replace(/^v/i, '');
  const [core, ...rest] = cleaned.split('-');
  const nums = core.split('.').map((n) => parseInt(n, 10) || 0);
  return { nums, pre: rest.join('-').trim().toLowerCase() };
}

export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  const len = Math.max(3, pa.nums.length, pb.nums.length);
  for (let i = 0; i < len; i++) {
    const da = pa.nums[i] || 0;
    const db = pb.nums[i] || 0;
    if (da > db) return 1;
    if (da < db) return -1;
  }
  if (!pa.pre && pb.pre) return 1;
  if (pa.pre && !pb.pre) return -1;
  if (pa.pre && pb.pre && pa.pre !== pb.pre) return pa.pre > pb.pre ? 1 : -1;
  return 0;
}
