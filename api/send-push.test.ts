import type { VercelRequest, VercelResponse } from "@vercel/node"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  createSendPushHandler,
  invalidTokensFromResponses,
  type SendPushDependencies,
} from "./send-push"

const updatePayload = {
  type: "INSERT",
  table: "push_status_events",
  record: { id: "10000000-0000-4000-8000-000000000001" },
}
const claimedEvent = {
  report_id: "10000000-0000-4000-8000-000000000002",
  author_id: "20000000-0000-4000-8000-000000000001",
  title: "Buraco na via",
  to_status: "resolvido" as const,
}

type ResponseState = {
  status?: number
  body?: unknown
}

function createDependencies(
  overrides: Partial<SendPushDependencies> = {},
): SendPushDependencies {
  return {
    expectedSecret: "test-secret",
    claimEvent: vi.fn().mockResolvedValue(claimedEvent),
    findTokens: vi.fn().mockResolvedValue(["device-token"]),
    deleteTokens: vi.fn().mockResolvedValue(undefined),
    sendNotification: vi.fn().mockResolvedValue({
      successCount: 1,
      failureCount: 0,
      invalidTokens: [],
    }),
    ...overrides,
  }
}

function createResponse() {
  const state: ResponseState = {}
  const response = {
    status: vi.fn((status: number) => {
      state.status = status
      return response
    }),
    json: vi.fn((body: unknown) => {
      state.body = body
      return response
    }),
  }

  return { response: response as unknown as VercelResponse, state }
}

async function execute(
  dependencies: SendPushDependencies,
  request: Partial<VercelRequest>,
) {
  const { response, state } = createResponse()
  await createSendPushHandler(dependencies)(
    {
      method: "POST",
      headers: { authorization: "test-secret" },
      body: updatePayload,
      ...request,
    } as VercelRequest,
    response,
  )
  return state
}

describe("send-push webhook", () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("aceita somente POST", async () => {
    const state = await execute(createDependencies(), { method: "GET" })

    expect(state).toEqual({
      status: 405,
      body: { error: "Method not allowed" },
    })
  })

  it("falha fechado e uniforme quando o segredo não está configurado", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined)
    const dependencies = createDependencies({ expectedSecret: undefined })
    const state = await execute(dependencies, {})

    // Mesmo 401 de um segredo incorreto: não revela se há configuração.
    expect(state).toEqual({ status: 401, body: { error: "Unauthorized" } })
    expect(dependencies.claimEvent).not.toHaveBeenCalled()
  })

  it("rejeita segredo incorreto", async () => {
    const dependencies = createDependencies()
    const state = await execute(dependencies, {
      headers: { authorization: "wrong-secret" },
    })

    expect(state).toEqual({ status: 401, body: { error: "Unauthorized" } })
    expect(dependencies.claimEvent).not.toHaveBeenCalled()
  })

  it("rejeita evento de histórico malformado", async () => {
    const state = await execute(createDependencies(), {
      body: { type: "INSERT", table: "push_status_events", record: {} },
    })

    expect(state).toEqual({
      status: 400,
      body: { error: "Invalid status event payload" },
    })
  })

  it("ignora updates de reports e outros eventos", async () => {
    const dependencies = createDependencies()
    const state = await execute(dependencies, {
      body: {
        ...updatePayload,
        type: "UPDATE",
        table: "reports",
      },
    })

    expect(state).toEqual({
      status: 200,
      body: { message: "Webhook ignored" },
    })
    expect(dependencies.claimEvent).not.toHaveBeenCalled()
  })

  it("não envia duas vezes o mesmo evento persistido", async () => {
    vi.spyOn(console, "info").mockImplementation(() => undefined)
    const dependencies = createDependencies({
      claimEvent: vi.fn().mockResolvedValueOnce(claimedEvent).mockResolvedValue(null),
    })
    const first = await execute(dependencies, {})
    const state = await execute(dependencies, {})

    expect(first.status).toBe(200)
    expect(state).toEqual({
      status: 200,
      body: { message: "Event unavailable or already claimed" },
    })
    expect(dependencies.findTokens).toHaveBeenCalledTimes(1)
    expect(dependencies.sendNotification).toHaveBeenCalledTimes(1)
  })

  it("consulta tokens e envia notificação por dependências simuladas", async () => {
    vi.spyOn(console, "info").mockImplementation(() => undefined)
    const dependencies = createDependencies()
    const state = await execute(dependencies, {})

    expect(dependencies.claimEvent).toHaveBeenCalledWith(updatePayload.record.id)
    expect(dependencies.findTokens).toHaveBeenCalledWith(claimedEvent.author_id)
    expect(dependencies.sendNotification).toHaveBeenCalledWith({
      tokens: ["device-token"],
      title: "Atualização no seu aviso!",
      body: 'O aviso "Buraco na via" agora foi Resolvido.',
      reportId: claimedEvent.report_id,
    })
    expect(state).toEqual({
      status: 200,
      body: {
        success: true,
        sent: 1,
        failed: 0,
        invalidTokensRemoved: 0,
      },
    })
  })

  it("remove tokens que o FCM declarou inválidos", async () => {
    vi.spyOn(console, "info").mockImplementation(() => undefined)
    const dependencies = createDependencies({
      findTokens: vi.fn().mockResolvedValue(["valid-token", "expired-token"]),
      sendNotification: vi.fn().mockResolvedValue({
        successCount: 1,
        failureCount: 1,
        invalidTokens: ["expired-token"],
      }),
    })
    const state = await execute(dependencies, {})

    expect(dependencies.deleteTokens).toHaveBeenCalledWith(["expired-token"])
    expect(state).toEqual({
      status: 200,
      body: {
        success: true,
        sent: 1,
        failed: 1,
        invalidTokensRemoved: 1,
      },
    })
  })

  it("não repete entregas quando somente o cleanup de token falha", async () => {
    vi.spyOn(console, "info").mockImplementation(() => undefined)
    vi.spyOn(console, "error").mockImplementation(() => undefined)
    const dependencies = createDependencies({
      sendNotification: vi.fn().mockResolvedValue({
        successCount: 0,
        failureCount: 1,
        invalidTokens: ["expired-token"],
      }),
      deleteTokens: vi.fn().mockRejectedValue(new Error("cleanup failed")),
    })
    const state = await execute(dependencies, {})

    expect(state).toEqual({
      status: 200,
      body: {
        success: true,
        sent: 0,
        failed: 1,
        invalidTokensRemoved: 0,
      },
    })
  })

  it("não expõe detalhes internos quando a entrega falha", async () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined)
    const dependencies = createDependencies({
      findTokens: vi
        .fn()
        .mockRejectedValue(new Error("user@example.com secret-token")),
    })
    const state = await execute(dependencies, {})

    expect(state).toEqual({
      status: 500,
      body: { error: "Push delivery failed" },
    })
    expect(JSON.stringify(consoleError.mock.calls)).not.toContain(
      "user@example.com",
    )
    expect(JSON.stringify(consoleError.mock.calls)).not.toContain(
      "secret-token",
    )
  })
})

describe("FCM invalid tokens", () => {
  it("remove apenas códigos que invalidam definitivamente o registro", () => {
    expect(
      invalidTokensFromResponses(["invalid", "expired", "retry", "valid"], [
        { error: { code: "messaging/invalid-registration-token" } },
        {
          error: {
            code: "messaging/registration-token-not-registered",
          },
        },
        { error: { code: "messaging/server-unavailable" } },
        {},
      ]),
    ).toEqual(["invalid", "expired"])
  })
})
