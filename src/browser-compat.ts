export function withTimeoutSignal(timeoutMs: number, external?: AbortSignal | null) {
  const controller = new AbortController()
  const abortFromExternal = () => {
    controller.abort(external?.reason)
  }
  if (external) {
    if (external.aborted) {
      controller.abort(external.reason)
    } else {
      external.addEventListener('abort', abortFromExternal, { once: true })
    }
  }
  const timer = controller.signal.aborted
    ? undefined
    : setTimeout(() => {
      controller.abort(new Error('Request timed out'))
    }, timeoutMs)

  return {
    signal: controller.signal,
    cleanup() {
      if (timer !== undefined) clearTimeout(timer)
      if (external) external.removeEventListener('abort', abortFromExternal)
    },
  }
}

export function createUuid(): string {
  const cryptoApi = globalThis.crypto
  if (typeof cryptoApi?.randomUUID === 'function') {
    return cryptoApi.randomUUID()
  }
  const bytes = new Uint8Array(16)
  if (typeof cryptoApi?.getRandomValues === 'function') {
    cryptoApi.getRandomValues(bytes)
  } else {
    for (let index = 0; index < bytes.length; index++) bytes[index] = Math.floor(Math.random() * 256)
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

export function findLastItem<T>(items: readonly T[], predicate: (item: T, index: number) => boolean): T | undefined {
  for (let index = items.length - 1; index >= 0; index--) {
    if (predicate(items[index], index)) return items[index]
  }
  return undefined
}

export function hasOwnKey(value: object, key: PropertyKey): boolean {
  return Object.prototype.hasOwnProperty.call(value, key)
}

export function lastItem<T>(items: readonly T[]): T | undefined {
  return items.length > 0 ? items[items.length - 1] : undefined
}
