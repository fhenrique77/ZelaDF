import { useEffect, useRef, useState } from "react"
import { PRIVACY_POLICY_URL } from "../lib/privacy"
import { useAuth } from "./AuthProvider"
import { otpRetrySeconds } from "./otpCooldown"
import { TurnstileChallenge, turnstileEnabled } from "./TurnstileChallenge"

type Tab = "google" | "email" | "phone"
type PhoneMode = "login" | "signup"

const EMAIL_CODE_MIN_LENGTH = 6
const EMAIL_CODE_MAX_LENGTH = 10
const LOGIN_TAB_KEY = "zeladf:login-tab"

// Lembra só a última aba escolhida ("email", "phone" ou "google"), sem
// nenhum dado pessoal: quem entra por celular não precisa trocar de aba a
// cada abertura do diálogo. Sem valor guardado (primeira visita), valor
// inválido ou armazenamento bloqueado, vale o padrão atual: e-mail.
function rememberedTab(): Tab {
  try {
    const stored = localStorage.getItem(LOGIN_TAB_KEY)
    return stored === "phone" || stored === "google" ? stored : "email"
  } catch {
    return "email"
  }
}

function rememberTab(tab: Tab) {
  try {
    localStorage.setItem(LOGIN_TAB_KEY, tab)
  } catch {
    // Armazenamento opcional: sem ele, o diálogo só volta ao padrão.
  }
}

// Máscara brasileira progressiva: "(61) 99999-9999" (celular) ou
// "(61) 3333-4444" (fixo). Aceita colar com ou sem o código do país.
// Um "+" de outro país é preservado como digitado, como antes da máscara.
// Só remove código de país explícito em um número brasileiro completo.
function nationalDigits(value: string): string | null {
  const digits = value.replace(/\D/g, "")
  if (!/^[+\d\s()-]+$/.test(value) || value.trimStart().slice(1).includes("+")) return null
  if (value.trimStart().startsWith("+")) {
    return /^55\d{10,11}$/.test(digits) ? digits.slice(2) : null
  }
  return digits.length <= 11 ? digits : null
}

export function formatBrazilianPhone(value: string): string {
  const digits = nationalDigits(value)
  // Não truncar números inválidos nem converter prefixos internacionais incompletos.
  if (digits === null) return value
  if (digits.length <= 2) return digits ? `(${digits}` : ""
  const area = digits.slice(0, 2)
  const rest = digits.slice(2)
  const splitAt = digits.length === 11 ? 5 : 4
  if (rest.length <= splitAt) return `(${area}) ${rest}`
  return `(${area}) ${rest.slice(0, splitAt)}-${rest.slice(splitAt)}`
}

function normalizePhone(value: string): string | null {
  if (!/^[+\d\s()-]+$/.test(value) || value.slice(1).includes("+")) return null
  const digits = value.replace(/\D/g, "")
  if (value.startsWith("+") && !digits.startsWith("55")) {
    return /^[1-9]\d{6,14}$/.test(digits) ? `+${digits}` : null
  }
  const national = nationalDigits(value)
  return national && /^\d{10,11}$/.test(national) ? `+55${national}` : null
}

// Formata escrevendo direto no DOM, sem estado do React: o campo continua
// não controlado (ver comentário do estado do celular abaixo), então um
// valor preenchido pelo gerenciador de senhas sem evento input não é
// apagado nem corrompido, e digitar a senha não re-renderiza nada aqui.
// Só roda em input/blur do próprio campo de celular.
function applyPhoneMask(input: HTMLInputElement) {
  const before = input.value
  const formatted = formatBrazilianPhone(before)
  if (formatted === before) return
  const caret = input.selectionStart ?? before.length
  let digitsBeforeCaret = before.slice(0, caret).replace(/\D/g, "").length
  // Desconta o código do país removido pela máscara, se houver.
  const allDigits = before.replace(/\D/g, "")
  if (before.trimStart().startsWith("+") && /^55\d{10,11}$/.test(allDigits)) {
    digitsBeforeCaret = Math.max(0, digitsBeforeCaret - 2)
  }
  input.value = formatted
  // Recoloca o cursor após a mesma quantidade de dígitos de antes, para
  // editar no meio do número não jogar o cursor para o fim.
  let position = formatted.length
  if (digitsBeforeCaret === 0) {
    position = 0
  } else {
    let seen = 0
    for (let index = 0; index < formatted.length; index++) {
      if (/\d/.test(formatted[index])) seen++
      if (seen === digitsBeforeCaret) {
        position = index + 1
        break
      }
    }
  }
  try {
    input.setSelectionRange(position, position)
  } catch {
    // Alguns navegadores não permitem seleção neste tipo de campo; o
    // valor mascarado já foi aplicado, que é o que importa.
  }
}

export function AuthModal({ onClose }: { onClose: () => void }) {
  const {
    user,
    googleOAuthError,
    signInWithGoogle,
    signInWithEmailOtp,
    verifyEmailOtp,
    signUpWithPhone,
    signInWithPhone,
  } = useAuth()

  const [tab, setTab] = useState<Tab>(rememberedTab)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  const captchaEnabled = turnstileEnabled()
  const captcha = useRef<string | null>(null)
  const [challenge, setChallenge] = useState(0)
  const renewChallenge = () => {
    captcha.current = null
    setChallenge(value => value + 1)
  }
  const takeCaptcha = (): string | undefined => {
    if (!captchaEnabled) return undefined
    const token = captcha.current
    if (!token) {
      setError("Conclua a verificação de segurança antes de continuar.")
      return undefined
    }
    captcha.current = null
    return token
  }

  // E-mail OTP state
  const [email, setEmail] = useState("")
  const [otpSent, setOtpSent] = useState(false)
  const [otpCode, setOtpCode] = useState("")
  const [retrySeconds, setRetrySeconds] = useState(otpRetrySeconds)

  useEffect(() => {
    const timer = window.setInterval(
      () => setRetrySeconds(otpRetrySeconds()),
      1000,
    )
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    if (googleOAuthError) setError(googleOAuthError)
  }, [googleOAuthError])

  useEffect(() => {
    const opener = document.activeElement
    dialogRef.current?.focus()
    return () => {
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus()
    }
  }, [])

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault()
        if (!loading) onClose()
      }
    }
    // Fase de captura: o Escape fecha mesmo se algum elemento entre o
    // foco e a janela (mapa, campo) interromper a propagação do evento.
    window.addEventListener("keydown", handleKeyDown, true)
    return () => window.removeEventListener("keydown", handleKeyDown, true)
  }, [loading, onClose])

  useEffect(() => {
    if (user) onClose()
  }, [user, onClose])

  // Phone state
  //
  // Celular e senha são propositadamente não controlados: o navegador pode
  // preencher esses campos (gerenciador de senhas) sem disparar evento
  // input, então nenhum estado do React refletiria o valor preenchido. Se
  // cada tecla digitada na senha re-renderizasse o modal reaplicando
  // defaultValue, o valor preenchido automaticamente poderia ser perdido e
  // o primeiro envio pararia na validação nativa ("Preencha este campo.").
  // O envio já lê os valores do DOM via FormData (handlePhone), então não
  // há estado para espelhar aqui. O nome do cadastro é a exceção: ele
  // precisa sobreviver à troca entre "Entrar" e "Criar agora", que
  // desmonta o campo, por isso continua espelhado em estado.
  const [name, setName] = useState("")
  const [phoneMode, setPhoneMode] = useState<PhoneMode>("login")

  const clearError = () => setError(null)

  // Editar celular ou senha após um erro limpa a mensagem: ela se refere
  // ao valor anterior e não deve ficar visível até o próximo envio. A
  // atualização funcional dispensa ler o erro da renderização e devolve o
  // mesmo valor quando não há erro, sem re-render a cada tecla —
  // preservando os campos não controlados (preenchimento automático).
  const clearErrorOnEdit = () => {
    setError((current) => (current ? null : current))
  }

  // A tecla de edição também limpa: com os campos preenchidos pelo
  // serviço de credenciais, a edição pode mudar o valor sem o evento
  // input chegar ao handler (observado em produção em 24/12/2026, com o
  // erro permanecendo após digitar na senha). Teclas de navegação
  // (setas, End, Shift) não editam e não limpam.
  const clearErrorOnEditKey = (event: React.KeyboardEvent) => {
    if (
      event.key.length === 1 ||
      event.key === "Backspace" ||
      event.key === "Delete"
    ) {
      clearErrorOnEdit()
    }
  }

  // ── Google ──
  const handleGoogle = async () => {
    if (loading) return
    setLoading(true)
    clearError()
    try {
      const result = await signInWithGoogle()
      if (result.error) setError(result.error)
    } catch {
      setError("Não foi possível entrar com Google. Tente novamente.")
    } finally {
      setLoading(false)
    }
  }

  // ── E-mail OTP ──
  const handleSendOtp = async () => {
    if (loading || !email.trim() || otpRetrySeconds() > 0) return
    const proof = takeCaptcha()
    if (captchaEnabled && !proof) return
    setLoading(true)
    clearError()
    try {
      const { error: err } = await (proof ? signInWithEmailOtp(email.trim(), proof) : signInWithEmailOtp(email.trim()))
      if (err) setError(err)
      else {
        setOtpSent(true)
        setOtpCode("")
      }
    } catch {
      setError("Não foi possível enviar o código. Tente novamente.")
    } finally {
      if (captchaEnabled) renewChallenge()
      setRetrySeconds(otpRetrySeconds())
      setLoading(false)
    }
  }

  const handleVerifyOtp = async () => {
    if (loading || otpCode.length < EMAIL_CODE_MIN_LENGTH) return
    const proof = takeCaptcha()
    if (captchaEnabled && !proof) return
    setLoading(true)
    clearError()
    try {
      const { error: err } = await (proof ? verifyEmailOtp(email.trim(), otpCode.trim(), proof) : verifyEmailOtp(email.trim(), otpCode.trim()))
      if (err) setError(err)
      else onClose()
    } catch {
      setError("Não foi possível verificar o código. Tente novamente.")
    } finally {
      if (captchaEnabled) renewChallenge()
      setLoading(false)
    }
  }

  // ── Phone ──
  const handlePhone = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (loading) return
    const fields = new FormData(event.currentTarget)
    const number = String(fields.get("phone") ?? "").trim()
    const enteredPassword = String(fields.get("password") ?? "")
    const enteredName = String(fields.get("name") ?? "").trim()
    if (!number || !enteredPassword) {
      setError("Preencha o celular e a senha.")
      return
    }
    if (phoneMode === "signup" && enteredPassword.length < 8) {
      setError("Use uma senha com pelo menos 8 caracteres.")
      return
    }
    const formatted = normalizePhone(number)
    if (!formatted) {
      setError("Informe um telefone válido com DDD ou código internacional.")
      return
    }
    const proof = takeCaptcha()
    if (captchaEnabled && !proof) return
    setLoading(true)
    clearError()

    try {
      const { error: err } =
        phoneMode === "signup"
          ? await signUpWithPhone(
              formatted,
              enteredPassword,
              enteredName || undefined,
              ...(proof ? [proof] as [string] : []),
            )
          : await signInWithPhone(formatted, enteredPassword, ...(proof ? [proof] as [string] : []))

      if (err) setError(err)
      else onClose()
    } catch {
      setError(
        "Não foi possível entrar. Verifique a conexão e tente novamente.",
      )
    } finally {
      if (captchaEnabled) renewChallenge()
      setLoading(false)
    }
  }

  const tabs: {
    id: Tab
    label: string
    icon: string
  }[] = [
    { id: "email", label: "E-mail", icon: "✉️" },
    { id: "phone", label: "Celular", icon: "📱" },
    { id: "google", label: "Google", icon: "G" },
  ]

  return (
    <div
      className="fixed inset-0 z-[1000] flex items-center justify-center bg-ink/40 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        tabIndex={-1}
        aria-modal="true"
        aria-labelledby="auth-modal-title"
        // max-h-full (o fundo tem p-4) + rolagem interna: em janela baixa
        // o diálogo cabe na tela em vez de vazar pelo topo, como já fazem
        // o perfil e o novo aviso. O cabeçalho fixo mantém o ✕ alcançável
        // mesmo com o conteúdo rolado.
        className="animate-drop scroll-thin max-h-full w-full max-w-sm overflow-y-auto border border-line bg-paper shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-line bg-paper px-5 py-3">
          <div>
            <h2 id="auth-modal-title" className="font-display text-lg font-bold">Entrar no ZelaDF</h2>
            <p className="font-mono text-[10px] uppercase tracking-wider text-ash">
              Identifique-se para contribuir
            </p>
          </div>
          <button
            onClick={onClose}
            className="grid h-8 w-8 place-items-center text-ash transition-colors hover:text-ink"
            aria-label="Fechar"
          >
            ✕
          </button>
        </div>

        {/* Tabs */}
        <div className="flex border-b border-line">
          {tabs.map((t) => (
            <button
              key={t.id}
              onClick={() => {
                if (loading) return
                if (captchaEnabled && t.id !== tab) renewChallenge()
                rememberTab(t.id)
                setTab(t.id)
                clearError()
              }}
              className={`flex flex-1 items-center justify-center gap-1.5 py-2.5 font-mono text-[10px] uppercase tracking-wider transition-colors ${
                tab === t.id
                  ? "border-b-2 border-cerrado text-cerrado"
                  : "text-ash hover:text-ink"
              }`}
            >
              <span>{t.icon}</span>
              {t.label}
            </button>
          ))}
        </div>

        {/* Content */}
        <div className="space-y-4 p-5">
          {/* ── Error ── */}
          {error && (
            <div className="border border-terracota/30 bg-terracota/10 px-3 py-2 text-xs text-terracota">
              {error}
            </div>
          )}

          {/* ── Google ── */}
          {tab === "google" && (
            <>
              <p className="text-center text-sm text-ash">
                Use sua conta Google para entrar instantaneamente.
              </p>
              <button
                onClick={handleGoogle}
                disabled={loading}
                className="flex w-full items-center justify-center gap-3 border border-line py-3 font-display text-sm font-semibold transition-colors hover:border-ink hover:bg-concrete disabled:opacity-40"
              >
                <svg viewBox="0 0 24 24" className="h-5 w-5">
                  <path
                    d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z"
                    fill="#4285F4"
                  />
                  <path
                    d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                    fill="#34A853"
                  />
                  <path
                    d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                    fill="#FBBC05"
                  />
                  <path
                    d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                    fill="#EA4335"
                  />
                </svg>
                {loading ? "Redirecionando…" : "Continuar com Google"}
              </button>
            </>
          )}

          {/* ── Email OTP ── */}
          {tab === "email" && !otpSent && (
            <>
              <p className="text-center text-sm text-ash">
                Enviaremos um código de verificação para seu e-mail.
              </p>
              <label className="block">
                <span className="mb-1.5 block font-mono text-[10px] uppercase tracking-[0.16em] text-ash">
                  E-mail
                </span>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="seu@email.com"
                  className={inputCls}
                  onKeyDown={(e) => e.key === "Enter" && handleSendOtp()}
                />
              </label>
              <button
                onClick={handleSendOtp}
                disabled={loading || !email.trim() || retrySeconds > 0}
                className="w-full bg-cerrado py-2.5 font-display text-sm font-semibold text-paper transition-colors hover:bg-cerrado-deep disabled:cursor-not-allowed disabled:opacity-40"
              >
                {loading
                  ? spinner
                  : retrySeconds > 0
                    ? `Enviar código em ${retrySeconds}s`
                    : "Enviar código"}
              </button>
            </>
          )}

          {tab === "email" && otpSent && (
            <>
              <p className="text-center text-sm text-ash">
                Código enviado para{" "}
                <span className="font-semibold text-ink">{email}</span>
              </p>
              <label className="block">
                <span className="mb-1.5 block font-mono text-[10px] uppercase tracking-[0.16em] text-ash">
                  Código de verificação
                </span>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={EMAIL_CODE_MAX_LENGTH}
                  value={otpCode}
                  onChange={(e) =>
                    setOtpCode(
                      e.target.value.replace(/\D/g, "").slice(0, EMAIL_CODE_MAX_LENGTH),
                    )
                  }
                  autoComplete="one-time-code"
                  className={`${inputCls} text-center font-mono text-lg tracking-[0.3em]`}
                  onKeyDown={(e) => e.key === "Enter" && handleVerifyOtp()}
                  autoFocus
                />
              </label>
              <button
                onClick={handleVerifyOtp}
                disabled={loading || otpCode.length < EMAIL_CODE_MIN_LENGTH}
                className="w-full bg-cerrado py-2.5 font-display text-sm font-semibold text-paper transition-colors hover:bg-cerrado-deep disabled:cursor-not-allowed disabled:opacity-40"
              >
                {loading ? spinner : "Verificar"}
              </button>
              <button
                onClick={handleSendOtp}
                disabled={loading || retrySeconds > 0}
                className="w-full py-2 text-center text-xs text-ash underline underline-offset-2 disabled:opacity-40"
              >
                {retrySeconds > 0
                  ? `Reenviar código em ${retrySeconds}s`
                  : "Reenviar código"}
              </button>
              <button
                onClick={() => {
                  if (captchaEnabled) renewChallenge()
                  setOtpSent(false)
                  setOtpCode("")
                  clearError()
                }}
                className="w-full py-2 text-center text-xs text-ash underline underline-offset-2 hover:text-ink"
              >
                Usar outro e-mail
              </button>
            </>
          )}

          {/* ── Phone + Password ── */}
          {tab === "phone" && (
            <form className="space-y-3" onSubmit={handlePhone}>
              <p className="text-center text-sm text-ash">
                {phoneMode === "signup"
                  ? "Crie sua conta com número e senha."
                  : "Entre com seu número e senha."}
              </p>
              <label className="block">
                <span className="mb-1.5 block font-mono text-[10px] uppercase tracking-[0.16em] text-ash">
                  Celular (DDD + número)
                </span>
                <input
                  type="tel"
                  name="phone"
                  required
                  autoComplete="tel"
                  inputMode="tel"
                  placeholder="(61) 99999-9999"
                  onInput={(e) => {
                    applyPhoneMask(e.currentTarget)
                    clearErrorOnEdit()
                  }}
                  onKeyDown={clearErrorOnEditKey}
                  onBlur={(e) => applyPhoneMask(e.currentTarget)}
                  className={inputCls}
                />
              </label>
              {phoneMode === "signup" && (
                <label className="block">
                  <span className="mb-1.5 block font-mono text-[10px] uppercase tracking-[0.16em] text-ash">
                    Nome (opcional)
                  </span>
                  <input
                    type="text"
                    name="name"
                    defaultValue={name}
                    onInput={(e) => setName(e.currentTarget.value)}
                    placeholder="Seu nome"
                    autoComplete="name"
                    className={inputCls}
                  />
                  <span className="mt-1 block text-[11px] leading-relaxed text-ash">
                    Aparece só para você no cabeçalho. Seus avisos continuam
                    assinados como “Cidadão”.
                  </span>
                </label>
              )}
              <label className="block">
                <span className="mb-1.5 block font-mono text-[10px] uppercase tracking-[0.16em] text-ash">
                  Senha{phoneMode === "signup" ? " (mínimo 8 caracteres)" : ""}
                </span>
                <input
                  type="password"
                  name="password"
                  required
                  minLength={phoneMode === "signup" ? 8 : undefined}
                  autoComplete={
                    phoneMode === "signup" ? "new-password" : "current-password"
                  }
                  placeholder="Sua senha"
                  onInput={clearErrorOnEdit}
                  onKeyDown={clearErrorOnEditKey}
                  className={inputCls}
                />
              </label>
              <button
                type="submit"
                disabled={loading}
                className="w-full bg-cerrado py-2.5 font-display text-sm font-semibold text-paper transition-colors hover:bg-cerrado-deep disabled:cursor-not-allowed disabled:opacity-40"
              >
                {loading
                  ? spinner
                  : phoneMode === "signup"
                    ? "Criar conta"
                    : "Entrar"}
              </button>
              <button
                type="button"
                onClick={() => {
                  if (loading) return
                  if (captchaEnabled) renewChallenge()
                  setPhoneMode(phoneMode === "login" ? "signup" : "login")
                  clearError()
                }}
                className="w-full py-2 text-center text-xs text-ash underline underline-offset-2 hover:text-ink"
              >
                {phoneMode === "login"
                  ? "Não tem conta? Criar agora"
                  : "Já tem conta? Entrar"}
              </button>
            </form>
          )}

          {captchaEnabled && tab !== "google" && (
            <TurnstileChallenge key={challenge} onToken={token => { captcha.current = token }} />
          )}
          <p className="border-t border-line pt-3 text-center text-xs leading-relaxed text-ink/80">
            Seus dados de conta são usados para autenticação e não são exibidos
            como autoria pública. Consulte a{" "}
            <a
              href={PRIVACY_POLICY_URL}
              target="_blank"
              rel="noreferrer"
              className="font-semibold text-cerrado underline underline-offset-2"
            >
              Política de Privacidade
            </a>
            .
          </p>
        </div>
      </div>
    </div>
  )
}

const inputCls =
  "w-full border border-line bg-concrete/40 px-3 py-2.5 text-sm text-ink outline-none transition-colors placeholder:text-ash/70 focus:border-cerrado focus:bg-paper"

const spinner = (
  <span className="flex items-center justify-center gap-2">
    <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-paper border-t-transparent" />
    Aguarde…
  </span>
)
