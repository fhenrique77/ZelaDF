// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { User } from "@supabase/supabase-js"

const mocks = vi.hoisted(() => ({
  user: { id: "account-a" } as { id: string } | null,
  fetch: vi.fn(),
  request: vi.fn(),
}))
vi.mock("./auth/AuthProvider", () => ({
  useAuth: () => ({ user: mocks.user, loading: false }),
}))
vi.mock("./lib/accountDeletion", () => ({
  fetchAccountDeletionRequest: mocks.fetch,
  requestAccountDeletion: mocks.request,
}))

import { ProfilePanel } from "./ProfilePanel"

function panelUser(overrides: Partial<User> = {}): User {
  return {
    id: "account-a",
    phone: "+5561999999999",
    app_metadata: { provider: "phone" },
    user_metadata: {},
    ...overrides,
  } as User
}

let container: HTMLDivElement
let root: Root
const callbacks = {
  onShowMyReports: vi.fn(),
  onSignOut: vi.fn(),
  onClose: vi.fn(),
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  mocks.fetch.mockResolvedValue(null)
  container = document.createElement("div")
  document.body.append(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

async function renderPanel(
  user: User,
  myReportsCount = 2,
  showMyReports = false,
) {
  await act(async () =>
    root.render(
      <ProfilePanel
        user={user}
        displayName="Maria da Silva"
        myReportsCount={myReportsCount}
        showMyReports={showMyReports}
        onShowMyReports={callbacks.onShowMyReports}
        onSignOut={callbacks.onSignOut}
        onClose={callbacks.onClose}
      />,
    ),
  )
}

function button(text: string): HTMLButtonElement {
  const result = [...container.querySelectorAll("button")].find((element) =>
    element.textContent?.includes(text),
  )
  if (!result) throw new Error(`Botão não encontrado: ${text}`)
  return result
}

function labelledButton(label: string): HTMLButtonElement {
  const result = container.querySelector<HTMLButtonElement>(
    `button[aria-label="${label}"]`,
  )
  if (!result) throw new Error(`Botão não encontrado: ${label}`)
  return result
}

describe("ProfilePanel", () => {
  it("mostra o rótulo privado, o tipo da conta, a contagem e as ações", async () => {
    await renderPanel(panelUser())

    expect(container.textContent).toContain("Maria da Silva")
    expect(container.textContent).toContain("Conta por celular")
    expect(container.textContent).toContain("Meus avisos (2)")
    expect(
      container.querySelector(
        'button[aria-label="Solicitar exclusão da conta"]',
      ),
    ).toBeTruthy()
    expect(button("Sair")).toBeTruthy()
  })

  it("omite o tipo da conta quando não é possível derivá-lo", async () => {
    await renderPanel(
      panelUser({
        phone: undefined,
        email: undefined,
        app_metadata: {},
      }),
    )

    expect(container.textContent).toContain("Maria da Silva")
    expect(container.textContent).not.toContain("Conta por celular")
    expect(container.textContent).not.toContain("Conta por e-mail")
    expect(container.textContent).not.toContain("Conta Google")
  })

  it("aciona Meus avisos, Sair e fechar", async () => {
    await renderPanel(panelUser())

    await act(async () => button("Meus avisos").click())
    expect(callbacks.onShowMyReports).toHaveBeenCalledOnce()

    await act(async () => button("Sair").click())
    expect(callbacks.onSignOut).toHaveBeenCalledOnce()

    await act(async () => labelledButton("Fechar perfil").click())
    expect(callbacks.onClose).toHaveBeenCalledOnce()
  })

  it("reflete o filtro ativo no botão Meus avisos", async () => {
    await renderPanel(panelUser(), 2, true)

    expect(button("Meus avisos").getAttribute("aria-pressed")).toBe("true")
  })
})
