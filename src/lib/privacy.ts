import type { User } from "@supabase/supabase-js"

export const PRIVACY_POLICY_URL = "./privacy.html"
export const PUBLIC_AUTHOR_NAME = "Cidadão"

/**
 * Teto do nome privado da conta (user_metadata.full_name), aplicado só no
 * cliente: não há constraint equivalente no banco, então isto limita o
 * cliente oficial, não é uma barreira de segurança. O nome nunca é
 * autoria pública — os avisos continuam assinados como "Cidadão".
 */
export const PROFILE_NAME_MAX_LENGTH = 80
export const PROFILE_NAME_TOO_LONG_MESSAGE = `O nome pode ter no máximo ${PROFILE_NAME_MAX_LENGTH} caracteres.`

function metadataText(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null
}

/** Rótulo privado da conta, exibido somente para o próprio usuário no cabeçalho. */
export function accountDisplayName(user: User | null): string {
  if (!user) return PUBLIC_AUTHOR_NAME

  const fullName = metadataText(user.user_metadata?.full_name)
  if (fullName) return fullName

  const name = metadataText(user.user_metadata?.name)
  if (name) return name

  if (user.email) return user.email.split("@")[0] || "Conta por e-mail"
  if (user.phone) return "Conta por celular"
  return PUBLIC_AUTHOR_NAME
}

/** Tipo da conta, exibido somente para o próprio usuário no perfil. */
export function accountTypeLabel(user: User | null): string | null {
  if (!user) return null

  const provider = user.app_metadata?.provider
  if (provider === "google") return "Conta Google"
  if (provider === "phone" || user.phone) return "Conta por celular"
  if (provider === "email" || user.email) return "Conta por e-mail"
  return null
}
