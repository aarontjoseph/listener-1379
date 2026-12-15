type Range = { start: number; end: number }
export const campaigns: readonly (Range & {
  name: string
  method: string
  source: string
  referenceSha256: string
})[]
export function scope(name?: string): Range | undefined
export function contains(range: Range, id: number): boolean
export function identity(id: number): {
  campaign: string
  key: string
  windowSha256: string
  referenceSha256: string
}
