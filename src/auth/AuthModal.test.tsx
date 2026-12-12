// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
const mocks = vi.hoisted(() => ({
  signInWithGoogle: vi.fn(),
  signInWithEmailOtp: vi.fn(),
  verifyEmailOtp: vi.fn(),
  signUpWithPhone: vi.fn(),
  signInWithPhone: vi.fn(),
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

async function setInput(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(input, value)
    input.dispatchEvent(new Event("input", { bubbles: true }))
  })
}

describe("verificação do código por e-mail", () => {
  it.each(["123456", "01234567", "0123456789"])("verifica o código completo %s", async (code) => {
    mocks.signInWithEmailOtp.mockResolvedValue({ error: null })
    mocks.verifyEmailOtp.mockResolvedValue({ error: null })
    await act(async () => root.render(<AuthModal onClose={vi.fn()} />))
    await setInput(container.querySelector('input[type="email"]')!, "teste@example.invalid")
    await act(async () => button("Enviar código").click())
    const input = container.querySelector<HTMLInputElement>('input[inputmode="numeric"]')!
    await setInput(input, "12345")
    expect(button("Verificar").disabled).toBe(true)
    await setInput(input, code)
    await act(async () => button("Verificar").click())
    expect(mocks.verifyEmailOtp).toHaveBeenCalledWith("teste@example.invalid", code)
  })
})

describe("login por celular com colar/preenchimento automático", () => {
  it("envia valores preenchidos no formulário sem eventos de digitação", async () => {
    mocks.signInWithPhone.mockResolvedValue({ error: null })
    await act(async () => root.render(<AuthModal onClose={vi.fn()} />))
    await act(async () => button("Celular").click())
    expect(button("Entrar").disabled).toBe(true)
    container.querySelector<HTMLInputElement>('input[type="tel"]')!.value =
      "61999999999"
    const passwordInput =
      container.querySelector<HTMLInputElement>('input[type="password"]')!
    passwordInput.value = "senha123"
    // Preenchimento automático silencioso: nenhum input é disparado, mas o
    // CSS de :-webkit-autofill gera animationstart e o formulário relê o
    // DOM, habilitando o botão sem apagar os valores preenchidos.
    await act(async () => {
      passwordInput.dispatchEvent(
        new Event("animationstart", { bubbles: true }),
      )
    })
    expect(button("Entrar").disabled).toBe(false)
    expect(
      container.querySelector<HTMLInputElement>('input[type="tel"]')!.value,
    ).toBe("61999999999")
    await act(async () => button("Entrar").click())
    expect(mocks.signInWithPhone).toHaveBeenCalledWith("+5561999999999", "senha123")
  })

  it("habilita ao interagir com o formulário preenchido silenciosamente", async () => {
    mocks.signInWithPhone.mockResolvedValue({ error: null })
    await act(async () => root.render(<AuthModal onClose={vi.fn()} />))
    await act(async () => button("Celular").click())
    container.querySelector<HTMLInputElement>('input[type="tel"]')!.value =
      "61999999999"
    container.querySelector<HTMLInputElement>('input[type="password"]')!.value =
      "senha123"
    expect(button("Entrar").disabled).toBe(true)
    // Sem animationstart (ex.: navegador sem :-webkit-autofill), o
    // pointerdown no formulário relê o DOM antes do clique de envio.
    await act(async () => {
      button("Entrar").dispatchEvent(
        new Event("pointerdown", { bubbles: true }),
      )
    })
    expect(button("Entrar").disabled).toBe(false)
    await act(async () => button("Entrar").click())
    expect(mocks.signInWithPhone).toHaveBeenCalledWith(
      "+5561999999999",
      "senha123",
    )
  })

  it("só habilita com celular e senha preenchidos e volta a desabilitar ao apagar", async () => {
    await act(async () => root.render(<AuthModal onClose={vi.fn()} />))
    await act(async () => button("Celular").click())
    const submit = button("Entrar")
    expect(submit.disabled).toBe(true)
    expect(submit.className).toContain("disabled:opacity-40")
    expect(submit.className).toContain("disabled:cursor-not-allowed")

    await setInput(
      container.querySelector<HTMLInputElement>('input[type="tel"]')!,
      "61999999999",
    )
    expect(button("Entrar").disabled).toBe(true)

    await setInput(
      container.querySelector<HTMLInputElement>('input[type="password"]')!,
      "senha123",
    )
    expect(button("Entrar").disabled).toBe(false)

    // No cadastro o nome é opcional: não pode travar o botão.
    await act(async () => button("Não tem conta? Criar agora").click())
    expect(button("Criar conta").disabled).toBe(false)

    await setInput(
      container.querySelector<HTMLInputElement>('input[type="password"]')!,
      "",
    )
    expect(button("Criar conta").disabled).toBe(true)
  })

  it("bloqueia o envio incompleto e aceita senha informada por evento input", async () => {
    mocks.signInWithPhone.mockResolvedValue({ error: null })
    await act(async () => root.render(<AuthModal onClose={vi.fn()} />))
    await act(async () => button("Celular").click())

    const phoneInput = container.querySelector<HTMLInputElement>(
      'input[type="tel"]',
    )!
    const passwordInput = container.querySelector<HTMLInputElement>(
      'input[type="password"]',
    )!
    expect(button("Entrar").disabled).toBe(true)
    await act(async () => button("Entrar").click())
    expect(mocks.signInWithPhone).not.toHaveBeenCalled()

    // Telefone digitado normalmente.
    await setInput(phoneInput, "61999999999")
    expect(button("Entrar").disabled).toBe(true)
    await act(async () => button("Entrar").click())
    expect(mocks.signInWithPhone).not.toHaveBeenCalled()

    // Senha colada ou preenchida pelo gerenciador: o valor é definido e um
    // evento input é disparado, sem digitação tecla a tecla.
    await setInput(passwordInput, "senha123")
    expect(button("Entrar").disabled).toBe(false)

    await act(async () => button("Entrar").click())
    expect(mocks.signInWithPhone).toHaveBeenCalledWith(
      "+5561999999999",
      "senha123",
    )
  })

  it("mantém o celular preenchido automaticamente ao digitar a senha", async () => {
    mocks.signInWithPhone.mockResolvedValue({ error: null })
    await act(async () => root.render(<AuthModal onClose={vi.fn()} />))
    await act(async () => button("Celular").click())

    const phoneInput =
      container.querySelector<HTMLInputElement>('input[type="tel"]')!
    const passwordInput = container.querySelector<HTMLInputElement>(
      'input[type="password"]',
    )!

    // Preenchimento automático do navegador: define o valor sem disparar
    // evento input, então o estado do React continua vazio. O número aqui é
    // fictício, só para reproduzir o preenchimento; não é uma credencial.
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(phoneInput, "61999999999")

    // Digitar a senha re-renderiza o modal e não pode apagar o celular.
    // O estado novo é só o booleano de preenchimento, lido do DOM: ele
    // enxerga o celular preenchido silenciosamente e habilita o botão.
    expect(button("Entrar").disabled).toBe(true)
    await setInput(passwordInput, "senha123")

    expect(phoneInput.value).toBe("61999999999")
    expect(button("Entrar").disabled).toBe(false)
    await act(async () => button("Entrar").click())
    expect(mocks.signInWithPhone).toHaveBeenCalledWith(
      "+5561999999999",
      "senha123",
    )
  })

  it("expõe autoComplete para celular e senha", async () => {
    await act(async () => root.render(<AuthModal onClose={vi.fn()} />))
    await act(async () => button("Celular").click())
    expect(
      container
        .querySelector('input[type="tel"]')!
        .getAttribute("autoComplete"),
    ).toBe("tel")
    expect(
      container
        .querySelector('input[type="password"]')!
        .getAttribute("autoComplete"),
    ).toBe("current-password")

    await act(async () => button("Não tem conta? Criar agora").click())
    expect(
      container
        .querySelector('input[type="password"]')!
        .getAttribute("autoComplete"),
    ).toBe("new-password")
  })
})

describe("cadastro por celular com nome opcional", () => {
  it("mostra o nome só no cadastro e o envia; sem nome, omite o campo", async () => {
    mocks.signUpWithPhone.mockResolvedValue({ error: null })
    await act(async () => root.render(<AuthModal onClose={vi.fn()} />))
    await act(async () => button("Celular").click())
    expect(container.textContent).not.toContain("Nome (opcional)")

    await act(async () => button("Não tem conta? Criar agora").click())
    expect(container.textContent).toContain("Nome (opcional)")

    await setInput(
      container.querySelector('input[type="tel"]')!,
      "61999999999",
    )
    await setInput(
      container.querySelector('input[type="password"]')!,
      "senha123",
    )
    await setInput(
      container.querySelector('input[placeholder="Seu nome"]')!,
      "Maria da Silva",
    )
    await act(async () => button("Criar conta").click())
    expect(mocks.signUpWithPhone).toHaveBeenCalledWith(
      "+5561999999999",
      "senha123",
      "Maria da Silva",
    )

    await setInput(
      container.querySelector('input[placeholder="Seu nome"]')!,
      "",
    )
    await act(async () => button("Criar conta").click())
    expect(mocks.signUpWithPhone).toHaveBeenLastCalledWith(
      "+5561999999999",
      "senha123",
      undefined,
    )
  })

  it("exige senha com pelo menos 8 caracteres no cadastro", async () => {
    mocks.signUpWithPhone.mockResolvedValue({ error: null })
    await act(async () => root.render(<AuthModal onClose={vi.fn()} />))
    await act(async () => button("Celular").click())
    await act(async () => button("Não tem conta? Criar agora").click())
    await setInput(
      container.querySelector('input[type="tel"]')!,
      "61999999999",
    )
    await setInput(
      container.querySelector('input[type="password"]')!,
      "senha12",
    )
    // Ambos preenchidos: o botão habilita e o envio mostra o erro de
    // mínimo, em vez de ficar desabilitado sem explicação.
    expect(button("Criar conta").disabled).toBe(false)
    await act(async () => button("Criar conta").click())
    expect(mocks.signUpWithPhone).not.toHaveBeenCalled()
    expect(container.textContent).toContain("pelo menos 8 caracteres")

    await setInput(
      container.querySelector('input[type="password"]')!,
      "senha123",
    )
    await act(async () => button("Criar conta").click())
    expect(mocks.signUpWithPhone).toHaveBeenCalledWith(
      "+5561999999999",
      "senha123",
      undefined,
    )
  })
})
