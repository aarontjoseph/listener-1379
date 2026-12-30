import { useEffect, useRef, useState } from "react"

// Only a participant action may contact the loopback model server. The
// response cannot change the endpoint, select a model or start a review.
export function OllamaModels({ model, choose }: {
  model: string
  choose: (name: string) => void
}) {
  const [names, list] = useState<string[]>([])
  const [checking, wait] = useState(false)
  const [message, report] = useState("")
  const pending = useRef<AbortController | null>(null)
  useEffect(() => () => pending.current?.abort(), [])

  async function check() {
    if (pending.current) return
    const request = new AbortController()
    pending.current = request
    wait(true)
    list([])
    report("")
    try {
      const response = await fetch("http://localhost:11434/api/tags", {
        credentials: "omit",
        redirect: "error",
        referrerPolicy: "no-referrer",
        cache: "no-store",
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(8000)]),
      })
      if (!response.ok) throw Error()
      const data = await response.json()
      if (!Array.isArray(data?.models)) throw Error()
      const found = new Set<string>()
      for (const entry of data.models) {
        const name = entry?.name
        if (typeof name !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,199}$/.test(name))
          continue
        if (entry.remote_host || entry.remote_model || /(?:^|[-:/])cloud(?:$|[-:/])/i.test(name))
          continue
        found.add(name)
      }
      if (request.signal.aborted) return
      list([...found].sort())
      report(found.size
        ? "Choose a model or enter its ID. Check that it runs locally and supports chat before sending measurements."
        : "No eligible models listed. Check your Ollama installation or enter a model ID.")
    } catch {
      if (!request.signal.aborted)
        report("Could not list models. Check that Ollama is running on localhost port 11434 and allows this site. You can still enter a model ID.")
    } finally {
      pending.current = null
      if (!request.signal.aborted) wait(false)
    }
  }
  return (
    <>
      <button type="button" disabled={checking} onClick={check}>
        {checking ? "Checking Ollama…" : "List Ollama models"}
      </button>
      <p role="status">{message || "Checks localhost only. No prompt or key is sent."}</p>
      {names.length > 0 && (
        <select aria-label="Ollama model" style={{ maxWidth: "100%" }}
          value={names.includes(model) ? model : ""}
          onChange={e => choose(e.target.value)}>
          <option value="" disabled>Choose a model</option>
          {names.map(name => <option key={name}>{name}</option>)}
        </select>
      )}
    </>
  )
}
