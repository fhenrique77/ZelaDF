import type { VercelRequest, VercelResponse } from "@vercel/node"
import { afterEach, describe, expect, it, vi } from "vitest"
import { cert, getApps, initializeApp } from "firebase-admin/app"
import { getMessaging } from "firebase-admin/messaging"
import { createClient } from "@supabase/supabase-js"
import handler from "./send-push"

vi.mock("firebase-admin/app", () => ({
  cert: vi.fn(),
  getApps: vi.fn(),
  initializeApp: vi.fn(),
}))
vi.mock("firebase-admin/messaging", () => ({ getMessaging: vi.fn() }))
vi.mock("@supabase/supabase-js", () => ({ createClient: vi.fn() }))

describe("push desativado no servidor", () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it.each([undefined, "false", "TRUE", "1"])(
    "responde 401 uniforme sem inicializar Firebase ou Supabase com flag %s",
    async (flag) => {
      vi.stubEnv("PUSH_ENABLED", flag)
      vi.stubEnv("PUSH_SECRET", undefined)
      // Valor fictício e inválido: o bloqueio deve ocorrer antes de interpretá-lo.
      vi.stubEnv("FIREBASE_SERVICE_ACCOUNT", "invalid-test-credential")
      const logs = vi
        .spyOn(console, "error")
        .mockImplementation(() => undefined)
      const response = {
        status: vi.fn().mockReturnThis(),
        json: vi.fn().mockReturnThis(),
      }

      await handler(
        { method: "POST", headers: {}, body: {} } as VercelRequest,
        response as unknown as VercelResponse,
      )

      // Sem autenticação, a resposta não revela se o push está configurado.
      expect(response.status).toHaveBeenCalledWith(401)
      expect(response.json).toHaveBeenCalledWith({ error: "Unauthorized" })
      expect(cert).not.toHaveBeenCalled()
      expect(getApps).not.toHaveBeenCalled()
      expect(initializeApp).not.toHaveBeenCalled()
      expect(getMessaging).not.toHaveBeenCalled()
      expect(createClient).not.toHaveBeenCalled()
      expect(JSON.stringify(logs.mock.calls)).not.toContain(
        "invalid-test-credential",
      )
    },
  )

  it("responde 503 somente após autenticar, ainda sem inicializar clientes", async () => {
    vi.stubEnv("PUSH_ENABLED", "false")
    vi.stubEnv("PUSH_SECRET", "test-secret")
    vi.stubEnv("FIREBASE_SERVICE_ACCOUNT", "invalid-test-credential")
    vi.spyOn(console, "error").mockImplementation(() => undefined)
    const response = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn().mockReturnThis(),
    }

    await handler(
      {
        method: "POST",
        headers: { authorization: "test-secret" },
        body: {},
      } as VercelRequest,
      response as unknown as VercelResponse,
    )

    expect(response.status).toHaveBeenCalledWith(503)
    expect(response.json).toHaveBeenCalledWith({
      error: "Push service unavailable",
    })
    expect(cert).not.toHaveBeenCalled()
    expect(getApps).not.toHaveBeenCalled()
    expect(initializeApp).not.toHaveBeenCalled()
    expect(getMessaging).not.toHaveBeenCalled()
    expect(createClient).not.toHaveBeenCalled()
  })
})
