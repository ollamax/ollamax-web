/**
 * Ollamax Core · Deterministic PRNG (mulberry32)
 * Every chaos/fuzz test carries a seed; failures can be reproduced 100% by seed.
 */
export function createPRNG(seed) {
  let a = (seed >>> 0) || 0x9e3779b9;
  function next() {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  function int(min, maxInclusive) {
    return min + Math.floor(next() * (maxInclusive - min + 1));
  }
  function pick(arr) {
    return arr[int(0, arr.length - 1)];
  }
  function chance(p) {
    return next() < p;
  }
  return Object.freeze({ next, int, pick, chance });
}
