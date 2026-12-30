export function pulseVerifier(signal: AbortSignal): {
  series(data: Float32Array): Promise<number[] | null>
  close(): void
}
