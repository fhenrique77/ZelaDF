import type { VercelRequest, VercelResponse } from "@vercel/node"
import { afterEach, describe, expect, it, vi } from "vitest"
import { cert, getApps, initializeApp } from "firebase-admin/app"
import { getMessaging } from "firebase-admin/messaging"
import { createClient } from "@supabase/supabase-js"
import handler from "./send-push"

vi.mock("firebase-admin/app", () => ({
  cert: vi.fn(() => "fake-credential"),
  getApps: vi.fn(() => []),
  initializeApp: vi.fn(() => "fake-app"),
}))
vi.mock("firebase-admin/messaging", () => ({ getMessaging: vi.fn() }))
vi.mock("@supabase/supabase-js", () => ({ createClient: vi.fn() }))

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

it("consulta reivindicação e tokens no Supabase, envia no FCM e remove apenas token inválido", async () => {
  vi.stubEnv("PUSH_ENABLED", "true")
  vi.stubEnv("PUSH_SECRET", "0123456789abcdef0123456789abcdef")
  vi.stubEnv("VITE_SUPABASE_URL", "https://test.supabase.co")
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-service-key")
  vi.stubEnv("FIREBASE_SERVICE_ACCOUNT", "{}")
  vi.spyOn(console, "info").mockImplementation(() => undefined)

  const eventId = "10000000-0000-4000-8000-000000000001"
  const reportId = "10000000-0000-4000-8000-000000000002"
  const authorId = "20000000-0000-4000-8000-000000000001"
  const rpc = vi.fn().mockResolvedValue({
    data: [
      {
        report_id: reportId,
        author_id: authorId,
        title: "Buraco na via",
        to_status: "resolvido",
      },
    ],
    error: null,
  })
  const findEq = vi.fn().mockResolvedValue({
    data: [{ token: "valid-token" }, { token: "expired-token" }],
    error: null,
  })
  const select = vi.fn(() => ({ eq: findEq }))
  const deleteIn = vi.fn().mockResolvedValue({ error: null })
  const deleteRows = vi.fn(() => ({ in: deleteIn }))
  const from = vi.fn(() => ({ select, delete: deleteRows }))
  vi.mocked(createClient).mockReturnValue({ rpc, from } as never)
  const sendEachForMulticast = vi.fn().mockResolvedValue({
    successCount: 1,
    failureCount: 1,
    responses: [
      {},
      { error: { code: "messaging/registration-token-not-registered" } },
    ],
  })
  vi.mocked(getMessaging).mockReturnValue({ sendEachForMulticast } as never)

  const response = {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
  }
  await handler(
    {
      method: "POST",
      headers: { authorization: "0123456789abcdef0123456789abcdef" },
      body: {
        type: "INSERT",
        table: "push_status_events",
        record: { id: eventId },
      },
    } as VercelRequest,
    response as unknown as VercelResponse,
  )

  expect(rpc).toHaveBeenCalledWith("claim_push_status_event", {
    p_event_id: eventId,
  })
  expect(from).toHaveBeenCalledWith("push_tokens")
  expect(findEq).toHaveBeenCalledWith("user_id", authorId)
  expect(sendEachForMulticast).toHaveBeenCalledWith({
    tokens: ["valid-token", "expired-token"],
    notification: {
      title: "Atualização no seu aviso!",
      body: 'O aviso "Buraco na via" agora foi Resolvido.',
    },
    data: { reportId },
  })
  expect(deleteIn).toHaveBeenCalledWith("token", ["expired-token"])
  expect(response.status).toHaveBeenCalledWith(200)
  expect(response.json).toHaveBeenCalledWith({
    success: true,
    sent: 1,
    failed: 1,
    invalidTokensRemoved: 1,
  })
  expect(cert).toHaveBeenCalledOnce()
  expect(getApps).toHaveBeenCalledOnce()
  expect(initializeApp).toHaveBeenCalledOnce()
})

describe("autenticação antes da inicialização", () => {
  function stubProductionEnv() {
    vi.stubEnv("PUSH_ENABLED", "true")
    vi.stubEnv("PUSH_SECRET", "0123456789abcdef0123456789abcdef")
    vi.stubEnv("VITE_SUPABASE_URL", "https://test.supabase.co")
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-service-key")
    // Inválido de propósito: nada pode interpretá-lo antes de autenticar.
    vi.stubEnv("FIREBASE_SERVICE_ACCOUNT", "invalid-test-credential")
    vi.spyOn(console, "error").mockImplementation(() => undefined)
  }

  function createResponse() {
    return {
      status: vi.fn().mockReturnThis(),
      json: vi.fn().mockReturnThis(),
    }
  }

  function expectNothingInitialized() {
    expect(createClient).not.toHaveBeenCalled()
    expect(cert).not.toHaveBeenCalled()
    expect(getApps).not.toHaveBeenCalled()
    expect(initializeApp).not.toHaveBeenCalled()
    expect(getMessaging).not.toHaveBeenCalled()
  }

  it("rejeita segredo incorreto com 401 sem construir clientes nem ler a service account", async () => {
    stubProductionEnv()
    const response = createResponse()

    await handler(
      {
        method: "POST",
        headers: { authorization: "wrong-secret" },
        body: {},
      } as VercelRequest,
      response as unknown as VercelResponse,
    )

    expect(response.status).toHaveBeenCalledWith(401)
    expect(response.json).toHaveBeenCalledWith({ error: "Unauthorized" })
    expectNothingInitialized()
  })

  it("rejeita com o mesmo 401 quando o segredo não está configurado", async () => {
    stubProductionEnv()
    vi.stubEnv("PUSH_SECRET", undefined)
    const response = createResponse()

    await handler(
      {
        method: "POST",
        headers: { authorization: "0123456789abcdef0123456789abcdef" },
        body: {},
      } as VercelRequest,
      response as unknown as VercelResponse,
    )

    expect(response.status).toHaveBeenCalledWith(401)
    expect(response.json).toHaveBeenCalledWith({ error: "Unauthorized" })
    expectNothingInitialized()
  })

  it.each([
    "http://test.supabase.co",
    "https://user:pass@test.supabase.co",
    "https://test.supabase.co?redirect=1",
    "https://test.supabase.co#fragment",
    "not-a-url",
  ])(
    "recusa URL do Supabase inválida (%s) antes de usar a chave service_role",
    async (url) => {
      stubProductionEnv()
      vi.stubEnv("VITE_SUPABASE_URL", url)
      vi.stubEnv("FIREBASE_SERVICE_ACCOUNT", "{}")
      const response = createResponse()

      await handler(
        {
          method: "POST",
          headers: { authorization: "0123456789abcdef0123456789abcdef" },
          body: {},
        } as VercelRequest,
        response as unknown as VercelResponse,
      )

      expect(response.status).toHaveBeenCalledWith(503)
      expect(response.json).toHaveBeenCalledWith({
        error: "Push service unavailable",
      })
      expectNothingInitialized()
    },
  )

  it("recusa PUSH_SECRET com menos de 32 caracteres após autenticar, sem inicializar clientes", async () => {
    stubProductionEnv()
    vi.stubEnv("PUSH_SECRET", "short-secret")
    vi.stubEnv("FIREBASE_SERVICE_ACCOUNT", "{}")
    const response = createResponse()

    await handler(
      {
        method: "POST",
        headers: { authorization: "short-secret" },
        body: {},
      } as VercelRequest,
      response as unknown as VercelResponse,
    )

    // 503 uniforme de configuração, igual ao de qualquer config inválida.
    expect(response.status).toHaveBeenCalledWith(503)
    expect(response.json).toHaveBeenCalledWith({
      error: "Push service unavailable",
    })
    expectNothingInitialized()
  })

  it("mantém o 401 uniforme para segredo incorreto mesmo com PUSH_SECRET curto configurado", async () => {
    stubProductionEnv()
    vi.stubEnv("PUSH_SECRET", "short-secret")
    vi.stubEnv("FIREBASE_SERVICE_ACCOUNT", "{}")
    const response = createResponse()

    await handler(
      {
        method: "POST",
        headers: { authorization: "wrong-secret" },
        body: {},
      } as VercelRequest,
      response as unknown as VercelResponse,
    )

    // Sem autenticação, nada revela que o segredo configurado é curto.
    expect(response.status).toHaveBeenCalledWith(401)
    expect(response.json).toHaveBeenCalledWith({ error: "Unauthorized" })
    expectNothingInitialized()
  })
})
