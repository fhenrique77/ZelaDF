import type { SupabaseClient } from "@supabase/supabase-js"
import { logger } from "../lib/observability"
import { otpRetrySeconds, startOtpCooldown } from "./otpCooldown"

type AuthGateway = Pick<SupabaseClient["auth"], "signInWithOAuth" | "signInWithOtp" | "verifyOtp" | "signUp" | "signInWithPassword" | "signOut">

export type AuthOperationResult = { error: string | null }

/**
 * Traduz mensagens de erro do Supabase para português, com uma próxima ação.
 * Mensagens já em português geradas pelo próprio serviço passam sem alteração.
 * Mensagens desconhecidas caem no texto genérico; o detalhe técnico fica só
 * no log (o sanitizador do logger descarta a mensagem original, que pode
 * conter dados da conta, como o e-mail) e nunca chega à interface.
 */
export function translateAuthError(message: string | null): string | null {
  if (!message) return null
  if (
    message === "Supabase não configurado" ||
    message.startsWith("Aguarde ") ||
    message.startsWith("Não foi possível enviar o código.")
  ) {
    return message
  }
  const lower = message.toLowerCase()
  if (lower.includes("email address") && lower.includes("is invalid")) {
    return "Digite um e-mail válido para receber o código."
  }
  if (lower.includes("user already registered")) {
    return "Já existe uma conta com esse número. Use “Já tem conta? Entrar”."
  }
  if (lower.includes("invalid login credentials")) {
    return "Número ou senha incorretos. Verifique os dados ou crie uma conta."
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

    async signInWithEmailOtp(email: string): Promise<AuthOperationResult> {
      if (!auth) return notConfigured()
      const seconds = otpRetrySeconds()
      if (otpSending)
        return { error: "Aguarde o envio do código em andamento." }
      if (seconds > 0)
        return { error: `Aguarde ${seconds}s para enviar outro código.` }
      otpSending = true
      try {
        const { error } = await auth.signInWithOtp({ email })
        if (!error || error.status === 429) startOtpCooldown()
        return { error: translateAuthError(error?.message ?? null) }
      } catch {
        return {
          error: translateAuthError(
            "Não foi possível enviar o código. Verifique a conexão e tente novamente.",
          ),
        }
      } finally {
        otpSending = false
      }
    },

    async verifyEmailOtp(
      email: string,
      token: string,
    ): Promise<AuthOperationResult> {
      if (!auth) return notConfigured()
      const { error } = await auth.verifyOtp({ email, token, type: "email" })
      return { error: translateAuthError(error?.message ?? null) }
    },

    async signUpWithPhone(
      phone: string,
      password: string,
    ): Promise<AuthOperationResult> {
      if (!auth) return notConfigured()
      const { error } = await auth.signUp({ phone, password })
      return { error: translateAuthError(error?.message ?? null) }
    },

    async signInWithPhone(
      phone: string,
      password: string,
    ): Promise<AuthOperationResult> {
      if (!auth) return notConfigured()
      const { error } = await auth.signInWithPassword({ phone, password })
      return { error: translateAuthError(error?.message ?? null) }
    },

    async signOut(): Promise<AuthOperationResult> {
      if (!auth) return notConfigured()
      const { error } = await auth.signOut()
      return { error: translateAuthError(error?.message ?? null) }
    },
  }
}
