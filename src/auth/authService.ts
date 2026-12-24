import type { SupabaseClient } from "@supabase/supabase-js"
import { logger } from "../lib/observability"
import {
  PROFILE_NAME_MAX_LENGTH,
  PROFILE_NAME_TOO_LONG_MESSAGE,
} from "../lib/privacy"
import { otpRetrySeconds, startOtpCooldown } from "./otpCooldown"

type AuthGateway = Pick<SupabaseClient["auth"], "signInWithOAuth" | "signInWithOtp" | "verifyOtp" | "signUp" | "signInWithPassword" | "signOut" | "updateUser">

export type AuthOperationResult = { error: string | null }

/**
 * Traduz mensagens de erro do Supabase para português, com uma próxima ação.
 * Mensagens desconhecidas caem no texto genérico; o detalhe técnico fica só
 * no log (o sanitizador do logger descarta a mensagem original, que pode
 * conter dados da conta, como o e-mail) e nunca chega à interface.
 */
export function translateAuthError(message: string | null): string | null {
  if (!message) return null
  const lower = message.toLowerCase()
  if (lower.includes("captcha")) return "Não foi possível validar a verificação de segurança. Tente novamente."
  if (lower.includes("email address") && lower.includes("is invalid")) {
    return "Digite um e-mail válido para receber o código."
  }
  if (lower.includes("user already registered")) {
    // Mensagem genérica de propósito: confirmar que o número já tem conta
    // permitiria enumerar quais números estão cadastrados no ZelaDF.
    return "Não foi possível criar a conta com esse número. Se você já tem conta, use “Já tem conta? Entrar”."
  }
  if (lower.includes("invalid login credentials")) {
    return "Número ou senha incorretos. Verifique os dados ou crie uma conta."
  }
  if (lower.includes("token has expired or is invalid")) {
    return "Código inválido ou expirado. Confira o código ou solicite outro."
  }
  if (
    lower.includes("failed to fetch") ||
    lower.includes("network error") ||
    lower.includes("network request failed")
  ) {
    return "Não foi possível conectar ao servidor. Verifique sua conexão e tente novamente."
  }
  if (lower.includes("rate limit") || lower.includes("too many requests")) {
    return "Muitas tentativas. Aguarde um pouco e tente novamente."
  }
  logger.warn("auth error sem tradução", { error: new Error(message) })
  return "Não foi possível concluir. Tente novamente."
}

const notConfigured = (): AuthOperationResult => ({
  error: "Supabase não configurado",
})

export function createAuthService(auth: AuthGateway | null) {
  let otpSending = false
  return {
    async signInWithGoogle(redirectTo: string): Promise<AuthOperationResult> {
      if (!auth) return notConfigured()
      const { error } = await auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo },
      })
      return { error: translateAuthError(error?.message ?? null) }
    },

    async startNativeGoogleOAuth(redirectTo: string): Promise<{
      error: string | null
      url: string | null
      flowId: string | null
    }> {
      if (!auth) return { ...notConfigured(), url: null, flowId: null }
      const { data, error } = await auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo, skipBrowserRedirect: true },
      })
      return {
        error: translateAuthError(error?.message ?? null),
        url: data.url,
        flowId: data.flowId ?? null,
      }
    },

    async signInWithEmailOtp(email: string, captchaToken?: string): Promise<AuthOperationResult> {
      if (!auth) return notConfigured()
      const seconds = otpRetrySeconds()
      if (otpSending)
        return { error: "Aguarde o envio do código em andamento." }
      if (seconds > 0)
        return { error: `Aguarde ${seconds}s para enviar outro código.` }
      otpSending = true
      try {
        const { error } = await auth.signInWithOtp({ email, ...(captchaToken ? { options: { captchaToken } } : {}) })
        if (!error || error.status === 429) startOtpCooldown()
        return { error: translateAuthError(error?.message ?? null) }
      } catch {
        return {
          error:
            "Não foi possível enviar o código. Verifique a conexão e tente novamente.",
        }
      } finally {
        otpSending = false
      }
    },

    async verifyEmailOtp(
      email: string,
      token: string,
      captchaToken?: string,
    ): Promise<AuthOperationResult> {
      if (!auth) return notConfigured()
      const { error } = await auth.verifyOtp({ email, token, type: "email", ...(captchaToken ? { options: { captchaToken } } : {}) })
      return { error: translateAuthError(error?.message ?? null) }
    },

    async signUpWithPhone(
      phone: string,
      password: string,
      name?: string,
      captchaToken?: string,
    ): Promise<AuthOperationResult> {
      if (!auth) return notConfigured()
      // O nome é opcional e vai somente para user_metadata (full_name), onde
      // já alimenta o rótulo privado da conta. Sem nome, a chamada mantém
      // exatamente o formato anterior. Nada é exibido como autoria pública.
      const fullName = name?.trim()
      if (fullName && fullName.length > PROFILE_NAME_MAX_LENGTH) {
        return { error: PROFILE_NAME_TOO_LONG_MESSAGE }
      }
      const options = { ...(fullName ? { data: { full_name: fullName } } : {}), ...(captchaToken ? { captchaToken } : {}) }
      const { error } = await auth.signUp({ phone, password, ...(Object.keys(options).length ? { options } : {}) })
      return { error: translateAuthError(error?.message ?? null) }
    },

    async signInWithPhone(
      phone: string,
      password: string,
      captchaToken?: string,
    ): Promise<AuthOperationResult> {
      if (!auth) return notConfigured()
      const { error } = await auth.signInWithPassword({ phone, password, ...(captchaToken ? { options: { captchaToken } } : {}) })
      return { error: translateAuthError(error?.message ?? null) }
    },

    async updateDisplayName(name: string): Promise<AuthOperationResult> {
      if (!auth) return notConfigured()
      // O nome é privado: vai somente para user_metadata (full_name), onde
      // já alimenta o rótulo da conta. Limpar o nome grava null para o
      // rótulo voltar ao fallback. Nada é exibido como autoria pública.
      const fullName = name.trim() || null
      if (fullName && fullName.length > PROFILE_NAME_MAX_LENGTH) {
        return { error: PROFILE_NAME_TOO_LONG_MESSAGE }
      }
      const { error } = await auth.updateUser({
        data: { full_name: fullName },
      })
      return { error: translateAuthError(error?.message ?? null) }
    },

    async signOut(): Promise<AuthOperationResult> {
      if (!auth) return notConfigured()
      try {
        const { error } = await auth.signOut()
        return { error: translateAuthError(error?.message ?? null) }
      } catch {
        return {
          error:
            "Não foi possível conectar ao servidor. Verifique sua conexão e tente novamente.",
        }
      }
    },
  }
}
