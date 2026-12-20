import { useEffect, useState } from "react"
import type { User } from "@supabase/supabase-js"
import { CommunityBlocks } from "./CommunitySafety"
import { STATUS_LABEL, type Report } from "./data"
import {
  accountTypeLabel,
  PROFILE_NAME_MAX_LENGTH,
  PROFILE_NAME_TOO_LONG_MESSAGE,
} from "./lib/privacy"

/**
 * Perfil da conta autenticada. Mostra somente o rótulo privado da conta
 * (nunca exibido como autoria pública — avisos continuam assinados como
 * "Cidadão") e atalhos para os próprios avisos e a saída.
 */
export function ProfilePanel({
  user,
  displayName,
  showMyReports,
  reports,
  onShowMyReports,
  onSelectReport,
  onBlocksChanged,
  onUpdateDisplayName,
  onSignOut,
  onClose,
}: {
  user: User
  displayName: string
  showMyReports: boolean
  reports: Report[] | null
  onShowMyReports: () => void
  onSelectReport: (id: string) => void
  onBlocksChanged: () => void
  onUpdateDisplayName: (
    name: string | null,
  ) => Promise<{ error: string | null }>
  onSignOut: () => void
  onClose: () => void
}) {
  const accountType = accountTypeLabel(user)
  const initial = displayName.charAt(0).toUpperCase()
  // O nome editável é o armazenado em user_metadata.full_name — nunca o
  // displayName, que pode ser um fallback ("Conta por celular", e-mail).
  const storedName =
    typeof user.user_metadata?.full_name === "string"
      ? user.user_metadata.full_name
      : ""
  const [name, setName] = useState(storedName)
  const [savingName, setSavingName] = useState(false)
  const [nameError, setNameError] = useState<string | null>(null)
  // Confirmação transitória do salvamento: sem ela, só o cabeçalho mudava e
  // os botões voltavam a desabilitar, sem sinal visível de que salvou.
  const [nameSaved, setNameSaved] = useState<string | null>(null)

  useEffect(() => {
    if (!nameSaved) return
    const timer = setTimeout(() => setNameSaved(null), 4000)
    return () => clearTimeout(timer)
  }, [nameSaved])

  // Escape fecha, como o clique no fundo e como no diálogo de login.
  // Fase de captura para nenhum elemento intermediário reter o evento.
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault()
        onClose()
      }
    }
    window.addEventListener("keydown", handleKeyDown, true)
    return () => window.removeEventListener("keydown", handleKeyDown, true)
  }, [onClose])
  const nameUnchanged = name.trim() === storedName.trim()
  // O maxLength corta digitar/colar além do teto em silêncio; o contador
  // e o aviso de limite tornam esse corte visível antes de salvar.
  const nameAtLimit = name.length >= PROFILE_NAME_MAX_LENGTH
  // Somente os avisos da própria conta, limitados à área do mapa carregada
  // (até 200 avisos); sem nova busca — usa os reports já carregados no App.
  const myReports = reports?.filter((report) => report.isOwner)

  const saveName = async () => {
    if (nameUnchanged || savingName) return
    // O maxLength do campo já barra digitar além do teto; esta checagem
    // cobre um nome armazenado mais longo (ex.: vindo do provedor) e
    // garante o aviso em português sem chamar o serviço.
    if (name.trim().length > PROFILE_NAME_MAX_LENGTH) {
      setNameSaved(null)
      setNameError(PROFILE_NAME_TOO_LONG_MESSAGE)
      return
    }
    setSavingName(true)
    setNameError(null)
    setNameSaved(null)
    try {
      const trimmed = name.trim()
      const { error } = await onUpdateDisplayName(trimmed || null)
      if (error) setNameError(error)
      else setNameSaved(trimmed ? "Nome salvo." : "Nome removido.")
    } catch {
      setNameError("Não foi possível salvar o nome. Tente novamente.")
    } finally {
      setSavingName(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-[1000] flex items-center justify-center bg-ink/40 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label="Perfil e meus avisos"
        className="animate-drop scroll-thin max-h-[90dvh] w-full max-w-sm overflow-y-auto border border-line bg-paper shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Cabeçalho fixo: o ✕ continua alcançável com o conteúdo rolado
            em janela baixa. */}
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-line bg-paper px-5 py-3">
          <h2 className="font-display text-lg font-bold">Perfil</h2>
          <button
            type="button"
            onClick={onClose}
            className="grid h-8 w-8 place-items-center text-ash transition-colors hover:text-ink"
            aria-label="Fechar perfil"
          >
            ✕
          </button>
        </div>

        <div className="space-y-5 p-5">
          <div className="flex items-center gap-3">
            <div className="grid h-11 w-11 shrink-0 place-items-center bg-cerrado font-display text-lg font-bold text-paper">
              {initial}
            </div>
            <div className="min-w-0 leading-tight">
              <p className="truncate font-display text-base font-semibold text-ink">
                {displayName}
              </p>
              {accountType && (
                <p className="mt-0.5 font-mono text-[10px] uppercase tracking-wider text-ash">
                  {accountType}
                </p>
              )}
            </div>
          </div>

          <div>
            <div className="mb-1.5 flex items-baseline justify-between gap-3">
              <label
                htmlFor="profile-name"
                className="block font-mono text-[10px] uppercase tracking-[0.16em] text-ash"
              >
                Nome
              </label>
              <span
                id="profile-name-counter"
                className={`shrink-0 font-mono text-[10px] tracking-wider ${
                  nameAtLimit ? "font-semibold text-terracota" : "text-ash"
                }`}
              >
                {name.length}/{PROFILE_NAME_MAX_LENGTH} caracteres
              </span>
            </div>
            <input
              id="profile-name"
              aria-label="Nome"
              aria-describedby="profile-name-help profile-name-counter"
              value={name}
              maxLength={PROFILE_NAME_MAX_LENGTH}
              onChange={(e) => {
                setName(e.target.value)
                setNameSaved(null)
                setNameError(null)
              }}
              disabled={savingName}
              className={`w-full border bg-paper px-3 py-2.5 text-sm text-ink disabled:opacity-50 ${
                nameAtLimit ? "border-terracota" : "border-line"
              }`}
            />
            {nameAtLimit && (
              <p
                aria-live="polite"
                className="mt-1.5 text-xs font-semibold leading-relaxed text-terracota"
              >
                {name.length > PROFILE_NAME_MAX_LENGTH
                  ? PROFILE_NAME_TOO_LONG_MESSAGE
                  : `Limite de ${PROFILE_NAME_MAX_LENGTH} caracteres atingido — o nome não aceita mais caracteres.`}
              </p>
            )}
            <p
              id="profile-name-help"
              className="mt-1.5 text-xs leading-relaxed text-ash"
            >
              Seu nome é privado e só aparece para você, com no máximo{" "}
              {PROFILE_NAME_MAX_LENGTH} caracteres. Os avisos continuam
              assinados como “Cidadão”.
            </p>
            <div className="mt-2 flex gap-2">
              <button
                type="button"
                onClick={() => void saveName()}
                disabled={nameUnchanged || savingName}
                className="border border-cerrado bg-cerrado px-3 py-2 font-display text-sm font-semibold text-paper transition-colors disabled:opacity-50"
              >
                {savingName ? "Salvando…" : "Salvar nome"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setName(storedName)
                  setNameError(null)
                  setNameSaved(null)
                }}
                disabled={name === storedName || savingName}
                className="border border-line px-3 py-2 font-display text-sm font-semibold text-ink transition-colors hover:border-cerrado hover:text-cerrado disabled:opacity-50"
              >
                Cancelar
              </button>
            </div>
            {nameError && (
              <p role="alert" className="mt-2 text-sm text-terracota">
                {nameError}
              </p>
            )}
            {nameSaved && (
              <p role="status" className="mt-2 text-sm text-cerrado">
                {nameSaved}
              </p>
            )}
          </div>

          <div>
            <p className="mb-1.5 font-mono text-[10px] uppercase tracking-[0.16em] text-ash">
              Meus avisos
            </p>
            <button
              type="button"
              onClick={onShowMyReports}
              aria-pressed={showMyReports}
              className={`w-full border px-3 py-2.5 text-left font-display text-sm font-semibold transition-colors ${
                showMyReports
                  ? "border-cerrado bg-cerrado text-paper"
                  : "border-line text-ink hover:border-cerrado hover:text-cerrado"
              }`}
            >
              👤 Meus avisos
            </button>
            <p className="mt-1.5 text-xs leading-relaxed text-ash">
              Mostra somente os seus avisos nesta área do mapa.
            </p>
            {myReports === undefined ? null : myReports.length > 0 ? (
              <ul className="mt-3 space-y-2">
                {myReports.map((report) => (
                  <li key={report.id}>
                    <button
                      type="button"
                      onClick={() => onSelectReport(report.id)}
                      className="w-full border border-line px-3 py-2 text-left transition-colors hover:border-cerrado"
                    >
                      <span className="block font-display text-sm font-semibold text-ink">
                        {report.title}
                      </span>
                      <span className="mt-0.5 block text-xs text-ash">
                        {report.ra} · {STATUS_LABEL[report.status]}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-1.5 text-xs leading-relaxed text-ash">
                Você ainda não tem avisos nesta área do mapa.
              </p>
            )}
          </div>

          <CommunityBlocks onChanged={onBlocksChanged} />

          <button
            type="button"
            onClick={onSignOut}
            className="w-full border border-line py-2.5 font-display text-sm font-semibold text-ink transition-colors hover:border-terracota hover:text-terracota"
          >
            Sair
          </button>
        </div>
      </div>
    </div>
  )
}
