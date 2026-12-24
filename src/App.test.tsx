// @vitest-environment jsdom

import { act, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Report } from "./data"
import type {
  ReportQueryResult,
  ReportStatusHistory,
  VoteMutationResult,
} from "./lib/reportService"

const mocks = vi.hoisted(() => ({
  auth: { user: { id: "test-user" } as { id: string } | null, loading: false },
  signOut: vi.fn(),
  fetchReports: vi.fn(),
  fetchMyVotes: vi.fn(),
  createReport: vi.fn(),
  setReportVote: vi.fn(),
  deleteReport: vi.fn(),
  updateReport: vi.fn(),
  acceptCommunityTerms: vi.fn(),
  changeReportStatus: vi.fn(),
  fetchOperatorAccess: vi.fn(),
  fetchReportStatusHistory: vi.fn(),
  view: { lat: -15.79, lng: -47.88, zoom: 12 },
  map: {
    flyTo: vi.fn(),
    setView: vi.fn(),
    getZoom: () => mocks.view.zoom,
    getCenter: () => ({ lat: mocks.view.lat, lng: mocks.view.lng }),
    getBounds: () => ({
      getSouth: () => -16,
      getNorth: () => -15,
      getWest: () => -48,
      getEast: () => -47,
    }),
  },
  mapClick: null as
    | ((e: { latlng: { lat: number; lng: number } }) => void)
    | null,
  mapEvents: {} as Record<string, () => void>,
  // Marcadores imperativos do rascunho (L.marker), para provar que o
  // cancelamento remove o pin do mapa.
  leafletMarker: vi.fn(),
  draftMarkers: [] as {
    coords: [number, number]
    addTo: ReturnType<typeof vi.fn>
    remove: ReturnType<typeof vi.fn>
  }[],
}))

vi.mock("react-leaflet", () => ({
  MapContainer: ({
    children,
    ref,
  }: {
    children: ReactNode
    ref?: unknown
  }) => {
    // React 19 passa ref como prop: entrega o mapa mockado ao App via ref,
    // como o MapContainer real faria.
    const mapRef = ref as
      | { current: unknown }
      | ((instance: unknown) => void)
      | null
      | undefined
    if (typeof mapRef === "function") mapRef(mocks.map)
    else if (mapRef) mapRef.current = mocks.map
    return children
  },
  TileLayer: () => null,
  Marker: () => null,
  useMap: () => mocks.map,
  useMapEvents: (events: {
    click?: (e: { latlng: { lat: number; lng: number } }) => void
    moveend?: () => void
    zoomend?: () => void
  }) => {
    // Guarda o clique do MapController para o teste do toque no mapa;
    // o observador de viewport não registra clique e não sobrescreve.
    if (events.click) mocks.mapClick = events.click
    if (events.moveend) mocks.mapEvents.moveend = events.moveend
    if (events.zoomend) mocks.mapEvents.zoomend = events.zoomend
    return mocks.map
  },
}))
vi.mock("leaflet", () => ({
  default: { divIcon: vi.fn(), marker: mocks.leafletMarker },
}))
vi.mock("./auth/AuthProvider", () => ({
  useAuth: () => ({ ...mocks.auth, signOut: mocks.signOut }),
  displayName: () => "Conta de teste",
}))
vi.mock("./auth/AuthModal", () => ({ AuthModal: () => null }))
vi.mock("./lib/gps", () => ({ getCurrentPosition: vi.fn() }))
vi.mock("./lib/reportService", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./lib/reportService")>()),
  ...mocks,
}))
vi.mock("./lib/accountDeletion", () => ({
  fetchAccountDeletionRequest: vi.fn().mockResolvedValue(null),
  requestAccountDeletion: vi.fn(),
}))
vi.mock("./lib/communitySafety", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./lib/communitySafety")>()),
  acceptCommunityTerms: mocks.acceptCommunityTerms,
}))

import App from "./App"
import { ReportServiceError } from "./lib/reportService"
import { fetchAccountDeletionRequest } from "./lib/accountDeletion"

function deferred<T>() {
  let resolve = (_value: T): void => {
    throw new Error("Promise não inicializada")
  }
  let reject = (_reason: Error): void => {
    throw new Error("Promise não inicializada")
  }
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const reportA: Report = {
  id: "report-A",
  category: "buraco",
  title: "Buraco no local A",
  description: "Descrição do aviso A",
  ra: "Plano Piloto",
  address: "Endereço de teste A",
  lat: -15.79,
  lng: -47.88,
  photo: "",
  status: "aberto",
  confirmations: 0,
  createdAt: "2026-09-05T12:00:00Z",
  isOwner: true,
}
const reportB: Report = {
  ...reportA,
  id: "report-B",
  title: "Buraco no local B",
  description: "Descrição do aviso B",
}
const historyEntry = (id: string): ReportStatusHistory => ({
  id,
  fromStatus: "aberto",
  toStatus: "andamento",
  reason: `Histórico exclusivo do aviso ${id}`,
  changedAt: "2026-09-05T12:00:00Z",
})

let container: HTMLDivElement
let root: Root
let serverReports: Report[]
let serverVotes: Set<string>

function response(): ReportQueryResult {
  return {
    reports: serverReports.map((report) => ({ ...report })),
    truncated: false,
    source: "supabase",
  }
}

async function render() {
  await act(async () => root.render(<App />))
}

function button(
  text: string,
  scope: ParentNode = container,
): HTMLButtonElement {
  const result = [...scope.querySelectorAll("button")].find((element) =>
    element.textContent?.toLowerCase().includes(text.toLowerCase()),
  )
  if (!result) throw new Error(`Botão não encontrado: ${text}`)
  return result
}

async function click(element: HTMLElement) {
  await act(async () => element.click())
}

function profilePanel(): Element {
  const element = container.querySelector(
    '[role="dialog"][aria-label="Perfil e meus avisos"]',
  )
  if (!element) throw new Error("Painel de perfil não encontrado")
  return element
}

function profilePanelButton(text: string): HTMLButtonElement {
  const result = [...profilePanel().querySelectorAll("button")].find(
    (element) =>
      element.textContent?.toLowerCase().includes(text.toLowerCase()),
  )
  if (!result) throw new Error(`Botão não encontrado no perfil: ${text}`)
  return result
}

function signOutConfirmDialog(): Element | null {
  return container.querySelector('[role="alertdialog"]')
}

async function selectReport(report: Report, mobile = false) {
  if (mobile) {
    await click(button("▤ Avisos"))
    const lists = container.querySelectorAll("ul")
    await click(button(report.title, lists[lists.length - 1]))
  } else {
    await click(button(report.title, container.querySelector("aside")!))
  }
}

function detail() {
  return container.querySelector("main")!
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.acceptCommunityTerms.mockResolvedValue(undefined)
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  vi.stubGlobal(
    "URL",
    Object.assign(URL, {
      createObjectURL: vi.fn(() => "blob:test-preview"),
      revokeObjectURL: vi.fn(),
    }),
  )
  mocks.auth.user = { id: "test-user" }
  mocks.view = { lat: -15.79, lng: -47.88, zoom: 12 }
  mocks.mapEvents = {}
  // resetAllMocks apaga a implementação: reinstala o L.marker registrando
  // cada pin de rascunho criado, com addTo/remove observáveis.
  mocks.draftMarkers = []
  mocks.leafletMarker.mockImplementation((coords: [number, number]) => {
    const marker: (typeof mocks.draftMarkers)[number] = {
      coords,
      addTo: vi.fn(() => marker),
      remove: vi.fn(),
    }
    mocks.draftMarkers.push(marker)
    return marker
  })
  serverReports = [{ ...reportA }, { ...reportB }]
  serverVotes = new Set()
  mocks.fetchReports.mockImplementation(async () => response())
  mocks.fetchMyVotes.mockImplementation(async () => new Set(serverVotes))
  mocks.fetchOperatorAccess.mockResolvedValue(false)
  mocks.fetchReportStatusHistory.mockResolvedValue([])
  mocks.updateReport.mockImplementation(async (input) => {
    const report = {
      ...serverReports.find((row) => row.id === input.id)!,
      ...input,
    }
    serverReports = serverReports.map((row) =>
      row.id === report.id ? report : row,
    )
    return { report, photoCleanupFailed: false }
  })
  container = document.createElement("div")
  document.body.append(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

describe("carregamento de meus avisos", () => {
  it("preserva avisos quando os votos falham e só libera voto após recuperar a consulta", async () => {
    mocks.fetchMyVotes.mockRejectedValueOnce(new Error("votos indisponíveis"))
    await render()
    await selectReport(reportA)
    expect(detail().textContent).toContain(reportA.title)
    expect(button("Confirmação indisponível", detail()).disabled).toBe(true)
    await click(button("Confirmação indisponível", detail()))
    expect(mocks.setReportVote).not.toHaveBeenCalled()
    serverVotes.add(reportA.id)
    await click(button("tentar novamente"))
    expect(button("Você confirmou", detail()).disabled).toBe(false)
    expect(container.querySelector('[role="alert"]')).toBeNull()
  })
  it("desativa filtro indisponível e carrega avisos gerais com explicação", async () => {
    mocks.fetchReports.mockImplementation(async (query) => {
      if (query.onlyMine) {
        throw new ReportServiceError(
          "fetch_mine_unavailable",
          "O filtro Meus avisos está indisponível. Exibindo os avisos gerais do mapa.",
        )
      }
      return response()
    })
    await render()
    await click(button("Meus avisos"))
    expect(button("Meus avisos").getAttribute("aria-pressed")).toBe("false")
    expect(mocks.fetchReports).toHaveBeenLastCalledWith(
      expect.objectContaining({ onlyMine: false }),
    )
    expect(container.textContent).toContain(
      "O filtro Meus avisos está indisponível",
    )
    await selectReport(reportB, true)
    expect(detail().textContent).toContain(reportB.title)
  })

  it("mantém o filtro e permite tentar novamente em falha de rede", async () => {
    await render()
    mocks.fetchReports.mockRejectedValueOnce(
      new ReportServiceError("fetch", "Falha temporária"),
    )
    await click(button("Meus avisos"))
    expect(button("Meus avisos").getAttribute("aria-pressed")).toBe("true")
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "Falha temporária",
    )
    await click(button("tentar novamente"))
    expect(mocks.fetchReports).toHaveBeenLastCalledWith(
      expect.objectContaining({ onlyMine: true }),
    )
    expect(container.querySelector('[role="alert"]')).toBeNull()
  })
})

describe("perfil e meus avisos", () => {
  it("não trata o resultado da conta anterior como avisos da conta atual", async () => {
    await render()
    await click(
      container.querySelector<HTMLButtonElement>(
        'button[aria-label="Abrir perfil e meus avisos"]',
      )!,
    )
    expect(profilePanel().textContent).toContain(reportA.title)
    const next = deferred<ReportQueryResult>()
    mocks.fetchReports.mockReturnValueOnce(next.promise)
    mocks.auth.user = { id: "next-user" }
    await render()
    // A troca de conta fecha o painel da conta anterior em vez de
    // mantê-lo aberto sobre os dados dela.
    expect(
      container.querySelector(
        '[role="dialog"][aria-label="Perfil e meus avisos"]',
      ),
    ).toBeNull()
    expect(container.textContent).not.toContain(reportA.title)
    await act(async () => next.resolve({ ...response(), reports: [reportB] }))
    await click(
      container.querySelector<HTMLButtonElement>(
        'button[aria-label="Abrir perfil e meus avisos"]',
      )!,
    )
    expect(profilePanel().textContent).toContain(reportB.title)
    expect(profilePanel().textContent).not.toContain(reportA.title)
  })

  it("abre o painel de perfil pelo selo da conta e mostra o rótulo privado", async () => {
    await render()
    expect(
      container.querySelector(
        '[role="dialog"][aria-label="Perfil e meus avisos"]',
      ),
    ).toBeNull()

    await click(
      container.querySelector<HTMLButtonElement>(
        'button[aria-label="Abrir perfil e meus avisos"]',
      )!,
    )

    expect(profilePanel().textContent).toContain("Conta de teste")
    expect(profilePanel().textContent).toContain("Meus avisos")
    expect(
      container.querySelectorAll(
        'button[aria-label="Solicitar exclusão da conta"]',
      ),
    ).toHaveLength(1)
    expect(profilePanelButton("Sair")).toBeTruthy()

    await click(
      profilePanel().querySelector<HTMLButtonElement>(
        'button[aria-label="Fechar perfil"]',
      )!,
    )
    expect(
      container.querySelector(
        '[role="dialog"][aria-label="Perfil e meus avisos"]',
      ),
    ).toBeNull()
  })

  it("o Sair do cabeçalho tem alvo de clique de botão, não de link pequeno", async () => {
    await render()
    const header = container.querySelector("header")!
    const signOutButton = button("Sair", header)
    // Nome acessível e comportamento inalterados; só a área clicável e a
    // moldura acompanham os botões vizinhos (Entrar/Novo aviso).
    expect(signOutButton.textContent?.trim()).toBe("Sair")
    expect(signOutButton.type).toBe("button")
    expect(signOutButton.className).toContain("border")
    expect(signOutButton.className).toContain("px-3")
    expect(signOutButton.className).toContain("py-2")
    expect(signOutButton.className).toContain("whitespace-nowrap")
    expect(signOutButton.className).not.toContain("underline")
    expect(signOutButton.className).not.toContain("text-xs")
  })

  it("o Sair do cabeçalho pede confirmação e cancelar mantém a sessão", async () => {
    await render()
    const header = container.querySelector("header")!
    await click(button("Sair", header))

    // Um clique acidental não desloga: só abre a confirmação.
    expect(mocks.signOut).not.toHaveBeenCalled()
    const dialog = signOutConfirmDialog()
    expect(dialog).toBeTruthy()
    expect(dialog!.textContent).toContain("Sair da conta?")
    // O foco começa em Cancelar, para Enter acidental não deslogar.
    expect(document.activeElement?.textContent?.trim()).toBe("Cancelar")

    await click(button("Cancelar", dialog!))
    expect(signOutConfirmDialog()).toBeNull()
    expect(mocks.signOut).not.toHaveBeenCalled()
    // Sessão mantida: o cabeçalho continua no estado autenticado.
    expect(button("Sair", header)).toBeTruthy()
    // Cancelar pelo cabeçalho não abre o painel de perfil.
    expect(
      container.querySelector(
        '[role="dialog"][aria-label="Perfil e meus avisos"]',
      ),
    ).toBeNull()
  })

  it("Escape e clique no fundo cancelam a confirmação de saída", async () => {
    await render()
    const header = container.querySelector("header")!

    await click(button("Sair", header))
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      )
    })
    expect(signOutConfirmDialog()).toBeNull()
    expect(mocks.signOut).not.toHaveBeenCalled()

    await click(button("Sair", header))
    const backdrop = signOutConfirmDialog()!.parentElement!
    await click(backdrop)
    expect(signOutConfirmDialog()).toBeNull()
    expect(mocks.signOut).not.toHaveBeenCalled()
    expect(button("Sair", header)).toBeTruthy()
  })

  it("confirmar a saída pelo cabeçalho encerra a sessão uma vez", async () => {
    await render()
    const header = container.querySelector("header")!
    await click(button("Sair", header))
    await click(button("Sair da conta", signOutConfirmDialog()!))

    expect(mocks.signOut).toHaveBeenCalledOnce()
    expect(signOutConfirmDialog()).toBeNull()
  })

  it("o Sair do perfil pede a mesma confirmação antes de deslogar", async () => {
    await render()
    await click(
      container.querySelector<HTMLButtonElement>(
        'button[aria-label="Abrir perfil e meus avisos"]',
      )!,
    )
    await click(profilePanelButton("Sair"))

    expect(mocks.signOut).not.toHaveBeenCalled()
    expect(signOutConfirmDialog()).toBeTruthy()

    await click(button("Cancelar", signOutConfirmDialog()!))
    expect(signOutConfirmDialog()).toBeNull()
    expect(mocks.signOut).not.toHaveBeenCalled()
    // Sessão mantida após cancelar pelo perfil — e o painel volta,
    // em vez de o usuário cair no mapa.
    expect(button("Sair", container.querySelector("header")!)).toBeTruthy()
    expect(profilePanel()).toBeTruthy()

    await click(profilePanelButton("Sair"))
    await click(button("Sair da conta", signOutConfirmDialog()!))
    expect(mocks.signOut).toHaveBeenCalledOnce()
    expect(signOutConfirmDialog()).toBeNull()
    // Confirmar fecha também o painel de perfil.
    expect(
      container.querySelector(
        '[role="dialog"][aria-label="Perfil e meus avisos"]',
      ),
    ).toBeNull()
  })

  it("Escape e clique no fundo da confirmação voltam ao perfil como estava", async () => {
    await render()
    await click(
      container.querySelector<HTMLButtonElement>(
        'button[aria-label="Abrir perfil e meus avisos"]',
      )!,
    )
    // Nome editado e ainda não salvo: cancelar a saída não pode perdê-lo.
    const nameInput = profilePanel().querySelector<HTMLInputElement>(
      'input[aria-label="Nome"]',
    )!
    await act(async () => setInputValue(nameInput, "Nome em edição"))

    const profileSignOut = profilePanelButton("Sair")
    profileSignOut.focus()
    await click(profileSignOut)
    expect(signOutConfirmDialog()).toBeTruthy()
    expect(document.activeElement?.textContent?.trim()).toBe("Cancelar")

    // Escape cancela só a confirmação: o perfil continua aberto atrás.
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      )
    })
    expect(signOutConfirmDialog()).toBeNull()
    expect(mocks.signOut).not.toHaveBeenCalled()
    expect(profilePanel()).toBeTruthy()
    expect(
      profilePanel().querySelector<HTMLInputElement>(
        'input[aria-label="Nome"]',
      )!.value,
    ).toBe("Nome em edição")
    // O foco volta ao "Sair" do perfil que abriu a confirmação.
    expect(document.activeElement).toBe(profilePanelButton("Sair"))

    // Clique no fundo também cancela voltando ao perfil.
    await click(profilePanelButton("Sair"))
    const backdrop = signOutConfirmDialog()!.parentElement!
    await click(backdrop)
    expect(signOutConfirmDialog()).toBeNull()
    expect(mocks.signOut).not.toHaveBeenCalled()
    expect(profilePanel()).toBeTruthy()

    // Sem a confirmação aberta, o Escape volta a fechar o perfil.
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      )
    })
    expect(
      container.querySelector(
        '[role="dialog"][aria-label="Perfil e meus avisos"]',
      ),
    ).toBeNull()
  })

  it("o botão Meus avisos do perfil ativa o filtro e fecha o painel", async () => {
    await render()
    await click(
      container.querySelector<HTMLButtonElement>(
        'button[aria-label="Abrir perfil e meus avisos"]',
      )!,
    )
    await click(profilePanelButton("Meus avisos"))

    expect(mocks.fetchReports).toHaveBeenLastCalledWith(
      expect.objectContaining({ onlyMine: true }),
    )
    expect(
      container.querySelector(
        '[role="dialog"][aria-label="Perfil e meus avisos"]',
      ),
    ).toBeNull()
  })

  it("o alternador Meus avisos da barra lateral usa o mesmo filtro", async () => {
    await render()
    const sidebar = container.querySelector("aside")!
    const toggle = button("Meus avisos", sidebar)

    await click(toggle)
    expect(toggle.getAttribute("aria-pressed")).toBe("true")
    expect(mocks.fetchReports).toHaveBeenLastCalledWith(
      expect.objectContaining({ onlyMine: true }),
    )

    await click(toggle)
    expect(toggle.getAttribute("aria-pressed")).toBe("false")
    expect(mocks.fetchReports).toHaveBeenLastCalledWith(
      expect.objectContaining({ onlyMine: false }),
    )
  })

  it("encerra o filtro Meus avisos ao sair e mostra o estado vazio genérico", async () => {
    serverReports = []
    await render()
    const sidebar = container.querySelector("aside")!
    await click(button("Meus avisos", sidebar))
    expect(sidebar.textContent).toContain(
      "Você ainda não tem avisos nesta área do mapa.",
    )

    mocks.auth.user = null
    await render()

    expect(sidebar.textContent).not.toContain(
      "Você ainda não tem avisos nesta área do mapa.",
    )
    expect(sidebar.textContent).toContain(
      "Nenhum aviso nesta área ainda. Seja o primeiro a reportar um problema nesta área.",
    )
    expect(mocks.fetchReports).toHaveBeenLastCalledWith(
      expect.objectContaining({ onlyMine: false, userId: undefined }),
    )
    expect(
      [...sidebar.querySelectorAll("button")].some((element) =>
        element.textContent?.includes("Meus avisos"),
      ),
    ).toBe(false)

    // O filtro não ressuscita no próximo login: a sessão nova começa geral.
    mocks.auth.user = { id: "test-user" }
    await render()
    expect(button("Meus avisos", sidebar).getAttribute("aria-pressed")).toBe(
      "false",
    )
  })

  it("encerra filtros de status e tipo ao sair, sem ressuscitar no próximo login", async () => {
    serverReports = []
    await render()
    const sidebar = container.querySelector("aside")!
    await click(button("Aberto", sidebar))
    await click(button("Buraco na via", sidebar))
    expect(mocks.fetchReports).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: "aberto", categories: ["buraco"] }),
    )
    expect(sidebar.textContent).toContain("esses filtros")

    mocks.auth.user = null
    await render()

    expect(mocks.fetchReports).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: undefined, categories: [] }),
    )
    expect(sidebar.textContent).not.toContain("esses filtros")
    expect(sidebar.textContent).toContain(
      "Nenhum aviso nesta área ainda. Seja o primeiro a reportar um problema nesta área.",
    )
    expect(button("todos", sidebar).className).toContain("bg-ink")

    // O próximo login começa sem filtros, como o "Meus avisos".
    mocks.auth.user = { id: "test-user" }
    await render()
    expect(mocks.fetchReports).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: undefined, categories: [] }),
    )
    expect(button("todos", sidebar).className).toContain("bg-ink")
  })

  it("ao sair, recarrega uma única vez já sem filtros, sem estado intermediário", async () => {
    serverReports = []
    await render()
    const sidebar = container.querySelector("aside")!
    await click(button("Aberto", sidebar))
    await click(button("Buraco na via", sidebar))

    // A saída dispara a recarga real do feed de visitante: ela deve ser
    // uma só, já com os filtros encerrados. Antes, a primeira consulta
    // saía com os filtros antigos e uma segunda a substituía, deixando
    // o "Atualizar avisos" girando e o filtro de tipo tingido no meio
    // da transição.
    mocks.fetchReports.mockClear()
    const pending = deferred<ReportQueryResult>()
    mocks.fetchReports.mockReturnValueOnce(pending.promise)
    mocks.auth.user = null
    await render()

    expect(mocks.fetchReports).toHaveBeenCalledOnce()
    expect(mocks.fetchReports).toHaveBeenCalledWith(
      expect.objectContaining({
        status: undefined,
        categories: [],
        onlyMine: false,
        userId: undefined,
      }),
    )
    // O filtro de tipo já assentou: sem a cor de ativo.
    expect(button("Buraco na via", sidebar).style.background).toBe("")
    expect(button("todos", sidebar).className).toContain("bg-ink")
    // A recarga é real, então o indicador ocupado continua honesto —
    // mas sem o "Atualizando…" da atualização manual.
    const refreshButton = container.querySelector<HTMLButtonElement>(
      '[aria-label="Atualizar avisos"]',
    )!
    expect(refreshButton.getAttribute("aria-busy")).toBe("true")
    expect(refreshButton.disabled).toBe(false)
    expect(container.textContent).not.toContain("Atualizando…")

    await act(async () => pending.resolve(response()))
    expect(refreshButton.getAttribute("aria-busy")).toBe("false")
    expect(container.textContent).not.toContain("Atualizado")
  })

  it("visitante que nunca entrou mantém os filtros escolhidos", async () => {
    mocks.auth.user = null
    serverReports = []
    await render()
    const sidebar = container.querySelector("aside")!
    await click(button("Aberto", sidebar))
    await click(button("Buraco na via", sidebar))

    await render()

    expect(mocks.fetchReports).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: "aberto", categories: ["buraco"] }),
    )
    expect(button("Aberto", sidebar).className).toContain("bg-ink")
  })

  it("fecha a confirmação e limpa filtros se a sessão expirar", async () => {
    await render()
    const sidebar = container.querySelector("aside")!
    await click(button("Aberto", sidebar))
    await click(button("Buraco na via", sidebar))
    await click(button("Sair", container.querySelector("header")!))
    expect(signOutConfirmDialog()).toBeTruthy()

    mocks.auth.user = null
    await render()
    expect(signOutConfirmDialog()).toBeNull()
    expect(mocks.fetchReports).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: undefined, categories: [] }),
    )

    mocks.auth.user = { id: "test-user" }
    await render()
    expect(signOutConfirmDialog()).toBeNull()
    expect(mocks.signOut).not.toHaveBeenCalled()
  })

  it("usa o mesmo texto de feed vazio sem filtro na barra lateral e no painel compacto", async () => {
    serverReports = []
    await render()
    const emptyCopy =
      "Nenhum aviso nesta área ainda. Seja o primeiro a reportar um problema nesta área."
    const sidebar = container.querySelector("aside")!
    expect(sidebar.textContent).toContain(emptyCopy)

    await click(button("▤ Avisos"))
    const lists = container.querySelectorAll("ul")
    const compactPanel = lists[lists.length - 1]
    expect(compactPanel.textContent).toContain(emptyCopy)
    // Uma ocorrência por superfície, sem variantes divergentes do mesmo estado.
    expect(container.textContent?.split(emptyCopy)).toHaveLength(3)
    expect(container.textContent).not.toContain("Ainda não há avisos")
    expect(container.textContent).not.toContain("no seu bairro")
  })
})

describe("limpeza de estado na troca de identidade", () => {
  // Deixa a conta A com "Meus avisos" ativo, o próprio aviso selecionado
  // (Editar/Excluir visíveis) e o voto dela marcado.
  async function renderAccountAWithOwnReportSelected() {
    serverVotes.add(reportA.id)
    await render()
    await click(button("Meus avisos", container.querySelector("aside")!))
    await selectReport(reportA)
    expect(detail().textContent).toContain("Você confirmou")
    expect(button("Editar", detail())).toBeTruthy()
    expect(button("Excluir", detail())).toBeTruthy()
  }

  it("sair limpa seleção, voto e autoria mesmo com o aviso de volta no feed público", async () => {
    await renderAccountAWithOwnReportSelected()

    // O mesmo aviso volta como público: sem autoria e sem o voto de A.
    serverReports = [{ ...reportA, isOwner: false }, { ...reportB }]
    serverVotes = new Set()
    mocks.auth.user = null
    await render()

    expect(mocks.fetchReports).toHaveBeenLastCalledWith(
      expect.objectContaining({ onlyMine: false, userId: undefined }),
    )
    // A seleção de A não atravessa a saída: nenhum detalhe aberto.
    expect(detail().querySelector("h2")).toBeNull()
    expect(container.textContent).not.toContain("Você confirmou")

    await selectReport(reportA)
    expect(button("Confirmo que existe", detail())).toBeTruthy()
    expect(detail().textContent).not.toContain("Editar")
    expect(detail().textContent).not.toContain("Excluir")
  })

  it("falha na recarga pós-saída não deixa Meus avisos, voto nem Editar/Excluir da conta anterior", async () => {
    await renderAccountAWithOwnReportSelected()

    mocks.fetchReports.mockRejectedValueOnce(
      new Error("Falha ao recarregar o feed"),
    )
    mocks.auth.user = null
    await render()

    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "Falha ao recarregar o feed",
    )
    // Nada da conta A sobrevive à recarga que falhou.
    expect(container.textContent).not.toContain(reportA.title)
    expect(container.textContent).not.toContain("Você confirmou")
    expect(container.textContent).not.toContain("Editar")
    expect(
      [...container.querySelectorAll("button")].some((element) =>
        element.textContent?.includes("Meus avisos"),
      ),
    ).toBe(false)
  })

  it("troca direta A -> B com recarga falha não expõe a conta A para B", async () => {
    await renderAccountAWithOwnReportSelected()

    mocks.fetchReports.mockRejectedValueOnce(
      new Error("Falha ao recarregar o feed"),
    )
    mocks.auth.user = { id: "next-user" }
    await render()

    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "Falha ao recarregar o feed",
    )
    expect(container.textContent).not.toContain(reportA.title)
    expect(container.textContent).not.toContain("Você confirmou")
    expect(container.textContent).not.toContain("Editar")
    expect(
      button("Meus avisos", container.querySelector("aside")!).getAttribute(
        "aria-pressed",
      ),
    ).toBe("false")

    // Ao tentar de novo, B vê o feed dela: sem autoria nem voto de A.
    serverReports = [{ ...reportB, isOwner: false }]
    serverVotes = new Set()
    await click(button("tentar novamente"))
    expect(mocks.fetchReports).toHaveBeenLastCalledWith(
      expect.objectContaining({ onlyMine: false, userId: "next-user" }),
    )
    await selectReport(reportB)
    expect(button("Confirmo que existe", detail())).toBeTruthy()
    expect(detail().textContent).not.toContain("Editar")
    expect(detail().textContent).not.toContain("Excluir")
  })

  it("sessão expirada fecha o formulário de novo aviso e remove o pin do rascunho", async () => {
    await render()
    await click(button("Novo aviso"))
    await act(async () => {
      mocks.mapClick!({ latlng: { lat: -15.8, lng: -47.9 } })
    })
    expect(container.textContent).toContain("Publicar aviso")
    expect(mocks.draftMarkers).toHaveLength(1)
    expect(mocks.draftMarkers[0].remove).not.toHaveBeenCalled()

    // Expiração (ex.: saída em outra aba): o rascunho de A não fica
    // aberto para o visitante publicar sem conta.
    mocks.auth.user = null
    await render()

    expect(container.textContent).not.toContain("Publicar aviso")
    expect(container.textContent).not.toContain(
      "Toque no mapa para marcar o local",
    )
    expect(mocks.draftMarkers[0].remove).toHaveBeenCalledTimes(1)
  })

  it("troca A -> B também fecha o fluxo de novo aviso aberto", async () => {
    await render()
    await click(button("Novo aviso"))
    expect(container.textContent).toContain("Toque no mapa para marcar o local")

    mocks.auth.user = { id: "next-user" }
    await render()

    expect(container.textContent).not.toContain(
      "Toque no mapa para marcar o local",
    )
    expect(container.textContent).not.toContain("Publicar aviso")
  })
})

describe("troca de aviso e edição", () => {
  it.each([false, true])(
    "edita os dados de B depois de visitar A (lista mobile: %s)",
    async (mobile) => {
      await render()
      await selectReport(reportA, mobile)
      await selectReport(reportB, mobile)
      await click(button("Editar", detail()))

      expect(
        detail().querySelector<HTMLInputElement>('input:not([type="file"])')
          ?.value,
      ).toBe(reportB.title)
      await click(button("Salvar", detail()))

      expect(mocks.updateReport).toHaveBeenCalledWith(
        expect.objectContaining({
          id: reportB.id,
          title: reportB.title,
          description: reportB.description,
        }),
      )
    },
  )

  it("descarta rascunho e libera preview ao mudar o aviso durante uma edição", async () => {
    await render()
    await selectReport(reportA)
    await click(button("Editar", detail()))
    const fileInput =
      detail().querySelector<HTMLInputElement>('input[type="file"]')!
    Object.defineProperty(fileInput, "files", {
      value: [new File(["photo"], "photo.jpg", { type: "image/jpeg" })],
    })
    await act(async () => {
      fileInput.dispatchEvent(new Event("change", { bubbles: true }))
    })

    await selectReport(reportB)
    expect(detail().querySelector('input[type="file"]')).toBeNull()
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:test-preview")
    await click(button("Editar", detail()))
    await click(button("Salvar", detail()))
    expect(mocks.updateReport).toHaveBeenCalledWith(
      expect.objectContaining({ id: reportB.id, photoFile: null }),
    )
  })

  it("não transfere a confirmação de exclusão de A para B", async () => {
    await render()
    await selectReport(reportA)
    await click(button("Excluir", detail()))
    expect(button("Confirmar exclusão?", detail())).toBeTruthy()

    await selectReport(reportB)
    await click(button("Excluir", detail()))
    expect(mocks.deleteReport).not.toHaveBeenCalled()
    expect(button("Confirmar exclusão?", detail())).toBeTruthy()
  })

  it("mantém o aviso e apresenta o erro quando a exclusão não é confirmada", async () => {
    mocks.deleteReport.mockRejectedValue(new Error("Exclusão não confirmada"))
    await render()
    await selectReport(reportA)
    await click(button("Excluir", detail()))
    await click(button("Confirmar exclusão?", detail()))

    expect(detail().textContent).toContain("Exclusão não confirmada")
    expect(container.querySelector("aside")?.textContent).toContain(
      reportA.title,
    )
  })

  it("uma exclusão atrasada de A preserva a seleção atual de B", async () => {
    const deletion = deferred<{ photoCleanupFailed: boolean }>()
    mocks.deleteReport.mockReturnValueOnce(deletion.promise)
    await render()
    await selectReport(reportA)
    await click(button("Excluir", detail()))
    await click(button("Confirmar exclusão?", detail()))
    await selectReport(reportB)
    serverReports = [{ ...reportB }]
    await act(async () => deletion.resolve({ photoCleanupFailed: false }))

    expect(detail().querySelector("h2")?.textContent).toBe(reportB.title)
    expect(container.querySelector("aside")?.textContent).not.toContain(
      reportA.title,
    )
  })
})

describe("votos e respostas fora de ordem", () => {
  it.each(["antes", "depois"])(
    "ignora consulta antiga que termina %s do voto",
    async (order) => {
      await render()
      await selectReport(reportA)
      const oldResult = response()
      const oldQuery = deferred<ReportQueryResult>()
      const vote = deferred<VoteMutationResult>()
      mocks.fetchReports.mockReturnValueOnce(oldQuery.promise)
      mocks.setReportVote.mockReturnValueOnce(vote.promise)
      await click(
        container.querySelector<HTMLButtonElement>(
          '[title="Atualizar avisos"]',
        )!,
      )
      await click(button("Confirmo que existe", detail()))
      const finishOldQuery = async () =>
        act(async () => oldQuery.resolve(oldResult))

      if (order === "antes") {
        await finishOldQuery()
        expect(button("Atualizando…", detail()).textContent).toContain("(1)")
      }
      serverReports[0] = { ...reportA, confirmations: 1 }
      serverVotes.add(reportA.id)
      await act(async () => vote.resolve({ voted: true, confirmations: 1 }))
      if (order === "depois") await finishOldQuery()

      expect(button("Você confirmou", detail()).textContent).toContain("(1)")
      expect(mocks.setReportVote).toHaveBeenCalledExactlyOnceWith(
        reportA.id,
        true,
      )
    },
  )

  it("aplica o filtro mais recente após o voto e faz rollback quando ele falha", async () => {
    await render()
    await selectReport(reportA)
    const vote = deferred<VoteMutationResult>()
    mocks.setReportVote.mockReturnValueOnce(vote.promise)
    await click(button("Confirmo que existe", detail()))
    const callsBeforeFilter = mocks.fetchReports.mock.calls.length
    await click(button("resolvido", container.querySelector("aside")!))
    expect(mocks.fetchReports).toHaveBeenCalledTimes(callsBeforeFilter)

    await act(async () => vote.reject(new Error("Falha de confirmação")))
    expect(mocks.fetchReports).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: "resolvido" }),
    )
    expect(button("Confirmo que existe", detail()).textContent).toContain("(0)")
    expect(container.textContent).toContain("Falha de confirmação")
    expect(button("Confirmo que existe", detail()).disabled).toBe(false)
  })

  it("ignora dados e erro de uma consulta substituída por outro filtro", async () => {
    await render()
    const oldQuery = deferred<ReportQueryResult>()
    mocks.fetchReports.mockReturnValueOnce(oldQuery.promise)
    await click(
      container.querySelector<HTMLButtonElement>('[title="Atualizar avisos"]')!,
    )
    await click(button("resolvido", container.querySelector("aside")!))
    await act(async () => oldQuery.reject(new Error("Erro de consulta antiga")))

    expect(container.textContent).not.toContain("Erro de consulta antiga")
    expect(
      container.querySelector<HTMLButtonElement>('[title="Atualizar avisos"]')
        ?.disabled,
    ).toBe(false)
  })

  it("espera votos de dois avisos antes de recarregar o estado do banco", async () => {
    const firstVote = deferred<VoteMutationResult>()
    const secondVote = deferred<VoteMutationResult>()
    mocks.setReportVote
      .mockReturnValueOnce(firstVote.promise)
      .mockReturnValueOnce(secondVote.promise)
    await render()
    await selectReport(reportA)
    await click(button("Confirmo que existe", detail()))
    await selectReport(reportB)
    await click(button("Confirmo que existe", detail()))
    const callsBeforeCompletion = mocks.fetchReports.mock.calls.length
    serverReports[0] = { ...reportA, confirmations: 1 }
    serverVotes.add(reportA.id)
    await act(async () => firstVote.resolve({ voted: true, confirmations: 1 }))
    expect(mocks.fetchReports).toHaveBeenCalledTimes(callsBeforeCompletion)
    expect(button("Atualizando…", detail()).disabled).toBe(true)

    serverReports[1] = { ...reportB, confirmations: 1 }
    serverVotes.add(reportB.id)
    await act(async () => secondVote.resolve({ voted: true, confirmations: 1 }))
    expect(button("Você confirmou", detail()).textContent).toContain("(1)")
    await selectReport(reportA)
    expect(button("Você confirmou", detail()).textContent).toContain("(1)")
    expect(mocks.fetchReports).toHaveBeenCalledTimes(callsBeforeCompletion + 1)
  })
})

describe("histórico do aviso selecionado", () => {
  it.each([false, true])(
    "ignora histórico antigo de A após selecionar B (falha: %s)",
    async (fails) => {
      mocks.fetchOperatorAccess.mockResolvedValue(true)
      const oldHistory = deferred<ReportStatusHistory[]>()
      mocks.fetchReportStatusHistory.mockImplementation(async (id) =>
        id === reportA.id ? oldHistory.promise : [historyEntry("B")],
      )
      await render()
      await selectReport(reportA)
      await selectReport(reportB)
      await act(async () => {
        if (fails) oldHistory.reject(new Error("Erro antigo do aviso A"))
        else oldHistory.resolve([historyEntry("A")])
      })

      expect(detail().textContent).toContain(historyEntry("B").reason)
      expect(detail().textContent).not.toContain(historyEntry("A").reason)
      expect(container.textContent).not.toContain("Erro antigo do aviso A")
    },
  )

  it("oculta o histórico anterior enquanto o próximo ainda está carregando", async () => {
    mocks.fetchOperatorAccess.mockResolvedValue(true)
    const newHistory = deferred<ReportStatusHistory[]>()
    mocks.fetchReportStatusHistory.mockImplementation(async (id) =>
      id === reportA.id ? [historyEntry("A")] : newHistory.promise,
    )
    await render()
    await selectReport(reportA)
    await selectReport(reportB)
    expect(detail().textContent).not.toContain(historyEntry("A").reason)
    expect(detail().textContent).toContain("Carregando…")
    await act(async () => newHistory.resolve([historyEntry("B")]))
    expect(detail().textContent).toContain(historyEntry("B").reason)
  })

  it("não restaura histórico nem erros de uma sessão encerrada", async () => {
    mocks.fetchOperatorAccess.mockResolvedValue(true)
    const history = deferred<ReportStatusHistory[]>()
    mocks.fetchReportStatusHistory.mockReturnValueOnce(history.promise)
    await render()
    await selectReport(reportA)
    mocks.auth.user = null
    await render()
    await act(async () => history.reject(new Error("Erro da sessão anterior")))

    expect(detail().textContent).not.toContain("Histórico")
    expect(container.textContent).not.toContain("Erro da sessão anterior")
  })

  it("uma mudança de status atrasada de A recarrega somente o histórico selecionado em B", async () => {
    mocks.fetchOperatorAccess.mockResolvedValue(true)
    mocks.fetchReportStatusHistory.mockImplementation(async (id) => [
      historyEntry(id),
    ])
    const change = deferred<void>()
    mocks.changeReportStatus.mockReturnValueOnce(change.promise)
    await render()
    await selectReport(reportA)
    const reason = detail().querySelector("textarea")!
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      )!.set!.call(reason, "Equipe iniciou a análise do aviso.")
      reason.dispatchEvent(new Event("input", { bubbles: true }))
    })
    await click(button("Atualizar status", detail()))
    expect(mocks.changeReportStatus).toHaveBeenCalledWith(
      expect.objectContaining({
        reportId: reportA.id,
        reason: "Equipe iniciou a análise do aviso.",
      }),
    )
    await selectReport(reportB)
    serverReports[0] = { ...reportA, status: "andamento" }
    await act(async () => change.resolve())

    expect(mocks.fetchReportStatusHistory).toHaveBeenLastCalledWith(reportB.id)
    expect(detail().textContent).toContain(historyEntry(reportB.id).reason)
    expect(detail().textContent).not.toContain(historyEntry(reportA.id).reason)
  })
})

describe("atualizar avisos como visitante", () => {
  it("expõe rótulo visível e nome acessível no botão de atualizar", async () => {
    mocks.auth.user = null
    await render()
    const refreshButton = container.querySelector<HTMLButtonElement>(
      '[aria-label="Atualizar avisos"]',
    )!
    expect(refreshButton).not.toBeNull()
    expect(refreshButton.title).toBe("Atualizar avisos")
    // Rótulo visível (não só ícone/tooltip, indisponível no toque).
    expect(refreshButton.textContent).toContain("Atualizar avisos")

    // Consistência com o controle vizinho de geolocalização.
    const gpsButton = container.querySelector<HTMLButtonElement>(
      '[aria-label="Minha localização"]',
    )!
    expect(gpsButton).not.toBeNull()
    expect(gpsButton.title).toBe("Minha localização")
  })

  it("afasta os controles do mapa da borda direita", async () => {
    mocks.auth.user = null
    await render()
    const refreshButton = container.querySelector<HTMLButtonElement>(
      '[aria-label="Atualizar avisos"]',
    )!
    // GPS, atualizar e o aviso de status compartilham o mesmo bloco
    // alinhado à direita: o respiro vale para os três de uma vez.
    const controls = refreshButton.parentElement!
    expect(controls.className).toContain("right-4")
    expect(controls.className).toContain("top-4")
    expect(controls.className).toContain("safe-sides")
    expect(controls.className).not.toContain("right-3")
    expect(controls.className).toContain("items-end")
    const gpsButton = container.querySelector<HTMLButtonElement>(
      '[aria-label="Minha localização"]',
    )!
    expect(gpsButton.parentElement).toBe(controls)
  })

  it("usa mira, não pin, no botão de geolocalização", async () => {
    mocks.auth.user = null
    await render()
    const gpsButton = container.querySelector<HTMLButtonElement>(
      '[aria-label="Minha localização"]',
    )!
    // O 📍 vermelho se confundia com o pin de um aviso no mapa: o ícone
    // é uma mira SVG decorativa e o nome acessível segue no botão.
    expect(gpsButton.textContent).not.toContain("📍")
    const icon = gpsButton.querySelector("svg")!
    expect(icon).not.toBeNull()
    expect(icon.getAttribute("aria-hidden")).toBe("true")
    expect(gpsButton.title).toBe("Minha localização")
  })

  it("confirma visivelmente a atualização manual e some sozinha", async () => {
    vi.useFakeTimers()
    try {
      mocks.auth.user = null
      await render()
      const refreshButton = () =>
        container.querySelector<HTMLButtonElement>(
          '[aria-label="Atualizar avisos"]',
        )!
      expect(container.textContent).not.toContain("Atualizado")

      const pending = deferred<ReportQueryResult>()
      mocks.fetchReports.mockReturnValueOnce(pending.promise)
      await click(refreshButton())
      // Durante a busca: estado visível, botão ocupado, rótulo preservado.
      expect(container.textContent).toContain("Atualizando…")
      expect(refreshButton().disabled).toBe(true)
      expect(refreshButton().getAttribute("aria-busy")).toBe("true")
      expect(refreshButton().textContent).toContain("Atualizar avisos")

      await act(async () => pending.resolve(response()))
      // Ao concluir, confirma mesmo se o "Carregado às HH:MM" não mudar.
      expect(container.textContent).toContain("Atualizado ✓")
      expect(container.textContent).not.toContain("Atualizando…")
      expect(refreshButton().disabled).toBe(false)
      expect(refreshButton().getAttribute("aria-busy")).toBe("false")

      await act(async () => {
        vi.advanceTimersByTime(3000)
      })
      expect(container.textContent).not.toContain("Atualizado")
    } finally {
      vi.useRealTimers()
    }
  })

  it("não confirma a atualização quando a busca falha", async () => {
    mocks.auth.user = null
    await render()
    mocks.fetchReports.mockRejectedValueOnce(
      new Error("Falha ao atualizar os avisos"),
    )
    await click(
      container.querySelector<HTMLButtonElement>(
        '[aria-label="Atualizar avisos"]',
      )!,
    )

    expect(container.textContent).toContain("Falha ao atualizar os avisos")
    expect(container.textContent).not.toContain("Atualizado")
    expect(container.textContent).not.toContain("Atualizando…")
  })

  it("mantém o botão de atualizar habilitado durante uma consulta em andamento", async () => {
    mocks.auth.user = null
    await render()
    const refreshButton = () =>
      container.querySelector<HTMLButtonElement>('[title="Atualizar avisos"]')!
    expect(refreshButton().disabled).toBe(false)

    const pending = deferred<ReportQueryResult>()
    mocks.fetchReports.mockReturnValueOnce(pending.promise)
    await click(button("resolvido", container.querySelector("aside")!))
    // Consulta em andamento: a atualização manual continua disponível.
    expect(refreshButton().disabled).toBe(false)

    const callsBefore = mocks.fetchReports.mock.calls.length
    await click(refreshButton())
    expect(mocks.fetchReports.mock.calls.length).toBeGreaterThan(callsBefore)
    await act(async () => pending.resolve(response()))
    expect(refreshButton().disabled).toBe(false)
  })
})

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value",
  )!.set!
  setter.call(input, value)
  input.dispatchEvent(new Event("input", { bubbles: true }))
}

describe("marcar local por coordenadas", () => {
  async function openCoordsForm() {
    await render()
    await click(button("Novo aviso"))
    await click(button("Digitar coordenadas"))
    return {
      lat: container.querySelector<HTMLInputElement>(
        'input[placeholder="Ex.: -15.7939"]',
      )!,
      lng: container.querySelector<HTMLInputElement>(
        'input[placeholder="Ex.: -47.8828"]',
      )!,
    }
  }

  it("usa coordenadas digitadas para abrir o formulário sem tocar no mapa", async () => {
    const { lat, lng } = await openCoordsForm()
    await act(async () => {
      setInputValue(lat, "-15.7939")
      setInputValue(lng, "-47.8828")
    })
    await click(button("Usar estas coordenadas"))

    expect(container.textContent).toContain("Novo aviso")
    expect(container.textContent).toContain("-15.7939, -47.8828")
  })

  it("aceita vírgula como separador decimal", async () => {
    const { lat, lng } = await openCoordsForm()
    await act(async () => {
      setInputValue(lat, "-15,7939")
      setInputValue(lng, "-47,8828")
    })
    await click(button("Usar estas coordenadas"))

    expect(container.textContent).toContain("-15.7939, -47.8828")
  })

  it("leva o mapa ao ponto digitado e o mantém lá ao cancelar o formulário", async () => {
    const { lat, lng } = await openCoordsForm()
    await act(async () => {
      setInputValue(lat, "-15.7939")
      setInputValue(lng, "-47.8828")
    })
    mocks.map.flyTo.mockClear()
    await click(button("Usar estas coordenadas"))

    expect(container.textContent).toContain("Novo aviso")
    expect(container.textContent).toContain("Publicar aviso")
    // O mapa voa até o ponto digitado (zoom 15, sem afastar o zoom atual)
    // em vez de ficar na vista geral do DF.
    expect(mocks.map.flyTo).toHaveBeenCalledTimes(1)
    expect(mocks.map.flyTo).toHaveBeenCalledWith([-15.7939, -47.8828], 15, {
      duration: 0.8,
    })
    // O pin do rascunho está no mapa enquanto o formulário está aberto.
    expect(mocks.draftMarkers).toHaveLength(1)
    expect(mocks.draftMarkers[0].coords).toEqual([-15.7939, -47.8828])
    expect(mocks.draftMarkers[0].addTo).toHaveBeenCalledWith(mocks.map)
    expect(mocks.draftMarkers[0].remove).not.toHaveBeenCalled()

    // Cancelar fecha o formulário e remove o pin do ponto, sem voo de
    // volta: o mapa continua zoomado onde estava, só sem o marcador.
    mocks.map.flyTo.mockClear()
    await click(button("Cancelar"))

    expect(mocks.map.flyTo).not.toHaveBeenCalled()
    expect(container.textContent).not.toContain("Publicar aviso")
    expect(mocks.draftMarkers[0].remove).toHaveBeenCalledTimes(1)
  })

  it("leva o mapa ao ponto tocado e o mantém lá ao cancelar o formulário", async () => {
    await render()
    await click(button("Novo aviso"))
    expect(mocks.mapClick).not.toBeNull()

    mocks.map.flyTo.mockClear()
    await act(async () => {
      mocks.mapClick!({ latlng: { lat: -15.8, lng: -47.9 } })
    })

    expect(container.textContent).toContain("Novo aviso")
    expect(container.textContent).toContain("Publicar aviso")
    expect(mocks.map.flyTo).toHaveBeenCalledTimes(1)
    expect(mocks.map.flyTo).toHaveBeenCalledWith([-15.8, -47.9], 15, {
      duration: 0.8,
    })
    expect(mocks.draftMarkers).toHaveLength(1)
    expect(mocks.draftMarkers[0].coords).toEqual([-15.8, -47.9])
    expect(mocks.draftMarkers[0].remove).not.toHaveBeenCalled()

    mocks.map.flyTo.mockClear()
    await click(button("Cancelar"))

    expect(mocks.map.flyTo).not.toHaveBeenCalled()
    expect(container.textContent).not.toContain("Publicar aviso")
    expect(mocks.draftMarkers[0].remove).toHaveBeenCalledTimes(1)
  })

  it("fechar o formulário pelo X remove o pin e mantém o zoom no ponto", async () => {
    await render()
    await click(button("Novo aviso"))
    await act(async () => {
      mocks.mapClick!({ latlng: { lat: -15.8, lng: -47.9 } })
    })
    expect(container.textContent).toContain("Publicar aviso")
    expect(mocks.draftMarkers).toHaveLength(1)

    mocks.map.flyTo.mockClear()
    await click(
      container.querySelector<HTMLButtonElement>(
        'button[aria-label="Cancelar"]',
      )!,
    )

    expect(mocks.map.flyTo).not.toHaveBeenCalled()
    expect(container.textContent).not.toContain("Publicar aviso")
    expect(mocks.draftMarkers[0].remove).toHaveBeenCalledTimes(1)
  })

  it("cancelar na etapa de marcar o ponto não deixa pin nem reabre o fluxo", async () => {
    await render()
    await click(button("Novo aviso"))
    await act(async () => {
      mocks.mapClick!({ latlng: { lat: -15.8, lng: -47.9 } })
    })
    await click(button("Cancelar"))
    expect(mocks.draftMarkers[0].remove).toHaveBeenCalledTimes(1)

    // Novo fluxo, cancelado ainda no banner de marcar o ponto: nenhum pin
    // novo é criado e o removido não volta.
    await click(button("Novo aviso"))
    expect(container.textContent).toContain("Toque no mapa para marcar o local")
    await click(button("cancelar"))

    expect(container.textContent).not.toContain(
      "Toque no mapa para marcar o local",
    )
    expect(container.textContent).not.toContain("Publicar aviso")
    expect(mocks.draftMarkers).toHaveLength(1)
    expect(mocks.draftMarkers[0].remove).toHaveBeenCalledTimes(1)
  })

  it("rejeita coordenadas fora do intervalo sem abrir o formulário", async () => {
    const { lat, lng } = await openCoordsForm()
    await act(async () => {
      setInputValue(lat, "200")
      setInputValue(lng, "-47.8828")
    })
    await click(button("Usar estas coordenadas"))

    expect(container.textContent).toContain("A latitude informada é inválida.")
    expect(container.textContent).not.toContain("Publicar aviso")
  })
})

describe("vista do mapa ao fechar overlays", () => {
  beforeEach(() => {
    // resetAllMocks apaga a implementação definida no vi.mock.
    vi.mocked(fetchAccountDeletionRequest).mockResolvedValue(null)
    // jsdom não implementa o diálogo modal nativo usado pela exclusão.
    if (!HTMLDialogElement.prototype.showModal) {
      HTMLDialogElement.prototype.showModal = function () {
        this.open = true
      }
      HTMLDialogElement.prototype.close = function () {
        this.open = false
      }
    }
  })

  async function zoomToPoint() {
    await render()
    mocks.view = { lat: -15.7939, lng: -47.8828, zoom: 15 }
    await act(async () => mocks.mapEvents.zoomend())
    mocks.map.setView.mockClear()
  }

  function simulateViewReset() {
    // Reproduz o efeito visto ao vivo: a vista volta à geral do DF.
    mocks.view = { lat: -15.79, lng: -47.88, zoom: 12 }
  }

  it("fechar a exclusão pelo X restaura o zoom e a área aproximada", async () => {
    await zoomToPoint()
    await click(
      container.querySelector<HTMLButtonElement>(
        'button[aria-label="Solicitar exclusão da conta"]',
      )!,
    )
    simulateViewReset()
    await click(
      container.querySelector<HTMLButtonElement>(
        'button[aria-label="Fechar solicitação de exclusão"]',
      )!,
    )

    expect(mocks.map.setView).toHaveBeenCalledTimes(1)
    expect(mocks.map.setView).toHaveBeenCalledWith(
      [-15.7939, -47.8828],
      15,
      { animate: false },
    )
  })

  it("fechar o perfil também restaura a vista do mapa", async () => {
    await zoomToPoint()
    await click(
      container.querySelector<HTMLButtonElement>(
        'button[aria-label="Abrir perfil e meus avisos"]',
      )!,
    )
    simulateViewReset()
    await click(
      profilePanel().querySelector<HTMLButtonElement>(
        'button[aria-label="Fechar perfil"]',
      )!,
    )

    expect(mocks.map.setView).toHaveBeenCalledTimes(1)
    expect(mocks.map.setView).toHaveBeenCalledWith(
      [-15.7939, -47.8828],
      15,
      { animate: false },
    )
  })

  it("cancelar a confirmação de saída restaura a vista do mapa", async () => {
    await zoomToPoint()
    await click(button("Sair", container.querySelector("header")!))
    simulateViewReset()
    await click(button("Cancelar", signOutConfirmDialog()!))

    expect(mocks.signOut).not.toHaveBeenCalled()
    expect(mocks.map.setView).toHaveBeenCalledTimes(1)
    expect(mocks.map.setView).toHaveBeenCalledWith(
      [-15.7939, -47.8828],
      15,
      { animate: false },
    )
  })

  it("cancelar a saída pelo perfil mantém o overlay e a vista até fechar o perfil", async () => {
    await zoomToPoint()
    await click(
      container.querySelector<HTMLButtonElement>(
        'button[aria-label="Abrir perfil e meus avisos"]',
      )!,
    )
    await click(profilePanelButton("Sair"))
    simulateViewReset()
    await click(button("Cancelar", signOutConfirmDialog()!))

    // Voltou ao perfil: o overlay segue aberto e o mapa ainda não é
    // restaurado — isso só acontece ao fechar o painel.
    expect(mocks.signOut).not.toHaveBeenCalled()
    expect(profilePanel()).toBeTruthy()
    expect(mocks.map.setView).not.toHaveBeenCalled()

    await click(
      profilePanel().querySelector<HTMLButtonElement>(
        'button[aria-label="Fechar perfil"]',
      )!,
    )
    expect(mocks.map.setView).toHaveBeenCalledTimes(1)
    expect(mocks.map.setView).toHaveBeenCalledWith(
      [-15.7939, -47.8828],
      15,
      { animate: false },
    )
  })

  it("não mexe no mapa quando a vista não mudou durante o overlay", async () => {
    await zoomToPoint()
    await click(
      container.querySelector<HTMLButtonElement>(
        'button[aria-label="Solicitar exclusão da conta"]',
      )!,
    )
    await click(
      container.querySelector<HTMLButtonElement>(
        'button[aria-label="Fechar solicitação de exclusão"]',
      )!,
    )

    expect(mocks.map.setView).not.toHaveBeenCalled()
  })
})
