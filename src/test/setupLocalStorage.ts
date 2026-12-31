// Node's own experimental localStorage global shadows jsdom's and is undefined without
// --localstorage-file, so the store (and zustand persist) get a Map-backed stand-in.
const m = new Map<string, string>()
const fake = {
  getItem: (k: string) => m.get(k) ?? null,
  setItem: (k: string, v: string) => void m.set(k, String(v)),
  removeItem: (k: string) => void m.delete(k),
  clear: () => m.clear(),
}
Object.defineProperty(globalThis, 'localStorage', { value: fake, configurable: true })
