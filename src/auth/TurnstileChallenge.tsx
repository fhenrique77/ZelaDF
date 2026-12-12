import { useEffect, useRef, useState } from "react"

type WidgetApi = {
  render: (target: HTMLElement, options: {
    sitekey: string
    language: string
    size: "flexible"
    callback: (token: string) => void
    "expired-callback": () => void
    "timeout-callback": () => void
    "error-callback": () => void
  }) => string
  remove: (id: string) => void
}
const SCRIPT_URL = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"
const SCRIPT_ID = "zeladf-turnstile"
let pending: Promise<WidgetApi> | undefined

function getApi(): WidgetApi | undefined {
  return (window as Window & { turnstile?: WidgetApi }).turnstile
}

function loadApi(): Promise<WidgetApi> {
  const api = getApi()
  if (api) return Promise.resolve(api)
  if (pending) return pending
  pending = new Promise<WidgetApi>((resolve, reject) => {
    let script = document.getElementById(SCRIPT_ID) as HTMLScriptElement | null
    if (script) script.remove()
    script = document.createElement("script")
    script.id = SCRIPT_ID
    script.src = SCRIPT_URL
    script.async = true
    const timer = window.setTimeout(() => finish(false), 15000)
    function finish(ok: boolean) {
      window.clearTimeout(timer)
      script!.onload = null
      script!.onerror = null
      const api = getApi()
      if (ok && api) resolve(api)
      else {
        script!.remove()
        reject(new Error("Verificação indisponível"))
      }
    }
    script.onload = () => finish(true)
    script.onerror = () => finish(false)
    document.head.append(script)
  }).catch(error => {
    pending = undefined
    throw error
  })
  return pending
}

export function turnstileEnabled(): boolean {
  return import.meta.env.VITE_TURNSTILE_ENABLED === "true"
}

export function TurnstileChallenge({ onToken }: { onToken: (token: string | null) => void }) {
  const target = useRef<HTMLDivElement>(null)
  const callback = useRef(onToken)
  callback.current = onToken
  const [retry, setRetry] = useState(0)
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading")
  useEffect(() => {
    let active = true
    let id: string | undefined
    let api: WidgetApi | undefined
    const sitekey = (import.meta.env.VITE_TURNSTILE_SITE_KEY ?? "").trim()
    callback.current(null)
    setStatus("loading")
    const fail = () => {
      if (!active) return
      callback.current(null)
      setStatus("error")
    }
    if (!sitekey) fail()
    else void loadApi().then(loaded => {
      if (!active || !target.current) return
      api = loaded
      id = loaded.render(target.current, {
        sitekey, language: "pt-br", size: "flexible",
        callback: token => {
          if (!active) return
          callback.current(token || null)
          setStatus(token ? "ready" : "error")
        },
        "expired-callback": fail,
        "timeout-callback": fail,
        "error-callback": fail,
      })
      setStatus(current => current === "error" ? current : "ready")
    }).catch(fail)
    return () => {
      active = false
      if (id !== undefined) {
        try { api?.remove(id) } catch { /* provider cleanup is best effort */ }
      }
    }
  }, [retry])

  return (
    <div className="space-y-2" aria-label="Verificação de segurança">
      <div ref={target} />
      {status === "loading" && <p role="status" className="text-xs text-ash">Carregando verificação de segurança…</p>}
      {status === "error" && (
        <div role="alert" className="text-xs text-terracota">
          Verificação indisponível ou expirada.
          <button type="button" className="ml-2 underline" onClick={() => setRetry(value => value + 1)}>Tentar novamente</button>
        </div>
      )}
    </div>
  )
}
