export function observationPath(id: number): string
export function verifyBytes(id: number, bytes: ArrayBuffer): Promise<string>
export function fetchWindow(id: number): Promise<ArrayBuffer>
export function replay(
  record: unknown,
  bytes: ArrayBuffer,
  expectedId?: number,
): Promise<{
  window: number
  host: string
  method: string
  hits: number
  windowSha256: string
}>
