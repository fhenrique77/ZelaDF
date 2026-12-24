// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createAuthService, translateAuthError } from "./authService"
import { otpRetrySeconds } from "./otpCooldown"

let clock = Date.now()
beforeEach(() => {
  vi.useFakeTimers()
  clock += 120_000
  vi.setSystemTime(clock)
  const storage = new Map<string, string>()
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  })
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function createGateway() {
  return {
    signInWithOAuth: vi.fn().mockResolvedValue({ data: {}, error: null }),
    signInWithOtp: vi.fn().mockResolvedValue({ data: {}, error: null }),
    verifyOtp: vi.fn().mockResolvedValue({ data: {}, error: null }),
    signUp: vi.fn().mockResolvedValue({ data: {}, error: null }),
    signInWithPassword: vi.fn().mockResolvedValue({ data: {}, error: null }),
    signOut: vi.fn().mockResolvedValue({ error: null }),
    updateUser: vi.fn().mockResolvedValue({ data: {}, error: null }),
  }
}

describe("authService", () => {
  it("encaminha captchaToken sem alterar nome privado ou OAuth", async () => {
    const gateway = createGateway()
    const auth = createAuthService(gateway as never)
    await auth.signInWithEmailOtp("user@example.com", "one-use")
    await auth.verifyEmailOtp("user@example.com", "123456", "second-use")
    await auth.signUpWithPhone("+5561999999999", "password", "Nome", "third-use")
    await auth.signInWithPhone("+5561999999999", "password", "fourth-use")
    expect(gateway.signInWithOtp).toHaveBeenCalledWith({email: "user@example.com", options: {captchaToken: "one-use"}})
    expect(gateway.verifyOtp).toHaveBeenCalledWith({email: "user@example.com", token: "123456", type: "email", options: {captchaToken: "second-use"}})
    expect(gateway.signUp).toHaveBeenCalledWith({phone: "+5561999999999", password: "password", options: {data: {full_name: "Nome"}, captchaToken: "third-use"}})
    expect(gateway.signInWithPassword).toHaveBeenCalledWith({phone: "+5561999999999", password: "password", options: {captchaToken: "fourth-use"}})
  })
  it("preserva a espera entre instâncias e libera o reenvio após 60s", async () => {
    const gateway = createGateway()
    await createAuthService(gateway as never).signInWithEmailOtp(
      "user@example.com",
    )
    const reopened = createAuthService(gateway as never)
    expect(
      (await reopened.signInWithEmailOtp("user@example.com")).error,
    ).toContain("60s")
    expect(gateway.signInWithOtp).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(60_000)
    expect(otpRetrySeconds()).toBe(0)
    expect(localStorage.getItem("zeladf:otp-retry-at")).toBeNull()
    expect(
      (await reopened.signInWithEmailOtp("user@example.com")).error,
    ).toBeNull()
    expect(gateway.signInWithOtp).toHaveBeenCalledTimes(2)
  })

  it("bloqueia um segundo envio enquanto o primeiro ainda está pendente", async () => {
    const gateway = createGateway()
    let finish = (_value: unknown): void => {
      throw new Error("Envio não iniciado")
    }
    gateway.signInWithOtp.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve
      }),
    )
    const auth = createAuthService(gateway as never)
    const pending = auth.signInWithEmailOtp("user@example.com")
    expect((await auth.signInWithEmailOtp("user@example.com")).error).toContain(
      "em andamento",
    )
    finish({ error: null })
    await pending
    expect(gateway.signInWithOtp).toHaveBeenCalledTimes(1)
  })

  it("permite nova tentativa após falha de rede e respeita o limite 429", async () => {
    const gateway = createGateway()
    gateway.signInWithOtp
      .mockRejectedValueOnce(new Error("network"))
      .mockResolvedValueOnce({
        error: { message: "rate limited", status: 429 },
      })
    const auth = createAuthService(gateway as never)
    expect((await auth.signInWithEmailOtp("user@example.com")).error).toContain(
      "conexão",
    )
    expect(otpRetrySeconds()).toBe(0)
    expect((await auth.signInWithEmailOtp("user@example.com")).error).toBe(
      "Muitas tentativas. Aguarde um pouco e tente novamente.",
    )
    expect(otpRetrySeconds()).toBe(60)
  })

  it("mantém a espera quando o armazenamento está bloqueado", async () => {
    vi.spyOn(localStorage, "getItem").mockImplementation(() => {
      throw new Error("blocked")
    })
    vi.spyOn(localStorage, "setItem").mockImplementation(() => {
      throw new Error("blocked")
    })
    const auth = createAuthService(createGateway() as never)
    expect((await auth.signInWithEmailOtp("user@example.com")).error).toBeNull()
    expect(otpRetrySeconds()).toBe(60)
  })
  it("retorna erro previsível quando o Supabase não está configurado", async () => {
    const auth = createAuthService(null)

    await expect(auth.signInWithEmailOtp("user@example.com")).resolves.toEqual({
      error: "Supabase não configurado",
    })
  })

  it("encaminha os contratos de Google e OTP", async () => {
    const gateway = createGateway()
    const auth = createAuthService(gateway as never)

    await auth.signInWithGoogle("https://zeladf.example/auth")
    await auth.signInWithEmailOtp("user@example.com")
    await auth.verifyEmailOtp("user@example.com", "123456")

    expect(gateway.signInWithOAuth).toHaveBeenCalledWith({
      provider: "google",
      options: { redirectTo: "https://zeladf.example/auth" },
    })
    expect(gateway.signInWithOtp).toHaveBeenCalledWith({
      email: "user@example.com",
    })
    expect(gateway.verifyOtp).toHaveBeenCalledWith({
      email: "user@example.com",
      token: "123456",
      type: "email",
    })
  })
  it("starts native Google OAuth without navigating the WebView", async () => {
    const gateway = createGateway()
    gateway.signInWithOAuth.mockResolvedValue({
      data: { url: "https://auth.example/authorize", flowId: "flow-12345678" },
      error: null,
    })
    const auth = createAuthService(gateway as never)
    expect(
      await auth.startNativeGoogleOAuth("com.zeladf.app://auth-callback"),
    ).toEqual({
      error: null,
      url: "https://auth.example/authorize",
      flowId: "flow-12345678",
    })
    expect(gateway.signInWithOAuth).toHaveBeenCalledWith({
      provider: "google",
      options: {
        redirectTo: "com.zeladf.app://auth-callback",
        skipBrowserRedirect: true,
      },
    })
  })

  it("encaminha cadastro, login por telefone e logout", async () => {
    const gateway = createGateway()
    const auth = createAuthService(gateway as never)

    await auth.signUpWithPhone("+5561999999999", "password")
    await auth.signInWithPhone("+5561999999999", "password")
    await auth.signOut()

    expect(gateway.signUp).toHaveBeenCalledWith({
      phone: "+5561999999999",
      password: "password",
    })
    expect(gateway.signInWithPassword).toHaveBeenCalledWith({
      phone: "+5561999999999",
      password: "password",
    })
    expect(gateway.signOut).toHaveBeenCalledOnce()
  })

  it("propaga o erro de logout em português, inclusive falha de rede lançada", async () => {
    const gateway = createGateway()
    const auth = createAuthService(gateway as never)

    gateway.signOut.mockResolvedValueOnce({
      error: { message: "Failed to fetch" },
    })
    expect((await auth.signOut()).error).toContain(
      "Não foi possível conectar ao servidor",
    )

    gateway.signOut.mockRejectedValueOnce(new Error("Failed to fetch"))
    expect((await auth.signOut()).error).toContain(
      "Não foi possível conectar ao servidor",
    )

    expect((await auth.signOut()).error).toBeNull()
  })

  it("envia o nome como full_name no cadastro por telefone e mantém a chamada antiga sem nome", async () => {
    const gateway = createGateway()
    const auth = createAuthService(gateway as never)

    await auth.signUpWithPhone("+5561999999999", "password", "Maria da Silva")
    expect(gateway.signUp).toHaveBeenCalledWith({
      phone: "+5561999999999",
      password: "password",
      options: { data: { full_name: "Maria da Silva" } },
    })

    await auth.signUpWithPhone("+5561999999999", "password", "   ")
    expect(gateway.signUp).toHaveBeenLastCalledWith({
      phone: "+5561999999999",
      password: "password",
    })
  })

  it("atualiza o nome exibido via full_name e limpa com null quando vazio", async () => {
    const gateway = createGateway()
    const auth = createAuthService(gateway as never)

    await auth.updateDisplayName("  Maria da Silva  ")
    expect(gateway.updateUser).toHaveBeenCalledWith({
      data: { full_name: "Maria da Silva" },
    })

    await auth.updateDisplayName("   ")
    expect(gateway.updateUser).toHaveBeenLastCalledWith({
      data: { full_name: null },
    })
  })

  it("recusa nome acima de 80 caracteres sem chamar o Supabase", async () => {
    const gateway = createGateway()
    const auth = createAuthService(gateway as never)
    const tooLong = "a".repeat(81)

    await expect(auth.updateDisplayName(tooLong)).resolves.toEqual({
      error: "O nome pode ter no máximo 80 caracteres.",
    })
    expect(gateway.updateUser).not.toHaveBeenCalled()

    await expect(
      auth.signUpWithPhone("+5561999999999", "password", tooLong),
    ).resolves.toEqual({
      error: "O nome pode ter no máximo 80 caracteres.",
    })
    expect(gateway.signUp).not.toHaveBeenCalled()

    await expect(
      auth.updateDisplayName("a".repeat(80)),
    ).resolves.toEqual({ error: null })
    expect(gateway.updateUser).toHaveBeenCalledWith({
      data: { full_name: "a".repeat(80) },
    })
  })

  it("retorna erro previsível ao atualizar o nome sem Supabase configurado", async () => {
    const auth = createAuthService(null)

    await expect(auth.updateDisplayName("Maria da Silva")).resolves.toEqual({
      error: "Supabase não configurado",
    })
  })

  it("traduz mensagens de erro do provedor para português", async () => {
    const gateway = createGateway()
    gateway.signInWithOtp.mockResolvedValue({
      data: {},
      error: { message: "rate limited" },
    })
    const auth = createAuthService(gateway as never)

    await expect(auth.signInWithEmailOtp("user@example.com")).resolves.toEqual({
      error: "Muitas tentativas. Aguarde um pouco e tente novamente.",
    })
  })

  it("devolve erro genérico em português para mensagem desconhecida do provedor", async () => {
    const gateway = createGateway()
    gateway.signInWithPassword.mockResolvedValue({
      data: {},
      error: { message: "Unexpected provider failure" },
    })
    const auth = createAuthService(gateway as never)

    await expect(
      auth.signInWithPhone("+5561999999999", "password"),
    ).resolves.toEqual({
      error: "Não foi possível concluir. Tente novamente.",
    })
  })
})

describe("translateAuthError", () => {
  it.each([
    [
      'Email address "teste.muse@example.com" is invalid',
      "Digite um e-mail válido para receber o código.",
    ],
    [
      "User already registered",
      "Não foi possível criar a conta com esse número. Se você já tem conta, use “Já tem conta? Entrar”.",
    ],
    [
      "Invalid login credentials",
      "Número ou senha incorretos. Verifique os dados ou crie uma conta.",
    ],
    [
      "Failed to fetch",
      "Não foi possível conectar ao servidor. Verifique sua conexão e tente novamente.",
    ],
    [
      "rate limited",
      "Muitas tentativas. Aguarde um pouco e tente novamente.",
    ],
    [
      "Too many requests",
      "Muitas tentativas. Aguarde um pouco e tente novamente.",
    ],
    [
      "something unexpected happened",
      "Não foi possível concluir. Tente novamente.",
    ],
    [
      "Token has expired or is invalid",
      "Código inválido ou expirado. Confira o código ou solicite outro.",
    ],
    [
      "Aguarde antes de tentar novamente para synthetic@example.invalid",
      "Não foi possível concluir. Tente novamente.",
    ],
    [null, null],
  ])("traduz %s para %s", (input, expected) => {
    expect(translateAuthError(input as string | null)).toBe(expected)
  })
})
