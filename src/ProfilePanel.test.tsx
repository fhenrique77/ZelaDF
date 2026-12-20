// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { User } from "@supabase/supabase-js"

const mocks = vi.hoisted(() => ({
  user: { id: "account-a" } as { id: string } | null,
  fetch: vi.fn(),
  request: vi.fn(),
  clearBlocks: vi.fn(),
  blockCount: vi.fn(),
}))
vi.mock("./auth/AuthProvider", () => ({
  useAuth: () => ({ user: mocks.user, loading: false }),
}))
vi.mock("./lib/communitySafety", () => ({
  blockReportAuthor: vi.fn(),
  clearCommunityBlocks: mocks.clearBlocks,
  fetchCommunityBlockCount: mocks.blockCount,
  flagReport: vi.fn(),
  FLAG_REASONS: { spam: "Spam" },
}))
vi.mock("./lib/accountDeletion", () => ({
  fetchAccountDeletionRequest: mocks.fetch,
  requestAccountDeletion: mocks.request,
}))

import { ProfilePanel } from "./ProfilePanel"
import type { Report } from "./data"

function sampleReport(overrides: Partial<Report> = {}): Report {
  return {
    id: "report-1",
    category: "buraco",
    title: "Buraco na pista",
    description: "",
    ra: "Asa Sul",
    address: "",
    lat: -15.79,
    lng: -47.88,
    photo: "",
    status: "aberto",
    createdAt: "2026-12-05T00:00:00Z",
    confirmations: 0,
    isOwner: true,
    ...overrides,
  }
}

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
  onSelectReport: vi.fn(),
  onBlocksChanged: vi.fn(),
  onUpdateDisplayName: vi.fn(),
  onSignOut: vi.fn(),
  onClose: vi.fn(),
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  mocks.fetch.mockResolvedValue(null)
  mocks.clearBlocks.mockResolvedValue(undefined)
  mocks.blockCount.mockResolvedValue(1)
  callbacks.onUpdateDisplayName.mockResolvedValue({ error: null })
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
  showMyReports = false,
  reports: Report[] = [],
) {
  await act(async () =>
    root.render(
      <ProfilePanel
        user={user}
        displayName="Maria da Silva"
        showMyReports={showMyReports}
        reports={reports}
        onShowMyReports={callbacks.onShowMyReports}
        onSelectReport={callbacks.onSelectReport}
        onBlocksChanged={callbacks.onBlocksChanged}
        onUpdateDisplayName={callbacks.onUpdateDisplayName}
        onSignOut={callbacks.onSignOut}
        onClose={callbacks.onClose}
      />,
    ),
  )
}

function nameInput(): HTMLInputElement {
  const result = container.querySelector<HTMLInputElement>(
    'input[aria-label="Nome"]',
  )
  if (!result) throw new Error("Campo de nome não encontrado")
  return result
}

async function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value",
  )!.set!
  await act(async () => {
    setter.call(input, value)
    input.dispatchEvent(new Event("input", { bubbles: true }))
  })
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
  it("mostra o rótulo privado, o tipo da conta e as ações", async () => {
    await renderPanel(panelUser())

    expect(container.textContent).toContain("Maria da Silva")
    expect(container.textContent).toContain("Conta por celular")
    expect(button("Meus avisos")).toBeTruthy()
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

  it("fecha com Escape e mantém o ✕ alcançável em janela baixa", async () => {
    await renderPanel(panelUser())

    const dialog = container.querySelector('[role="dialog"]')!
    expect(dialog.className).toContain("max-h-[90dvh]")
    expect(dialog.className).toContain("overflow-y-auto")
    const header = labelledButton("Fechar perfil").parentElement!
    expect(header.className).toContain("sticky")
    expect(header.className).toContain("top-0")

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }))
    })
    expect(callbacks.onClose).toHaveBeenCalledOnce()
  })

  it("reflete o filtro ativo no botão Meus avisos", async () => {
    await renderPanel(panelUser(), true)

    expect(button("Meus avisos").getAttribute("aria-pressed")).toBe("true")
  })

  it("inicia o campo de nome com o nome armazenado, não com o rótulo exibido", async () => {
    await renderPanel(
      panelUser({ user_metadata: { full_name: "Maria da Silva" } }),
    )

    expect(nameInput().value).toBe("Maria da Silva")
  })

  it("deixa salvar desabilitado enquanto o nome não muda", async () => {
    await renderPanel(
      panelUser({ user_metadata: { full_name: "Maria da Silva" } }),
    )

    expect(button("Salvar nome").disabled).toBe(true)
  })

  it("salva o nome aparado e limpa com null ao apagar", async () => {
    await renderPanel(
      panelUser({ user_metadata: { full_name: "Maria da Silva" } }),
    )

    await setInputValue(nameInput(), "  Ana Souza  ")
    await act(async () => button("Salvar nome").click())
    expect(callbacks.onUpdateDisplayName).toHaveBeenCalledWith("Ana Souza")

    await setInputValue(nameInput(), "   ")
    await act(async () => button("Salvar nome").click())
    expect(callbacks.onUpdateDisplayName).toHaveBeenLastCalledWith(null)
  })

  it("cancelar restaura o nome armazenado", async () => {
    await renderPanel(
      panelUser({ user_metadata: { full_name: "Maria da Silva" } }),
    )

    await setInputValue(nameInput(), "Ana Souza")
    expect(nameInput().value).toBe("Ana Souza")
    await act(async () => button("Cancelar").click())
    expect(nameInput().value).toBe("Maria da Silva")
  })

  it("mostra o erro do serviço ao salvar o nome", async () => {
    callbacks.onUpdateDisplayName.mockResolvedValueOnce({
      error: "Não foi possível concluir. Tente novamente.",
    })
    await renderPanel(
      panelUser({ user_metadata: { full_name: "Maria da Silva" } }),
    )

    await setInputValue(nameInput(), "Ana Souza")
    await act(async () => button("Salvar nome").click())
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "Não foi possível concluir. Tente novamente.",
    )
  })

  it("limita o nome a 80 caracteres e avisa sem salvar acima do teto", async () => {
    await renderPanel(
      panelUser({ user_metadata: { full_name: "Maria da Silva" } }),
    )
    expect(nameInput().maxLength).toBe(80)

    await setInputValue(nameInput(), "a".repeat(81))
    await act(async () => button("Salvar nome").click())
    expect(callbacks.onUpdateDisplayName).not.toHaveBeenCalled()
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "O nome pode ter no máximo 80 caracteres.",
    )
    expect(container.querySelector('[role="status"]')).toBeNull()

    await setInputValue(nameInput(), "a".repeat(80))
    await act(async () => button("Salvar nome").click())
    expect(callbacks.onUpdateDisplayName).toHaveBeenCalledWith("a".repeat(80))
    expect(container.querySelector('[role="status"]')?.textContent).toContain(
      "Nome salvo.",
    )
  })

  it("mostra contador de caracteres e avisa ao atingir o limite do nome", async () => {
    await renderPanel(
      panelUser({ user_metadata: { full_name: "Maria da Silva" } }),
    )
    const counter = () =>
      container.querySelector("#profile-name-counter")?.textContent
    expect(counter()).toContain("14/80 caracteres")
    expect(nameInput().getAttribute("aria-describedby")).toContain(
      "profile-name-counter",
    )
    expect(container.textContent).not.toContain("Limite de 80 caracteres")
    // O texto de ajuda continua visível junto ao contador.
    expect(container.textContent).toContain("com no máximo 80 caracteres")

    await setInputValue(nameInput(), "a".repeat(79))
    expect(counter()).toContain("79/80 caracteres")
    expect(container.textContent).not.toContain("Limite de 80 caracteres")

    // Ao atingir o teto (ex.: colar texto longo cortado pelo maxLength),
    // o corte deixa de ser silencioso: contador e aviso aparecem.
    await setInputValue(nameInput(), "a".repeat(80))
    expect(counter()).toContain("80/80 caracteres")
    expect(container.textContent).toContain("Limite de 80 caracteres atingido")

    await setInputValue(nameInput(), "Ana Souza")
    expect(counter()).toContain("9/80 caracteres")
    expect(container.textContent).not.toContain("Limite de 80 caracteres")
  })

  it("contador mostra nome armazenado acima do teto antes de salvar", async () => {
    await renderPanel(
      panelUser({ user_metadata: { full_name: "a".repeat(81) } }),
    )

    expect(
      container.querySelector("#profile-name-counter")?.textContent,
    ).toContain("81/80 caracteres")
    expect(container.textContent).toContain(
      "O nome pode ter no máximo 80 caracteres.",
    )
    expect(callbacks.onUpdateDisplayName).not.toHaveBeenCalled()
  })

  it("confirma visivelmente ao salvar o nome e ao removê-lo", async () => {
    await renderPanel(
      panelUser({ user_metadata: { full_name: "Maria da Silva" } }),
    )
    expect(container.querySelector('[role="status"]')).toBeNull()

    await setInputValue(nameInput(), "Ana Souza")
    await act(async () => button("Salvar nome").click())
    expect(container.querySelector('[role="status"]')?.textContent).toContain(
      "Nome salvo.",
    )

    // Editar de novo limpa a confirmação anterior.
    await setInputValue(nameInput(), "   ")
    expect(container.querySelector('[role="status"]')).toBeNull()

    await act(async () => button("Salvar nome").click())
    expect(callbacks.onUpdateDisplayName).toHaveBeenLastCalledWith(null)
    expect(container.querySelector('[role="status"]')?.textContent).toContain(
      "Nome removido.",
    )
  })

  it("a confirmação de salvamento some sozinha após alguns segundos", async () => {
    vi.useFakeTimers()
    try {
      await renderPanel(
        panelUser({ user_metadata: { full_name: "Maria da Silva" } }),
      )

      await setInputValue(nameInput(), "Ana Souza")
      await act(async () => button("Salvar nome").click())
      expect(container.querySelector('[role="status"]')?.textContent).toContain(
        "Nome salvo.",
      )

      await act(async () => {
        vi.advanceTimersByTime(4000)
      })
      expect(container.querySelector('[role="status"]')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it("não mostra confirmação quando salvar o nome falha", async () => {
    callbacks.onUpdateDisplayName.mockResolvedValueOnce({
      error: "Não foi possível concluir. Tente novamente.",
    })
    await renderPanel(
      panelUser({ user_metadata: { full_name: "Maria da Silva" } }),
    )

    await setInputValue(nameInput(), "Ana Souza")
    await act(async () => button("Salvar nome").click())
    expect(container.querySelector('[role="status"]')).toBeNull()
    expect(container.querySelector('[role="alert"]')).toBeTruthy()
  })

  it("lista somente os próprios avisos, com título, RA e status", async () => {
    await renderPanel(panelUser(), false, [
      sampleReport({
        id: "mine-1",
        title: "Buraco na pista",
        ra: "Asa Sul",
        status: "andamento",
      }),
      sampleReport({
        id: "theirs-1",
        title: "Poste apagado",
        ra: "Taguatinga",
        isOwner: false,
      }),
    ])

    expect(container.textContent).toContain("Buraco na pista")
    expect(container.textContent).toContain("Asa Sul")
    expect(container.textContent).toContain("Em andamento")
    expect(container.textContent).not.toContain("Poste apagado")
    expect(container.textContent).not.toContain("Taguatinga")
  })

  it("mostra o estado vazio quando não há avisos próprios na área", async () => {
    await renderPanel(panelUser(), false, [
      sampleReport({ id: "theirs-1", isOwner: false }),
    ])

    expect(container.textContent).toContain(
      "Você ainda não tem avisos nesta área do mapa.",
    )
  })

  it("abrir um aviso próprio chama onSelectReport com o id", async () => {
    await renderPanel(panelUser(), false, [
      sampleReport({ id: "mine-1", title: "Buraco na pista" }),
    ])

    await act(async () => button("Buraco na pista").click())
    expect(callbacks.onSelectReport).toHaveBeenCalledWith("mine-1")
  })

  it("mostra a gestão de bloqueios no perfil", async () => {
    await renderPanel(panelUser())

    expect(container.textContent).toContain("Autores bloqueados")
    expect(container.textContent).toContain("Você bloqueou 1 autor.")
    expect(button("Desbloquear autores")).toBeTruthy()
  })

  it("mostra o estado vazio e oculta o desbloqueio sem autores bloqueados", async () => {
    mocks.blockCount.mockResolvedValue(0)
    await renderPanel(panelUser())

    expect(container.textContent).toContain("Autores bloqueados")
    expect(container.textContent).toContain(
      "Você não bloqueou nenhum autor.",
    )
    expect(container.textContent).not.toContain(
      "Quero desbloquear todos os autores.",
    )
    expect(
      [...container.querySelectorAll("button")].some((element) =>
        element.textContent?.includes("Desbloquear autores"),
      ),
    ).toBe(false)
    expect(container.querySelector('input[type="checkbox"]')).toBeNull()
  })

  it("mantém os controles quando a contagem de bloqueios é desconhecida", async () => {
    mocks.blockCount.mockResolvedValue(null)
    await renderPanel(panelUser())

    expect(container.textContent).toContain("Autores bloqueados")
    expect(container.textContent).not.toContain(
      "Você não bloqueou nenhum autor.",
    )
    expect(button("Desbloquear autores")).toBeTruthy()
  })

  it("ignora contagem anterior que chega após desbloquear todos", async () => {
    let finishCount!: (count: number) => void
    mocks.blockCount.mockReturnValueOnce(new Promise<number>(resolve => { finishCount = resolve }))
    await renderPanel(panelUser())
    const confirm = container.querySelector<HTMLInputElement>('input[type="checkbox"]')!
    await act(async () => confirm.click())
    await act(async () => button("Desbloquear autores").click())
    expect(container.textContent).toContain("Você não bloqueou nenhum autor.")
    await act(async () => finishCount(2))
    expect(container.textContent).toContain("Você não bloqueou nenhum autor.")
    expect(container.textContent).not.toContain("Você bloqueou 2 autores.")
    expect(container.querySelector('input[type="checkbox"]')).toBeNull()
  })

  it("desbloquear autores chama onChanged", async () => {
    await renderPanel(panelUser())

    const confirm = container.querySelector<HTMLInputElement>(
      'input[type="checkbox"]',
    )
    if (!confirm) throw new Error("Confirmação de desbloqueio não encontrada")
    await act(async () => confirm.click())
    await act(async () => button("Desbloquear autores").click())

    expect(mocks.clearBlocks).toHaveBeenCalledOnce()
    expect(callbacks.onBlocksChanged).toHaveBeenCalledOnce()
    expect(container.textContent).toContain("Os autores foram desbloqueados.")
    expect(container.textContent).toContain(
      "Você não bloqueou nenhum autor.",
    )
  })
})
