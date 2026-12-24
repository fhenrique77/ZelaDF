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

  it("cabe em janela baixa com rolagem interna e ✕ sempre alcançável", async () => {
    await renderModal()
    const dialog = container.querySelector('[role="dialog"]')!
    // Altura limitada à janela (fundo com p-4) e rolagem dentro do
    // diálogo: o topo não vaza para fora da tela em janela baixa.
    expect(dialog.className).toContain("max-h-full")
    expect(dialog.className).toContain("overflow-y-auto")
    // Cabeçalho fixo no topo da área rolável: o ✕ não some ao rolar.
    const header = container.querySelector(
      'button[aria-label="Fechar"]',
    )!.parentElement!
    expect(header.className).toContain("sticky")
    expect(header.className).toContain("top-0")
  })

  it("fecha com Escape mesmo se a propagação do evento for interrompida", async () => {
    const onClose = await renderModal()
    const dialog = container.querySelector('[role="dialog"]')!
    dialog.addEventListener("keydown", (event) => event.stopPropagation())
    const input = container.querySelector('input[type="email"]')!
    await act(async () => {
      input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      )
    })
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

describe("última aba de login lembrada", () => {
  function stubStorage(initial: Record<string, string> = {}) {
    const data = new Map(Object.entries(initial))
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => {
        data.set(key, value)
      },
      removeItem: (key: string) => {
        data.delete(key)
      },
    })
    return data
  }

  async function reopen() {
    await act(async () => root.unmount())
    root = createRoot(container)
    await act(async () => root.render(<AuthModal onClose={vi.fn()} />))
  }

  it("na primeira visita abre na aba E-mail", async () => {
    stubStorage()
    await act(async () => root.render(<AuthModal onClose={vi.fn()} />))
    expect(container.querySelector('input[type="email"]')).not.toBeNull()
    expect(container.querySelector('input[type="tel"]')).toBeNull()
  })

  it("reabre em Celular após usar a aba Celular", async () => {
    const data = stubStorage()
    await act(async () => root.render(<AuthModal onClose={vi.fn()} />))
    await act(async () => button("Celular").click())
    // Guarda só a escolha da aba, nenhum dado pessoal.
    expect([...data.entries()]).toEqual([["zeladf:login-tab", "phone"]])

    await reopen()
    expect(container.querySelector('input[type="tel"]')).not.toBeNull()
    expect(container.querySelector('input[type="email"]')).toBeNull()
    // Campos não controlados e "Entrar" saturado/habilitado preservados.
    expect(
      container.querySelector<HTMLInputElement>('input[type="password"]')!
        .placeholder,
    ).toBe("Sua senha")
    expect(button("Entrar").disabled).toBe(false)
  })

  it("reabre em E-mail após voltar para a aba E-mail", async () => {
    const data = stubStorage({ "zeladf:login-tab": "phone" })
    await act(async () => root.render(<AuthModal onClose={vi.fn()} />))
    expect(container.querySelector('input[type="tel"]')).not.toBeNull()

    await act(async () => button("E-mail").click())
    expect(data.get("zeladf:login-tab")).toBe("email")

    await reopen()
    expect(container.querySelector('input[type="email"]')).not.toBeNull()
    expect(container.querySelector('input[type="tel"]')).toBeNull()
  })

  it("valor inválido ou armazenamento bloqueado cai para E-mail sem travar a troca", async () => {
    stubStorage({ "zeladf:login-tab": "invalido" })
    await act(async () => root.render(<AuthModal onClose={vi.fn()} />))
    expect(container.querySelector('input[type="email"]')).not.toBeNull()

    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("bloqueado")
      },
      setItem: () => {
        throw new Error("bloqueado")
      },
    })
    await reopen()
    expect(container.querySelector('input[type="email"]')).not.toBeNull()
    await act(async () => button("Celular").click())
    expect(container.querySelector('input[type="tel"]')).not.toBeNull()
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
    container.querySelector<HTMLInputElement>('input[type="tel"]')!.value =
      "61999999999"
    container.querySelector<HTMLInputElement>('input[type="password"]')!.value =
      "senha123"
    await act(async () => button("Entrar").click())
    expect(mocks.signInWithPhone).toHaveBeenCalledWith("+5561999999999", "senha123")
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
    await act(async () => button("Entrar").click())
    expect(mocks.signInWithPhone).not.toHaveBeenCalled()

    // Telefone digitado normalmente.
    await setInput(phoneInput, "61999999999")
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
    await setInput(passwordInput, "senha123")

    expect(phoneInput.value).toBe("61999999999")
    await act(async () => button("Entrar").click())
    expect(mocks.signInWithPhone).toHaveBeenCalledWith(
      "+5561999999999",
      "senha123",
    )
  })

  it("aplica a máscara brasileira enquanto digita e envia só dígitos", async () => {
    mocks.signInWithPhone.mockResolvedValue({ error: null })
    await act(async () => root.render(<AuthModal onClose={vi.fn()} />))
    await act(async () => button("Celular").click())
    const phoneInput =
      container.querySelector<HTMLInputElement>('input[type="tel"]')!
    expect(phoneInput.placeholder).toBe("(61) 99999-9999")

    await setInput(phoneInput, "6")
    expect(phoneInput.value).toBe("(6")
    await setInput(phoneInput, "(619")
    expect(phoneInput.value).toBe("(61) 9")
    await setInput(phoneInput, "(61) 99999")
    expect(phoneInput.value).toBe("(61) 9999-9")
    await setInput(phoneInput, "(61) 9999-9999")
    expect(phoneInput.value).toBe("(61) 9999-9999")
    // O 11º dígito anda o hífen para o formato de celular.
    await setInput(phoneInput, "(61) 9999-99999")
    expect(phoneInput.value).toBe("(61) 99999-9999")

    await setInput(
      container.querySelector('input[type="password"]')!,
      "senha123",
    )
    // Digitar a senha não apaga nem desmascara o celular.
    expect(phoneInput.value).toBe("(61) 99999-9999")
    await act(async () => button("Entrar").click())
    expect(mocks.signInWithPhone).toHaveBeenCalledWith(
      "+5561999999999",
      "senha123",
    )
  })

  it("mascara número colado com código do país e número fixo", async () => {
    mocks.signInWithPhone.mockResolvedValue({ error: null })
    await act(async () => root.render(<AuthModal onClose={vi.fn()} />))
    await act(async () => button("Celular").click())
    const phoneInput =
      container.querySelector<HTMLInputElement>('input[type="tel"]')!

    await setInput(phoneInput, "+55 61 99999-9999")
    expect(phoneInput.value).toBe("(61) 99999-9999")

    await setInput(phoneInput, "6133334444")
    expect(phoneInput.value).toBe("(61) 3333-4444")
    await setInput(
      container.querySelector('input[type="password"]')!,
      "senha123",
    )
    await act(async () => button("Entrar").click())
    expect(mocks.signInWithPhone).toHaveBeenCalledWith(
      "+556133334444",
      "senha123",
    )
  })

  it("mantém a máscara após erro de senha e formata autofill no blur", async () => {
    mocks.signInWithPhone.mockResolvedValue({ error: "Senha incorreta." })
    await act(async () => root.render(<AuthModal onClose={vi.fn()} />))
    await act(async () => button("Celular").click())
    const phoneInput =
      container.querySelector<HTMLInputElement>('input[type="tel"]')!
    const passwordInput = container.querySelector<HTMLInputElement>(
      'input[type="password"]',
    )!

    // Autofill sem evento input: valor cru sobrevive à digitação da senha
    // (regressão do PR #52) e só ganha máscara ao sair do campo.
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(phoneInput, "61999999999")
    await setInput(passwordInput, "senha123")
    expect(phoneInput.value).toBe("61999999999")
    await act(async () => {
      phoneInput.focus()
      phoneInput.blur()
    })
    expect(phoneInput.value).toBe("(61) 99999-9999")

    await act(async () => button("Entrar").click())
    expect(mocks.signInWithPhone).toHaveBeenCalledWith(
      "+5561999999999",
      "senha123",
    )
    expect(container.textContent).toContain("Senha incorreta.")
    expect(phoneInput.value).toBe("(61) 99999-9999")
  })

  it("limpa o erro ao editar a senha ou o celular", async () => {
    mocks.signInWithPhone.mockResolvedValue({ error: "Senha incorreta." })
    await act(async () => root.render(<AuthModal onClose={vi.fn()} />))
    await act(async () => button("Celular").click())
    const phoneInput =
      container.querySelector<HTMLInputElement>('input[type="tel"]')!
    const passwordInput = container.querySelector<HTMLInputElement>(
      'input[type="password"]',
    )!
    await setInput(phoneInput, "61999999999")
    await setInput(passwordInput, "senha123")
    await act(async () => button("Entrar").click())
    expect(container.textContent).toContain("Senha incorreta.")
    // "Entrar" segue saturado/habilitado mesmo com campos vazios depois.
    expect(button("Entrar").disabled).toBe(false)

    // Apagar/editar a senha limpa o erro sem tocar no celular mascarado.
    await setInput(passwordInput, "")
    expect(container.textContent).not.toContain("Senha incorreta.")
    expect(phoneInput.value).toBe("(61) 99999-9999")
    expect(button("Entrar").disabled).toBe(false)

    // Novo erro: editar o celular também limpa, com a máscara aplicada.
    await setInput(passwordInput, "senha123")
    await act(async () => button("Entrar").click())
    expect(container.textContent).toContain("Senha incorreta.")
    await setInput(phoneInput, "61988887777")
    expect(container.textContent).not.toContain("Senha incorreta.")
    expect(phoneInput.value).toBe("(61) 98888-7777")
    expect(passwordInput.value).toBe("senha123")
  })

  it("limpa o erro ao editar com tecla mesmo sem evento input (preenchimento por credencial)", async () => {
    // Sequência de produção (24/12/2026): campos preenchidos pelo serviço
    // de credenciais, envio com senha falsa, erro exibido e edição com
    // tecla real que muda o valor sem o evento input chegar ao handler
    // do React — o erro permanecia visível. A tecla de edição, por si só,
    // precisa limpar a mensagem.
    mocks.signInWithPhone.mockResolvedValue({ error: "Senha incorreta." })
    await act(async () => root.render(<AuthModal onClose={vi.fn()} />))
    await act(async () => button("Celular").click())
    const phoneInput =
      container.querySelector<HTMLInputElement>('input[type="tel"]')!
    const passwordInput = container.querySelector<HTMLInputElement>(
      'input[type="password"]',
    )!
    const nativeSet = (input: HTMLInputElement, value: string) =>
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!.call(input, value)
    // Preenchimento por credencial: valor definido sem eventos.
    nativeSet(phoneInput, "61999999999")
    nativeSet(passwordInput, "senha-falsa-123456789")
    await act(async () => button("Entrar").click())
    expect(container.textContent).toContain("Senha incorreta.")

    // Tecla de edição muda o valor, mas nenhum evento input é disparado.
    await act(async () => {
      passwordInput.dispatchEvent(
        new KeyboardEvent("keydown", { key: "x", bubbles: true }),
      )
      nativeSet(passwordInput, `${passwordInput.value}x`)
      passwordInput.dispatchEvent(
        new KeyboardEvent("keyup", { key: "x", bubbles: true }),
      )
    })
    expect(passwordInput.value).toBe("senha-falsa-123456789x")
    expect(container.textContent).not.toContain("Senha incorreta.")

    // Novo erro: Backspace no celular, também sem evento input, limpa.
    await act(async () => button("Entrar").click())
    expect(container.textContent).toContain("Senha incorreta.")
    await act(async () => {
      phoneInput.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Backspace", bubbles: true }),
      )
      nativeSet(phoneInput, phoneInput.value.slice(0, -1))
    })
    expect(container.textContent).not.toContain("Senha incorreta.")

    // Teclas de navegação não editam e não limpam o erro.
    await act(async () => button("Entrar").click())
    expect(container.textContent).toContain("Senha incorreta.")
    await act(async () => {
      passwordInput.dispatchEvent(
        new KeyboardEvent("keydown", { key: "End", bubbles: true }),
      )
      passwordInput.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Shift", bubbles: true }),
      )
    })
    expect(container.textContent).toContain("Senha incorreta.")
  })

  it("preserva prefixo internacional parcial e não trunca números inválidos", async () => {
    await act(async () => root.render(<AuthModal onClose={vi.fn()} />))
    await act(async () => button("Celular").click())
    const phoneInput = container.querySelector<HTMLInputElement>('input[type="tel"]')!
    const password = container.querySelector<HTMLInputElement>('input[type="password"]')!
    await setInput(password, "senha123")
    for (const value of ["+55", "619999999999", "(55) 99999-99999", "+55 61 9999999999", "61+999999999"]) {
      await setInput(phoneInput, value)
      expect(phoneInput.value).toBe(value)
      await act(async () => button("Entrar").click())
      expect(mocks.signInWithPhone).not.toHaveBeenCalled()
      expect(container.textContent).toContain("Informe um telefone válido")
    }
    mocks.signInWithPhone.mockResolvedValue({ error: null })
    await setInput(phoneInput, "+55 55 99999-9999")
    expect(phoneInput.value).toBe("(55) 99999-9999")
    await act(async () => button("Entrar").click())
    expect(mocks.signInWithPhone).toHaveBeenCalledWith("+5555999999999", "senha123")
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
    // Placeholder em texto claro: pontinhos pareceriam campo já preenchido.
    expect(
      container.querySelector<HTMLInputElement>('input[type="password"]')!
        .placeholder,
    ).toBe("Sua senha")

    await act(async () => button("Não tem conta? Criar agora").click())
    expect(
      container
        .querySelector('input[type="password"]')!
        .getAttribute("autoComplete"),
    ).toBe("new-password")
    expect(
      container.querySelector<HTMLInputElement>('input[type="password"]')!
        .placeholder,
    ).toBe("Sua senha")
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


describe("CAPTCHA opcional", () => {
  it("exige token novo a cada envio e não faz fallback", async () => {
    vi.stubEnv("VITE_TURNSTILE_ENABLED", "true")
    vi.stubEnv("VITE_TURNSTILE_SITE_KEY", "test-sitekey")
    let options: {callback: (token: string) => void; "expired-callback": () => void} | undefined
    const remove = vi.fn()
    vi.stubGlobal("turnstile", {render: (_target: HTMLElement, config: typeof options) => {options = config; return "test-widget"}, remove})
    mocks.signInWithEmailOtp.mockResolvedValue({error: "Falha de teste"})
    try {
      await act(async () => root.render(<AuthModal onClose={vi.fn()} />))
      await setInput(container.querySelector('input[type="email"]')!, "teste@example.invalid")
      await act(async () => button("Enviar código").click())
      expect(mocks.signInWithEmailOtp).not.toHaveBeenCalled()
      expect(container.textContent).toContain("Conclua a verificação")
      await act(async () => options!.callback("expired-token"))
      await act(async () => options!["expired-callback"]())
      await act(async () => button("Enviar código").click())
      expect(mocks.signInWithEmailOtp).not.toHaveBeenCalled()
      await act(async () => options!.callback("fresh-token"))
      await act(async () => button("Enviar código").click())
      expect(mocks.signInWithEmailOtp).toHaveBeenCalledWith("teste@example.invalid", "fresh-token")
      await act(async () => button("Enviar código").click())
      expect(mocks.signInWithEmailOtp).toHaveBeenCalledTimes(1)
      expect(remove).toHaveBeenCalled()
    } finally { vi.unstubAllEnvs() }
  })
})
