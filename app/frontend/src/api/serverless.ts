export type ServerlessError = {
  message: string
  type: string
  parameters?: Record<string, unknown>
}

export class ServerlessRequestError extends Error {
  readonly code: string
  readonly type: string
  readonly parameters?: Record<string, unknown>

  constructor(error: ServerlessError) {
    super(error.message)
    this.name = 'ServerlessRequestError'
    this.type = error.type
    this.parameters = error.parameters
    const code = error.parameters?.code
    this.code = typeof code === 'string' ? code : error.type
  }
}

export function errorMessage(reason: unknown): string {
  return reason instanceof Error ? reason.message : 'error'
}

export function contentErrorCode(reason: unknown) {
  if (
    reason instanceof ServerlessRequestError &&
    reason.code !== 'ENDPOINT_ERROR'
  )
    return reason.code
  switch (errorMessage(reason).toLowerCase()) {
    case 'not found':
      return 'NOT_FOUND'
    case 'forbidden':
      return 'FORBIDDEN'
    case 'unauthorized':
      return 'UNAUTHORIZED'
  }
}

export function isAccessError(reason: unknown) {
  const code = contentErrorCode(reason)
  return code === 'FORBIDDEN' || code === 'UNAUTHORIZED'
}

const CALL_TIMEOUT_MS = 15_000

// The official Telegram SDK supplies signed initData. Business input never carries identity.
export function call<T>(
  name: string,
  input: Record<string, unknown> = {},
  signal?: AbortSignal,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const serverless =
      typeof window === 'undefined'
        ? undefined
        : window.Telegram?.WebApp.Serverless
    if (!serverless) {
      reject(
        new ServerlessRequestError({
          type: 'UNAVAILABLE',
          message:
            'Telegram Serverless is unavailable. Update Telegram and reopen the app.',
        }),
      )
      return
    }
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'))
      return
    }
    const started = performance.now()
    let settled = false
    const finish = (error: Error | null, result?: T) => {
      if (settled) return
      settled = true
      const metric = 'mtonga:rpc:' + name
      try {
        performance.clearMeasures(metric)
        performance.measure(metric, { start: started })
      } catch {}
      clearTimeout(timeout)
      signal?.removeEventListener('abort', abort)
      if (error) reject(error)
      else resolve(result as T)
    }
    const abort = () => finish(new DOMException('Aborted', 'AbortError'))
    const timeout = setTimeout(
      () =>
        finish(
          new ServerlessRequestError({
            type: 'TIMEOUT',
            message: 'Telegram Serverless request timed out. Please try again.',
          }),
        ),
      CALL_TIMEOUT_MS,
    )
    signal?.addEventListener('abort', abort, { once: true })
    try {
      serverless.call<T>(name, input, (error, result) => {
        finish(error ? new ServerlessRequestError(error) : null, result)
      })
    } catch (error) {
      finish(error instanceof Error ? error : new Error(String(error)))
    }
  })
}
