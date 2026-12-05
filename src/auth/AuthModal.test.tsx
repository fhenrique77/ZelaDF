// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
const mocks = vi.hoisted(() => ({
  signInWithGoogle: vi.fn(),
  googleOAuthError: null as string | null,
  user: null as { id: string } | null,
}))
vi.mock("./AuthProvider", () => ({ useAuth: () => mocks }))
import { AuthModal } from "./AuthModal"
let container: HTMLDivElement
let root: Root
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  vi.stubGlobal("localStorage", { getItem: () => null })
  container = document.createElement("div")
  document.body.append(container)
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
  vi.resetAllMocks()
  mocks.googleOAuthError = null
  mocks.user = null
})
const button = (text: string) =>
  [...container.querySelectorAll("button")].find((b) =>
    b.textContent?.includes(text),
  )!
describe("falhas de login Google", () => {
  it.each([false, true])(
    "exibe falha e permite nova tentativa (exceção: %s)",
    async (rejects) => {
      if (rejects)
        mocks.signInWithGoogle.mockRejectedValueOnce(new Error("network"))
      else
        mocks.signInWithGoogle.mockResolvedValueOnce({
          error: "Google indisponível",
        })
      await act(async () => root.render(<AuthModal onClose={vi.fn()} />))
      await act(async () => button("Google").click())
      await act(async () => button("Continuar com Google").click())
      expect(container.textContent).toContain(
        rejects ? "Não foi possível entrar com Google" : "Google indisponível",
      )
      expect(button("Continuar com Google").disabled).toBe(false)
      mocks.signInWithGoogle.mockResolvedValueOnce({ error: null })
      await act(async () => button("Continuar com Google").click())
      expect(mocks.signInWithGoogle).toHaveBeenCalledTimes(2)
      expect(container.textContent).not.toContain("Google indisponível")
    },
  )
})

describe("native Google callback", () => {
  it("shows an asynchronous PKCE exchange error and closes on session", async () => {
    const onClose = vi.fn()
    await act(async () => root.render(<AuthModal onClose={onClose} />))
    await act(async () => button("Google").click())

    mocks.googleOAuthError = "Nao foi possivel concluir o login Google."
    await act(async () => root.render(<AuthModal onClose={onClose} />))
    expect(container.textContent).toContain(mocks.googleOAuthError)

    mocks.googleOAuthError = null
    mocks.user = { id: "signed-in-user" }
    await act(async () => root.render(<AuthModal onClose={onClose} />))
    expect(onClose).toHaveBeenCalledOnce()
  })
})

describe("acessibilidade do modal", () => {
  async function renderModal(onClose = vi.fn()) {
    await act(async () => root.render(<AuthModal onClose={onClose} />))
    return onClose
  }

  function pressEscape() {
    return act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }))
    })
  }

  it("expõe o diálogo com role, aria-modal e título rotulado", async () => {
    const onClose = await renderModal()
    const dialog = container.querySelector('[role="dialog"]')!
    expect(dialog.getAttribute("aria-modal")).toBe("true")
    const titleId = dialog.getAttribute("aria-labelledby")!
    const title = container.querySelector(`#${titleId}`)!
    expect(title.textContent).toBe("Entrar no ZelaDF")
    expect(onClose).not.toHaveBeenCalled()
  })

  it("fecha com Escape", async () => {
    const onClose = await renderModal()
    await pressEscape()
    expect(onClose).toHaveBeenCalledOnce()
  })

  it("não fecha com Escape enquanto um envio está carregando", async () => {
    mocks.signInWithGoogle.mockReturnValueOnce(new Promise(() => {}))
    const onClose = await renderModal()
    await act(async () => button("Google").click())
    const googleButton = button("Continuar com Google")
    await act(async () => googleButton.click())
    expect(googleButton.disabled).toBe(true)
    await pressEscape()
    expect(onClose).not.toHaveBeenCalled()
  })

  it("dá ao botão do Google um nome acessível claro", async () => {
    await renderModal()
    await act(async () => button("Google").click())
    const googleButton = button("Continuar com Google")
    expect(googleButton.textContent).toContain("Continuar com Google")
    expect(googleButton.getAttribute("aria-label")).toBeNull()
  })

  it("usa texto de consentimento com contraste maior", async () => {
    await renderModal()
    const consent = [...container.querySelectorAll("p")].find((element) =>
      element.textContent?.includes("Seus dados de conta são usados"),
    )!
    expect(consent.className).toContain("text-xs")
    expect(consent.className).toContain("text-ink/80")
    expect(consent.className).not.toContain("text-ash")
  })
})
