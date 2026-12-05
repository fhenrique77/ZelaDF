import type { User } from "@supabase/supabase-js"
import { AccountDeletionEntry } from "./AccountDeletion"
import { accountTypeLabel } from "./lib/privacy"

/**
 * Perfil da conta autenticada. Mostra somente o rótulo privado da conta
 * (nunca exibido como autoria pública — avisos continuam assinados como
 * "Cidadão") e atalhos para os próprios avisos, a exclusão da conta e a
 * saída. A lista de avisos usa o filtro existente de "Meus avisos"; nenhum
 * caminho novo de consulta é criado aqui.
 */
export function ProfilePanel({
  user,
  displayName,
  myReportsCount,
  showMyReports,
  onShowMyReports,
  onSignOut,
  onClose,
  onContentChanged,
}: {
  user: User
  displayName: string
  myReportsCount: number
  showMyReports: boolean
  onShowMyReports: () => void
  onSignOut: () => void
  onClose: () => void
  onContentChanged?: () => void
}) {
  const accountType = accountTypeLabel(user)
  const initial = displayName.charAt(0).toUpperCase()

  return (
    <div
      className="fixed inset-0 z-[1000] flex items-center justify-center bg-ink/40 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label="Perfil e meus avisos"
        className="animate-drop w-full max-w-sm border border-line bg-paper shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-line px-5 py-3">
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
              👤 Meus avisos ({myReportsCount})
            </button>
            <p className="mt-1.5 text-xs leading-relaxed text-ash">
              Mostra somente os seus avisos nesta área do mapa.
            </p>
          </div>

          <div className="border-t border-line pt-4">
            <p className="mb-1.5 font-mono text-[10px] uppercase tracking-[0.16em] text-ash">
              Conta
            </p>
            <p className="text-xs leading-relaxed text-ash">
              Solicitar a exclusão da conta e dos dados associados.
            </p>
            <div className="mt-1">
              <AccountDeletionEntry
                key={user.id}
                onContentChanged={onContentChanged}
              />
            </div>
          </div>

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
